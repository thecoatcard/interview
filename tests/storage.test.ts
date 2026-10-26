import { expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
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
    if (resolve(dir).startsWith(resolve(tmpdir()) + "\\copilot-storage-test-"))
      rmSync(dir, { recursive: true, force: true });
  }
});
