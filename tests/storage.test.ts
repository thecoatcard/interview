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
