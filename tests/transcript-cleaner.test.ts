import { describe, expect, it } from "vitest";
import {
  cleanTranscriptText,
  isSubstantiveSegment,
  deduplicateAndMergeSegments,
  distillConversationTranscript,
} from "../src/services/interview/transcript-cleaner";
import { normalizeTranscript } from "../src/services/interview/pipeline";
import type { Segment } from "../src/shared/contracts";

describe("Transcript Cleaner: cleanTranscriptText", () => {
  it("removes verbal fillers and speech disfluencies", () => {
    const raw =
      "Um, so, uh, basically, what I want you to do is, like, implement a queue, you know?";
    const cleaned = cleanTranscriptText(raw);
    expect(cleaned).toBe("So what I want you to do is implement a queue?");
  });

  it("collapses word repetitions and stuttering", () => {
    const raw = "The the problem is, we we we need to find if if a cycle exists.";
    const cleaned = cleanTranscriptText(raw);
    expect(cleaned).toBe("The problem is, we need to find if a cycle exists.");
  });

  it("handles syllable stuttering with hyphens", () => {
    const raw = "W-what data structure c-can you use here?";
    const cleaned = cleanTranscriptText(raw);
    expect(cleaned).toBe("What data structure can you use here?");
  });

  it("preserves legitimate double words like 'had had'", () => {
    const raw = "He had had experience with Kubernetes.";
    const cleaned = cleanTranscriptText(raw);
    expect(cleaned).toBe("He had had experience with Kubernetes.");
  });

  it("strips audio tags and STT hallucinations", () => {
    const raw =
      "[Music] Can you explain quicksort? (coughing) Thank you for watching.";
    const cleaned = cleanTranscriptText(raw);
    expect(cleaned).toBe("Can you explain quicksort?");
  });

  it("removes mic and connection test chatter", () => {
    const raw =
      "Can you hear me okay? Yes. Testing testing 1 2 3. How do you invert a binary tree?";
    const cleaned = cleanTranscriptText(raw);
    expect(cleaned).toContain("How do you invert a binary tree?");
    expect(cleaned).not.toContain("can you hear me");
    expect(cleaned).not.toContain("testing testing");
  });

  it("normalizes punctuation and capitalizes the output cleanly", () => {
    const raw = "  ,,,  um, how does  a hash map work ?? ";
    const cleaned = cleanTranscriptText(raw);
    expect(cleaned).toBe("How does a hash map work?");
  });
});

describe("Transcript Cleaner: isSubstantiveSegment", () => {
  it("identifies non-substantive filler utterances", () => {
    expect(isSubstantiveSegment("Yeah.")).toBe(false);
    expect(isSubstantiveSegment("Okay")).toBe(false);
    expect(isSubstantiveSegment("Um...")).toBe(false);
    expect(isSubstantiveSegment("Got it.")).toBe(false);
    expect(isSubstantiveSegment("Cool, sounds good.")).toBe(false);
    expect(isSubstantiveSegment("Mhm")).toBe(false);
    expect(isSubstantiveSegment("Hello")).toBe(false);
  });

  it("identifies substantive technical and interview statements", () => {
    expect(
      isSubstantiveSegment("Implement a rate limiter with a sliding window."),
    ).toBe(true);
    expect(isSubstantiveSegment("Can you make it thread-safe?")).toBe(true);
    expect(isSubstantiveSegment("The array length is up to 10^5.")).toBe(true);
  });
});

describe("Transcript Cleaner: deduplicateAndMergeSegments", () => {
  it("merges consecutive segments from the same speaker and removes filler noise", () => {
    const segments: Segment[] = [
      {
        id: "1",
        sessionId: "s",
        timestamp: 1000,
        text: "Yeah, okay.",
        final: true,
        speaker: "Interviewer",
      },
      {
        id: "2",
        sessionId: "s",
        timestamp: 2000,
        text: "Um, so first,",
        final: true,
        speaker: "Interviewer",
      },
      {
        id: "3",
        sessionId: "s",
        timestamp: 4000,
        text: "can you design a caching layer?",
        final: true,
        speaker: "Interviewer",
      },
      {
        id: "4",
        sessionId: "s",
        timestamp: 5000,
        text: "Right.",
        final: true,
        speaker: "Candidate",
      },
      {
        id: "5",
        sessionId: "s",
        timestamp: 6000,
        text: "I would use Redis with an LRU eviction policy.",
        final: true,
        speaker: "Candidate",
      },
    ];

    const merged = deduplicateAndMergeSegments(segments);
    expect(merged).toHaveLength(2);
    expect(merged[0].speaker).toBe("Interviewer");
    expect(merged[0].text).toContain("design a caching layer?");
    expect(merged[1].speaker).toBe("Candidate");
    expect(merged[1].text).toContain("Redis with an LRU eviction policy");
  });
});

describe("Transcript Cleaner: distillConversationTranscript", () => {
  it("extracts questions, technical constraints, and topics from dialogue", () => {
    const segments: Segment[] = [
      {
        id: "1",
        sessionId: "s",
        timestamp: 1000,
        text: "Can you implement an in-place sort with O(1) space?",
        final: true,
        speaker: "Interviewer",
      },
      {
        id: "2",
        sessionId: "s",
        timestamp: 3000,
        text: "It should handle up to 10000 elements without duplicates allowed.",
        final: true,
        speaker: "Interviewer",
      },
      {
        id: "3",
        sessionId: "s",
        timestamp: 6000,
        text: "We can use quicksort or heapsort with a binary search lookup.",
        final: true,
        speaker: "Candidate",
      },
    ];

    const distilled = distillConversationTranscript(segments);
    expect(distilled.questions).toHaveLength(1);
    expect(distilled.questions[0]).toContain("implement an in-place sort");

    expect(distilled.technicalConstraints).toContain("O(1)");
    expect(distilled.technicalConstraints).toContain("in-place");
    expect(distilled.technicalConstraints).toContain("10000 elements");
    expect(distilled.technicalConstraints).toContain("duplicates allowed");

    expect(distilled.keyTopics).toContain("binary search");
  });
});

describe("Pipeline normalizeTranscript integration", () => {
  it("cleans whitespace and removes verbal filler while preserving core content", () => {
    expect(normalizeTranscript("  How\n  are you? ")).toBe("How are you?");
    expect(normalizeTranscript("Um,   can you explain\n  REST APIs? ")).toBe(
      "Can you explain REST APIs?",
    );
  });
});
