import initSqlJs, { type Database } from "sql.js";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
} from "node:fs";
import { dirname } from "node:path";
import type { SessionRecord } from "../shared/contracts";
export class LocalStore {
  private constructor(
    private db: Database,
    private path: string,
  ) {}
  static async open(path: string, wasmPath: string) {
    const SQL = await initSqlJs({ locateFile: () => wasmPath });
    const db = new SQL.Database(
      existsSync(path) ? readFileSync(path) : undefined,
    );
    db.run(
      "PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, started REAL NOT NULL, data TEXT NOT NULL); CREATE INDEX IF NOT EXISTS idx_sessions_started ON sessions(started DESC);",
    );
    return new LocalStore(db, path);
  }
  get<T>(key: string): T | undefined {
    const stmt = this.db.prepare("SELECT value FROM kv WHERE key=?");
    try {
      stmt.bind([key]);
      return stmt.step()
        ? (JSON.parse(stmt.getAsObject().value as string) as T)
        : undefined;
    } finally {
      stmt.free();
    }
  }
  set(key: string, value: unknown) {
    this.db.run("INSERT OR REPLACE INTO kv VALUES (?, ?)", [
      key,
      JSON.stringify(value),
    ]);
    this.flush();
  }
  remove(key: string) {
    this.db.run("DELETE FROM kv WHERE key=?", [key]);
    this.flush();
  }
  saveSession(session: SessionRecord) {
    this.db.run("INSERT OR REPLACE INTO sessions VALUES (?, ?, ?)", [
      session.id,
      session.started,
      JSON.stringify(session),
    ]);
    this.flush();
  }
  history(): SessionRecord[] {
    const stmt = this.db.prepare(
      "SELECT data FROM sessions ORDER BY started DESC LIMIT 200",
    );
    const rows: SessionRecord[] = [];
    try {
      while (stmt.step())
        rows.push(JSON.parse(stmt.getAsObject().data as string));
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
    const stmt = this.db.prepare("SELECT data FROM sessions WHERE id=?");
    try {
      stmt.bind([update.id]);
      if (!stmt.step()) return false;
      const session = JSON.parse(
        stmt.getAsObject().data as string,
      ) as SessionRecord;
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
    if (id) this.db.run("DELETE FROM sessions WHERE id=?", [id]);
    else this.db.run("DELETE FROM sessions");
    this.db.run("VACUUM");
    this.flush();
  }
  flush() {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(`${this.path}.tmp`, Buffer.from(this.db.export()), {
      mode: 0o600,
    });
    renameSync(`${this.path}.tmp`, this.path);
  }
  close() {
    this.flush();
    this.db.close();
  }
}
