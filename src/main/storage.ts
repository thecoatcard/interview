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
      "PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, started REAL NOT NULL, data TEXT NOT NULL)",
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
      "SELECT data FROM sessions ORDER BY started DESC LIMIT 100",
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
