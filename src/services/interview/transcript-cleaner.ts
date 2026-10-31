import type { Segment } from "../../shared/contracts";

export type CleanOptions = {
  /** Remove sound tags like [music], (applause), [cough] */
  stripTags?: boolean;
  /** Strip speech-to-text hallucination phrases */
  stripHallucinations?: boolean;
  /** Remove filler words (um, uh, er, ah, you know, etc.) */
  removeFillers?: boolean;
  /** Collapse stuttered and repeated words (e.g. "we we" -> "we") */
  removeStutters?: boolean;
  /** Remove mic check / connectivity chatter ("can you hear me") */
  removeMicBanter?: boolean;
  /** Trim leading filler conjunctions like "So, ", "Well, " */
  trimLeadingConjunctions?: boolean;
};

const DEFAULT_OPTIONS: CleanOptions = {
  stripTags: true,
  stripHallucinations: true,
  removeFillers: true,
  removeStutters: true,
  removeMicBanter: true,
  trimLeadingConjunctions: false,
};

// Audio artifacts, sound tags, and STT noise
const SOUND_TAG_REGEX =
  /\[(?:music|applause|laughter|chuckle|cough|coughing|throat clearing|clearing throat|silence|inaudible|gasp|snort)\]|\((?:music|applause|laughter|chuckle|cough|coughing|throat clearing|clearing throat|silence|inaudible|gasp|snort)\)/gi;

const STT_HALLUCINATION_REGEX =
  /\b(?:thank you for watching|please subscribe|transcribed by|subtitles by|all rights reserved|thanks for listening|like and subscribe)\b[.!]?/gi;

// Speech disfluency fillers & hesitations
const FILLER_SOUNDS_REGEX =
  /\b(?:um+|uh+|er+|ah+|erm|hm+|mhm|uh-huh|uh-uh)\b[,.]?/gi;

// Conversational verbal hedges / padding phrases
const FILLER_PHRASES_REGEX =
  /\b(?:you know what I mean|you know|sort of like|kind of like|sort of|kind of|if that makes sense|if you will|to be honest|honestly speaking|as you know)\b[,.]?/gi;

// Pure mic testing / connectivity banter
const MIC_BANTER_REGEX =
  /\b(?:can you hear me(?:\s+okay|\s+well|\s+now)?|am I audible|can you see my screen|testing(?:\s+testing)?(?:\s+1\s+2\s+3)?|is my mic working|check(?:\s+check)?\s+mic)\b[?,.!]?/gi;

// Pure acknowledgments / conversational noise (when entire utterance is just this)
const NON_SUBSTANTIVE_REGEX =
  /^(?:(?:yeah|yes|yep|yup|okay|ok|sure|right|got it|cool|awesome|great|mhm|understood|alright|thanks|thank you|no problem|sounds good|fine|perfect|hmm|oh|ah|ha|hello|hi|hey|bye|goodbye)[,.\s!?-]*)+$/i;

/**
 * Cleans an individual transcript text string: removes fillers, stutters,
 * mic checks, and audio hallucinations while preserving all technical content.
 */
