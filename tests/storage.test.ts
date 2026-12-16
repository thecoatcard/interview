import { expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LocalStore } from "../src/main/storage";
import { ConversationMemory } from "../src/services/interview/conversation-context";

it("persists profiles and sessions across reopen and deletes history", async () => {
  const dir = mkdtempSync(join(tmpdir(), "copilot-storage-test-"));
  const path = join(dir, "test.db");
  const wasm = resolve("node_modules/sql.js/dist/sql-wasm.wasm");
  try {
    let store = await LocalStore.open(path, wasm);
    store.set("profile", { role: "Engineer" });
    const memory = new ConversationMemory(store, true);
    memory.begin("Explain a hash map.", null);
    store.saveSession({
      id: "id-1",
      started: 1,
      ended: 2,
      answers: [],
      transcripts: [],
    });
    store.close();
    store = await LocalStore.open(path, wasm);
    expect(store.get("profile")).toEqual({ role: "Engineer" });
    expect(
      new ConversationMemory(store, true).snapshot().exchanges[0].question,
    ).toBe("Explain a hash map.");
    expect(store.history()).toHaveLength(1);
    store.deleteSession("id-1");
    expect(store.history()).toEqual([]);
    store.remove("profile");
    new ConversationMemory(store, true).clear();
    expect(store.get("conversationContext")).toBeUndefined();
    expect(store.get("profile")).toBeUndefined();
    store.close();
  } finally {
    if (resolve(dir).startsWith(resolve(tmpdir())))
      rmSync(dir, { recursive: true, force: true });
  }
});

it("handles empty (0-byte) database files without throwing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "copilot-storage-test-empty-"));
  const path = join(dir, "empty.db");
  const wasm = resolve("node_modules/sql.js/dist/sql-wasm.wasm");
  try {
    writeFileSync(path, Buffer.alloc(0));
    const store = await LocalStore.open(path, wasm);
    store.set("testKey", "testValue");
    expect(store.get("testKey")).toBe("testValue");
    store.close();
  } finally {
    if (resolve(dir).startsWith(resolve(tmpdir())))
      rmSync(dir, { recursive: true, force: true });
  }
});

it("recovers from corrupted database files by backing up and reinitializing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "copilot-storage-test-corrupt-"));
  const path = join(dir, "corrupt.db");
  const wasm = resolve("node_modules/sql.js/dist/sql-wasm.wasm");
  try {
    writeFileSync(path, "NOT A VALID SQLITE DATABASE CONTENT AT ALL");
    const store = await LocalStore.open(path, wasm);
    store.set("recovered", true);
    expect(store.get("recovered")).toBe(true);
    store.close();
    const files = readdirSync(dir);
    expect(files.some((f) => f.includes(".corrupt-"))).toBe(true);
  } finally {
    if (resolve(dir).startsWith(resolve(tmpdir())))
      rmSync(dir, { recursive: true, force: true });
  }
});

it("supports atomic transactions with rollback on failure", async () => {
  const dir = mkdtempSync(join(tmpdir(), "copilot-storage-test-tx-"));
  const path = join(dir, "tx.db");
  const wasm = resolve("node_modules/sql.js/dist/sql-wasm.wasm");
  try {
    const store = await LocalStore.open(path, wasm);
    store.set("val", 1);
    store.transaction(() => {
      store.set("val", 2);
    });
    expect(store.get("val")).toBe(2);

    expect(() => {
      store.transaction(() => {
        store.set("val", 3);
        throw new Error("Transaction aborted");
      });
    }).toThrow("Transaction aborted");

    // Value remains 2, transaction rolled back
    expect(store.get("val")).toBe(2);
    store.close();
  } finally {
    if (resolve(dir).startsWith(resolve(tmpdir())))
      rmSync(dir, { recursive: true, force: true });
  }
});

it("isolates account history and never claims, mutates or deletes unowned rows through an account", async () => {
  const dir = mkdtempSync(join(tmpdir(), "copilot-owner-test-"));
  try {
    const path = join(dir, "scoped.db");
    const wasm = resolve("node_modules/sql.js/dist/sql-wasm.wasm");
    let store = await LocalStore.open(path, wasm);
    const record = (id: string) => ({ id, started: 100, ended: null, answers: [], transcripts: [] });
    store.saveSession(record("unowned"));
    store.saveSession(record("a-only"), "A");
    store.saveSession(record("b-only"), "B");
    store.saveSession({ ...record("unowned"), title: "attempted replacement" }, "A");
    expect(store.updateSession({ id: "b-only", title: "wrong" }, "A")).toBe(false);
    store.deleteSession("b-only", "A");
    expect(store.history("A").map(row => row.id)).toEqual(["a-only"]);
    expect(store.history("B").map(row => row.id)).toEqual(["b-only"]);
    store.deleteSession(undefined, "A");
    store.close();
    store = await LocalStore.open(path, wasm);
    expect(store.history("A")).toEqual([]);
    expect(store.history("B")).toEqual([record("b-only")]);
    expect(store.history()).toEqual([record("unowned")]);
    store.close();
  } finally {
    if (resolve(dir).startsWith(resolve(tmpdir()))) rmSync(dir, { recursive: true, force: true });
  }
});
it("pages past 200 with stable ties and rejects reuse across accounts or installations", async () => {
  const dir = mkdtempSync(join(tmpdir(), "copilot-pagination-test-"));
  try {
    const store = await LocalStore.open(join(dir, "page.db"), resolve("node_modules/sql.js/dist/sql-wasm.wasm"));
    store.transaction(() => {
      for (let i = 0; i < 405; i++) store.saveSession({
        id: String(i).padStart(3, "0"), started: 10, ended: null, answers: [], transcripts: [],
      }, "A");
      store.saveSession({ id: "other", started: 10, ended: null, answers: [], transcripts: [] }, "B");
    });
    const first = store.historyPage("A", "install-a");
    expect(first.rows).toHaveLength(200);
    expect(first.nextCursor).toBeTruthy();
    expect(() => store.historyPage("B", "install-a", first.nextCursor!)).toThrow("Invalid history cursor");
    expect(() => store.historyPage("A", "install-b", first.nextCursor!)).toThrow("Invalid history cursor");
    expect(() => store.historyPage("A", "install-a", first.nextCursor! + "_")).toThrow("Invalid history cursor");
    const second = store.historyPage("A", "install-a", first.nextCursor!);
    const third = store.historyPage("A", "install-a", second.nextCursor!);
    expect(third.nextCursor).toBeNull();
    expect(first.rows.concat(second.rows, third.rows).map(row => row.id)).toEqual(
      Array.from({ length: 405 }, (_, index) => String(404 - index).padStart(3, "0")),
    );
    store.close();
  } finally {
    if (resolve(dir).startsWith(resolve(tmpdir()))) rmSync(dir, { recursive: true, force: true });
  }
});