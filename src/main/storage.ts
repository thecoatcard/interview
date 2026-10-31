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
import type { SessionRecord } from "../shared/contracts";

export class LocalStore {
  private closed = false;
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

  saveSession(session: SessionRecord) {
    if (this.closed) return;
    const started =
      typeof session.started === "number" && !isNaN(session.started)
        ? session.started
        : Date.now();
    this.db.run("INSERT OR REPLACE INTO sessions VALUES (?, ?, ?)", [
      String(session.id),
      started,
      JSON.stringify(session),
    ]);
    this.flush();
  }

  history(): SessionRecord[] {
    if (this.closed) return [];
    const stmt = this.db.prepare(
      "SELECT data FROM sessions ORDER BY started DESC LIMIT 200",
    );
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

  updateSession(update: {
    id: string;
    title?: string;
    notes?: string;
    tags?: string[];
  }): boolean {
    if (this.closed) return false;
    const stmt = this.db.prepare("SELECT data FROM sessions WHERE id=?");
    try {
      stmt.bind([String(update.id)]);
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
      this.saveSession(session);
      return true;
    } finally {
      stmt.free();
    }
  }

  deleteSession(id?: string) {
    if (this.closed) return;
    if (id) this.db.run("DELETE FROM sessions WHERE id=?", [String(id)]);
    else this.db.run("DELETE FROM sessions");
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
