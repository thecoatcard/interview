import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import initSqlJs, { type Database } from "sql.js";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  statSync,
  rmSync,
} from "node:fs";
import { dirname } from "node:path";
import type { SessionRecord, LocalHistoryPage } from "../shared/contracts";

export class LocalStore {
  private closed = false;
  private readonly cursorSecret = randomBytes(32);
  private inTransaction = false;

  private constructor(
    private db: Database,
    private path: string,
  ) {}

  static async open(path: string, wasmPath: string): Promise<LocalStore> {
    const SQL = await initSqlJs({ locateFile: () => wasmPath });
    let db: Database;

    const tryInitDb = (buffer?: Buffer): Database => {
      const instance =
        buffer && buffer.length > 0
          ? new SQL.Database(buffer)
          : new SQL.Database();
      instance.run("PRAGMA secure_delete=ON;");

      // Schema migrations using SQLite user_version pragma
      const versionStmt = instance.prepare("PRAGMA user_version");
      let currentVersion = 0;
      try {
        if (versionStmt.step()) {
          const row = versionStmt.getAsObject();
          currentVersion = Number(row.user_version ?? 0);
        }
      } finally {
        versionStmt.free();
      }

      if (currentVersion < 1) {
        instance.run(`
          CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, started REAL NOT NULL, data TEXT NOT NULL);
          CREATE INDEX IF NOT EXISTS idx_sessions_started ON sessions(started DESC);
          PRAGMA user_version = 1;
        `);
      }

      if (currentVersion < 2) {
        instance.run(`
          BEGIN;
          ALTER TABLE sessions ADD COLUMN owner TEXT DEFAULT NULL;
          CREATE INDEX IF NOT EXISTS idx_sessions_owner_started ON sessions(owner, started DESC, id DESC);
          PRAGMA user_version = 2;
          COMMIT;
        `);
      }
      return instance;
    };

    if (existsSync(path)) {
      try {
        const stat = statSync(path);
        if (stat.size === 0) {
          db = tryInitDb();
        } else {
          const fileData = readFileSync(path);
          db = tryInitDb(fileData);
        }
      } catch (err) {
        console.warn(
          `LocalStore: Corrupted or unreadable database at "${path}". Backing up and re-initializing:`,
          err,
        );
        const backupPath = `${path}.corrupt-${Date.now()}`;
        try {
          renameSync(path, backupPath);
        } catch {}
        db = tryInitDb();
      }
    } else {
      db = tryInitDb();
    }

    const store = new LocalStore(db, path);
    if (!existsSync(path)) {
      store.flush();
    }
    return store;
  }

  transaction<T>(fn: () => T): T {
    if (this.closed) throw new Error("LocalStore is closed.");
    if (this.inTransaction) return fn();
    this.inTransaction = true;
    this.db.run("BEGIN TRANSACTION;");
    try {
      const result = fn();
      this.db.run("COMMIT;");
      this.inTransaction = false;
      this.flush();
      return result;
    } catch (err) {
      try {
        this.db.run("ROLLBACK;");
      } catch {}
      this.inTransaction = false;
      throw err;
    }
  }