export function cleanTranscriptText(
  text: string,
  options: CleanOptions = DEFAULT_OPTIONS,
): string {
  if (!text) return "";
  let result = text.normalize("NFC");

  // 1. Strip sound tags
  if (options.stripTags ?? true) {
    result = result.replace(SOUND_TAG_REGEX, " ");
  }

  // 2. Strip STT hallucinations
  if (options.stripHallucinations ?? true) {
    result = result.replace(STT_HALLUCINATION_REGEX, " ");
  }

  // 3. Remove mic & connectivity chatter
  if (options.removeMicBanter ?? true) {
    result = result.replace(MIC_BANTER_REGEX, " ");
  }

  // 4. Remove filler sounds (um, uh, er, etc.)
  if (options.removeFillers ?? true) {
    result = result.replace(FILLER_SOUNDS_REGEX, " ");
    result = result.replace(FILLER_PHRASES_REGEX, " ");

    // Remove filler "I mean" at start of sentence or after comma
    result = result.replace(/(?:^|[.,?!]\s*|\b,\s*)\bI mean\b[,.]?\s*/gi, " ");

    // Remove filler "like" when used before fillers or parenthetically
    result = result.replace(/,\s*like\s*,/gi, " ");
    result = result.replace(/\s+like\s*,\s*/gi, " ");
    result = result.replace(/,\s*like\s+/gi, " ");
    result = result.replace(/\s+like\s+/gi, " ");
    result = result.replace(
      /\b(like)\s+(?=(?:basically|actually|literally|sort of|kind of)\b)/gi,
      "",
    );

    // Remove "basically", "actually", "literally" when used as pure filler before another adverb/verb
    result = result.replace(
      /(?:^|[.,?!]\s*)\b(basically|actually|literally)\b[,.]?\s*/gi,
      " ",
    );
  }

  // 5. Remove stutters & word repetitions
  if (options.removeStutters ?? true) {
    // Syllable stutter with hyphen (e.g., "w-w-what" -> "what", "c-can" -> "can")
    result = result.replace(
      /\b([a-zA-Z]{1,3})-(?:[a-zA-Z]{1,3}-)*([a-zA-Z]+)\b/g,
      (match, p1, p2) => {
        if (p2.toLowerCase().startsWith(p1.toLowerCase())) {
          return p2;
        }
        return match;
      },
    );

    // Common repetitive stutters: "we we can" -> "we can", "the the" -> "the"
    // We avoid collapsing legitimate repeats like "had had" or "that that".
    result = result.replace(
      /\b(the|a|an|i|we|you|they|he|she|it|is|are|was|were|so|and|but|or|to|in|on|at|of|for|with|if|when|what|how|why|can|could|would|should|do|does|did|will|this|my|your|our)\s+\1\b/gi,
      "$1",
    );

    // Generic double-word repetition for any word of 2+ letters (excluding "had had" and "that that")
    result = result.replace(
      /\b((?!had\b|that\b)[a-zA-Z]{2,})\s+\1\b/gi,
      "$1",
    );
  }

  // 6. Optional: trim leading filler conjunctions
  if (options.trimLeadingConjunctions) {
    result = result.replace(
      /^(?:so|well|and|also|now|plus)\s*[,.]?\s*/i,
      "",
    );
  }

  // 7. Normalize whitespace & punctuation
  result = result.replace(/\s+/g, " ").trim();

  // Clean double punctuation (e.g., ",,", " ,", ". ,", "..")
  result = result.replace(/\s+([.,?!;:])/g, "$1");
  result = result.replace(/,+/g, ",");
  result = result.replace(/,\s*([?!.])/g, "$1");
  result = result.replace(/\?+/g, "?");
  result = result.replace(/!+/g, "!");
  result = result.replace(/\.\s*\./g, ".");
  result = result.replace(/,\s*\./g, ".");
  result = result.replace(/\.\s*,/g, ".");

  // Remove leading comma/period
  result = result.replace(/^[,\s.]+/, "");

  // Capitalize first letter if it starts a sentence
  if (result.length > 0) {
    result = result.charAt(0).toUpperCase() + result.slice(1);
  }

  return result.slice(0, 6000);
}

/**
 * Determines whether a transcript segment carries substantive conversational or
 * technical meaning, rather than being empty, pure filler, or a conversational nod.
 */
export function isSubstantiveSegment(text: string): boolean {
  const cleaned = cleanTranscriptText(text).trim();
  if (cleaned.length < 2) return false;
  if (NON_SUBSTANTIVE_REGEX.test(cleaned)) return false;
  return true;
}

/**
 * De-duplicates and merges consecutive segments from the same speaker,
 * strips non-substantive filler utterances, and produces a cohesive transcript.
 */
