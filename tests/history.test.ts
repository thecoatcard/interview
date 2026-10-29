import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LocalStore } from "../src/main/storage";
import {
  deriveSessionTitle,
  formatDuration,
  formatRelativeTime,
  formatTranscriptOffset,
  exportSessionToMarkdown,
  exportAllSessionsToMarkdown,
} from "../src/renderer/HistoryPage";
import {
  type SessionRecord,
  type Answer,
} from "../src/shared/contracts";

const sampleAnswer: Answer = {
  question: "How do you implement an LRU Cache with O(1) operations?",
  category: "coding",
  answer:
    "An LRU cache combines a hash map for O(1) lookups with a doubly linked list to maintain access order.",
  keyPoints: [
    "Hash map stores key to node pointers",
    "Doubly linked list allows O(1) removal and insertion at head",
    "Eviction removes the tail node when capacity is exceeded",
  ],
  code: `class LRUCache {\n  constructor(private capacity: number) {}\n}`,
  codeExplanation:
    "The get method moves the accessed node to the head of the list.",
  language: "TypeScript",
  timeComplexity: "O(1)",
  spaceComplexity: "O(capacity)",
  edgeCases: [],
  clarifyingNotes: null,
  status: "success",
};

describe("History formatters and title derivation", () => {
  it("derives custom title when available", () => {
    const s: SessionRecord = {
      id: "s-1",
      started: Date.now() - 60000,
      ended: Date.now(),
      title: "Google L5 System Design Mock",
      answers: [sampleAnswer],
      transcripts: [],
    };
    expect(deriveSessionTitle(s)).toBe("Google L5 System Design Mock");
  });

  it("derives smart title from the first question when title is missing", () => {
    const s: SessionRecord = {
      id: "s-2",
      started: Date.now() - 60000,
      ended: Date.now(),
      answers: [sampleAnswer],
      transcripts: [],
    };
    const title = deriveSessionTitle(s);
    expect(title).toContain("coding:");
    expect(title).toContain("LRU Cache");
  });

  it("formats relative timestamps and durations accurately", () => {
    const now = Date.now();
    expect(formatRelativeTime(now - 30 * 1000)).toBe("Just now");
    expect(formatRelativeTime(now - 15 * 60 * 1000)).toBe("15m ago");
    expect(formatRelativeTime(now - 3 * 60 * 60 * 1000)).toBe("3h ago");

    expect(formatDuration(now - 15 * 60 * 1000, now)).toBe("15m");
    expect(formatDuration(now - 75 * 60 * 1000, now)).toBe("1h 15m");
    expect(formatDuration(now - 10 * 1000, now)).toBe("< 1m");
    expect(formatDuration(now, null)).toBe("In progress");

    expect(formatTranscriptOffset(95000)).toBe("+01:35");
  });
});

describe("History export utilities", () => {
  it("generates comprehensive Markdown for a session", () => {
    const s: SessionRecord = {
      id: "s-100",
      started: 1700000000000,
      ended: 1700001200000,
      title: "LRU Cache Practice",
      notes: "Focus on clean pointer updates next time.",
      tags: ["algorithms", "hard"],
      answers: [sampleAnswer],
      transcripts: [
        {
          id: "t-1",
          sessionId: "s-100",
          timestamp: 1700000010000,
          text: "Can you explain the complexity?",
          final: true,
          speaker: "Interviewer",
        },
      ],
    };

    const md = exportSessionToMarkdown(s);
    expect(md).toContain("# LRU Cache Practice");
    expect(md).toContain("Focus on clean pointer updates next time.");
    expect(md).toContain("`#algorithms`");
    expect(md).toContain("How do you implement an LRU Cache");
    expect(md).toContain("```typescript");
    expect(md).toContain("LRUCache");
    expect(md).toContain("Time: `O(1)` | Space: `O(capacity)`");
    expect(md).toContain("Spoken Dialogue & Key Constraints");
    expect(md).toContain("Clean Conversation Transcript");
    expect(md).toContain("Can you explain the complexity?");
  });

  it("compiles all sessions into study notes", () => {
    const s1: SessionRecord = {
      id: "s-1",
      started: 1700000000000,
      ended: 1700000600000,
      title: "Session 1",
      answers: [sampleAnswer],
      transcripts: [],
    };
    const s2: SessionRecord = {
      id: "s-2",
      started: 1700001000000,
      ended: 1700002000000,
      title: "Session 2",
      answers: [],
      transcripts: [],
    };

    const md = exportAllSessionsToMarkdown([s1, s2]);
    expect(md).toContain("Total Sessions: 2");
    expect(md).toContain("Session 1");
    expect(md).toContain("Session 2");
  });
});

describe("LocalStore session management and updates", () => {
  it("stores, updates, and limits sessions in SQLite", async () => {
    const dir = mkdtempSync(join(tmpdir(), "copilot-history-test-"));
    const path = join(dir, "history.db");
    const wasm = resolve("node_modules/sql.js/dist/sql-wasm.wasm");

    try {
      const store = await LocalStore.open(path, wasm);

      const session: SessionRecord = {
        id: "sess-abc",
        started: 1000,
        ended: 2000,
        title: "Initial Title",
        notes: "Initial note",
        tags: ["mock"],
        answers: [sampleAnswer],
        transcripts: [],
      };

      store.saveSession(session);
      expect(store.history()).toHaveLength(1);
      expect(store.history()[0].title).toBe("Initial Title");

      // Update session title, notes, and tags
      const updated = store.updateSession({
        id: "sess-abc",
        title: "Renamed Title",
        notes: "Updated note reflections",
        tags: ["mock", "google", "pass"],
      });
      expect(updated).toBe(true);

      const reloaded = store.history();
      expect(reloaded[0].title).toBe("Renamed Title");
      expect(reloaded[0].notes).toBe("Updated note reflections");
      expect(reloaded[0].tags).toEqual(["mock", "google", "pass"]);

      // Update non-existent session
      expect(store.updateSession({ id: "does-not-exist", title: "Test" })).toBe(
        false,
      );

      // Delete session
      store.deleteSession("sess-abc");
      expect(store.history()).toHaveLength(0);

      store.close();
    } finally {
      if (resolve(dir).startsWith(resolve(tmpdir()) + "\\copilot-history-test-"))
        rmSync(dir, { recursive: true, force: true });
    }
  });
});