  get<T>(key: string): T | undefined {
    if (this.closed) return undefined;
    const stmt = this.db.prepare("SELECT value FROM kv WHERE key=?");
    try {
      stmt.bind([String(key)]);
      if (!stmt.step()) return undefined;
      const raw = stmt.getAsObject().value as string;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return undefined;
      }
    } finally {
      stmt.free();
    }
  }

  set(key: string, value: unknown) {
    if (this.closed) return;
    this.db.run("INSERT OR REPLACE INTO kv VALUES (?, ?)", [
      String(key),
      JSON.stringify(value),
    ]);
    this.flush();
  }

  remove(key: string) {
    if (this.closed) return;
    this.db.run("DELETE FROM kv WHERE key=?", [String(key)]);
    this.flush();
  }

  saveSession(session: SessionRecord, owner: string | null = null) {
    if (this.closed) return;
    const started =
      typeof session.started === "number" && !isNaN(session.started)
        ? session.started
        : Date.now();
    this.db.run("INSERT INTO sessions (id, started, data, owner) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET started=excluded.started, data=excluded.data WHERE sessions.owner IS excluded.owner", [
      String(session.id),
      started,
      JSON.stringify(session),
      owner,
    ]);
    this.flush();
  }

  history(owner: string | null = null): SessionRecord[] {
    if (this.closed) return [];
    const stmt = this.db.prepare(
      "SELECT data FROM sessions WHERE owner IS ? ORDER BY started DESC, id DESC LIMIT 200",
    );
    stmt.bind([owner]);
    const rows: SessionRecord[] = [];
    try {
      while (stmt.step()) {
        try {
          const raw = stmt.getAsObject().data as string;
          rows.push(JSON.parse(raw) as SessionRecord);
        } catch {
          // Skip corrupted record
        }
      }
    } finally {
      stmt.free();
    }
    return rows;
  }

  historyPage(owner: string, sessionScope: string, cursor?: string): LocalHistoryPage {
    if (this.closed) return { rows: [], nextCursor: null };
    const sign = (data: string) => createHmac("sha256", this.cursorSecret)
      .update(JSON.stringify([owner, sessionScope, data])).digest();
    let before: [number, string] | undefined;
    if (cursor) {
      const pieces = cursor.split(".");
      if (pieces.length !== 2 || !pieces.every(part => /^[A-Za-z0-9_-]+$/.test(part))) throw new Error("Invalid history cursor");
      const [encoded, signature] = pieces;
      const mac = Buffer.from(signature, "base64url");
      const expected = sign(encoded);
      if (mac.length !== expected.length || !timingSafeEqual(mac, expected)) throw new Error("Invalid history cursor");
      const value = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
      if (!Array.isArray(value) || value.length !== 2 || !Number.isFinite(value[0]) || typeof value[1] !== "string") throw new Error("Invalid history cursor");
      before = [value[0], value[1]];
    }
    const stmt = this.db.prepare(`SELECT id, started, data FROM sessions WHERE owner = ?
      ${before ? "AND (started < ? OR (started = ? AND id < ?))" : ""}
      ORDER BY started DESC, id DESC LIMIT 201`);
    stmt.bind(before ? [owner, before[0], before[0], before[1]] : [owner]);
    const rows: SessionRecord[] = [];
    let last: [number, string] | undefined;
    let remaining = false;
    try {
      let count = 0;
      while (stmt.step()) {
        if (++count > 200) { remaining = true; break; }
        const entry = stmt.getAsObject();
        last = [Number(entry.started), String(entry.id)];
        try { rows.push(JSON.parse(String(entry.data)) as SessionRecord); }
        catch { /* Corrupt saved rows are skipped without breaking cursor progress. */ }
      }
    } finally { stmt.free(); }
    if (!remaining || !last) return { rows, nextCursor: null };
    const data = Buffer.from(JSON.stringify(last)).toString("base64url");
    return { rows, nextCursor: data + "." + sign(data).toString("base64url") };
  }
  updateSession(update: {
    id: string;
    title?: string;
    notes?: string;
    tags?: string[];
  }, owner: string | null = null): boolean {
    if (this.closed) return false;
    const stmt = this.db.prepare("SELECT data FROM sessions WHERE id=? AND owner IS ?");
    try {
      stmt.bind([String(update.id), owner]);
      if (!stmt.step()) return false;
      let session: SessionRecord;
      try {
        session = JSON.parse(
          stmt.getAsObject().data as string,
        ) as SessionRecord;
      } catch {
        return false;
      }
      if (update.title !== undefined) session.title = update.title;
      if (update.notes !== undefined) session.notes = update.notes;
      if (update.tags !== undefined) session.tags = update.tags;
      this.saveSession(session, owner);
      return true;
    } finally {
      stmt.free();
    }
  }

  deleteSession(id?: string, owner: string | null = null) {
    if (this.closed) return;
    if (id) this.db.run("DELETE FROM sessions WHERE id=? AND owner IS ?", [String(id), owner]);
    else this.db.run("DELETE FROM sessions WHERE owner IS ?", [owner]);
    this.db.run("VACUUM;");
    this.flush();
  }

  flush() {
    if (this.closed || this.inTransaction) return;
    mkdirSync(dirname(this.path), { recursive: true });
    const data = Buffer.from(this.db.export());
    const tmp = `${this.path}.tmp`;
    try {
      writeFileSync(tmp, data, { mode: 0o600 });
      try {
        renameSync(tmp, this.path);
      } catch {
        // Fallback for Windows EPERM/EBUSY
        writeFileSync(this.path, data, { mode: 0o600 });
        if (existsSync(tmp)) {
          rmSync(tmp, { force: true });
        }
      }
    } catch (err) {
      console.error("LocalStore: Failed to flush to disk:", err);
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.flush();
    } finally {
      this.db.close();
    }
  }
}