export function deduplicateAndMergeSegments(
  segments: Segment[],
  options: CleanOptions = DEFAULT_OPTIONS,
): Segment[] {
  if (!segments || segments.length === 0) return [];

  const substantive: Segment[] = [];

  for (const seg of segments) {
    const cleanedText = cleanTranscriptText(seg.text, options);
    if (!isSubstantiveSegment(cleanedText)) continue;

    substantive.push({
      ...seg,
      text: cleanedText,
    });
  }

  if (substantive.length === 0) return [];

  // Merge consecutive segments from the same speaker within 8 seconds
  const merged: Segment[] = [];
  let current = { ...substantive[0] };

  for (let i = 1; i < substantive.length; i++) {
    const next = substantive[i];
    const sameSpeaker =
      (current.speaker || "Interviewer") === (next.speaker || "Interviewer");
    const closeInTime = Math.abs(next.timestamp - current.timestamp) < 8000;

    // Check if next is a prefix/suffix duplicate of current
    if (
      current.text.includes(next.text) ||
      next.text.toLowerCase() === current.text.toLowerCase()
    ) {
      continue;
    }

    if (sameSpeaker && closeInTime) {
      // Merge into a coherent paragraph
      const separator = /[.?!]$/.test(current.text) ? " " : ". ";
      current.text = `${current.text}${separator}${next.text}`;
      current.final = current.final || next.final;
    } else {
      merged.push(current);
      current = { ...next };
    }
  }

  merged.push(current);
  return merged;
}

/**
 * Key takeaways and constraints extracted from the cleaned conversation transcript.
 */
export type DistilledTranscript = {
  cleanedSegments: Segment[];
  questions: string[];
  technicalConstraints: string[];
  keyTopics: string[];
};

const CONSTRAINT_PATTERNS = [
  // Time and Space Complexity
  /\bO\([^)]+\)/gi,
  /\b(?:linear|logarithmic|quadratic|constant|exponential)\s+(?:time|space|complexity)\b/gi,
  /\bin-place\b/gi,
  // Scale & Numbers
  /\b\d+(?:k|m|b|\s*million|\s*billion|\s*requests|\s*rps|\s*qps|\s*users|\s*nodes|\s*elements|\s*threads|\s*mb|\s*gb|\s*ms|\s*seconds?)\b/gi,
  // Architecture & Concurrency
  /\b(?:thread-safe|concurrency|race conditions?|distributed|idempotent|eventual consistency|caching|rate limit(?:er|ing)?|sharding|load balanc(?:er|ing))\b/gi,
  // Constraints & Edge Cases
  /\b(?:duplicates allowed|no duplicates|distinct elements|sorted order|positive integers|negative numbers|null values?|handle nulls?|immutable|read-heavy|write-heavy)\b/gi,
];

/**
 * Distills a complete conversation transcript into high-signal elements:
 * questions asked, technical constraints, topics, and cleaned merged segments.
 */
export function distillConversationTranscript(
  segments: Segment[],
): DistilledTranscript {
  const cleanedSegments = deduplicateAndMergeSegments(segments);

  const questions: string[] = [];
  const constraintsSet = new Set<string>();
  const topicsSet = new Set<string>();

  for (const seg of cleanedSegments) {
    const text = seg.text;

    // Detect questions
    if (
      text.endsWith("?") ||
      /^(?:what|why|how|can|could|would|do|does|is|are|tell|explain|describe|implement|write|design|compare)\b/i.test(
        text,
      )
    ) {
      // Clean leading conversational fragments if any
      const q = cleanTranscriptText(text, { trimLeadingConjunctions: true });
      if (q && !questions.includes(q)) {
        questions.push(q);
      }
    }

    // Detect technical constraints
    for (const pattern of CONSTRAINT_PATTERNS) {
      const matches = text.match(pattern);
      if (matches) {
        matches.forEach((m) => {
          const trimmed = m.trim();
          if (trimmed.length > 2) constraintsSet.add(trimmed);
        });
      }
    }

    // Detect key technical topics
    const topicMatches = text.match(
      /\b(?:binary search|dynamic programming|dfs|bfs|trie|graph|heap|priority queue|hash map|lru cache|sliding window|two pointers|recursion|backtracking|microservices|rest api|websockets?|sql|nosql|kafka|redis|grpc)\b/gi,
    );
    if (topicMatches) {
      topicMatches.forEach((t) => topicsSet.add(t.toLowerCase()));
    }
  }

  return {
    cleanedSegments,
    questions,
    technicalConstraints: Array.from(constraintsSet).slice(0, 15),
    keyTopics: Array.from(topicsSet).slice(0, 15),
  };
}
