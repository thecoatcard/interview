import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  materialSchema,
  noteSchema,
  type AgentSnapshot,
  type AgentNote,
  type PreparedMaterial,
} from "../../shared/agent";
import type { Profile, Segment } from "../../shared/contracts";
import { verifiedResumeFacts, normalizedResumeText } from "../interview/resume";
import { isIntroductionQuestion } from "../interview/response-policy";

export type Evidence = {
  id: string;
  text: string;
  source: string;
  personal: boolean;
};
type Store = {
  get<T>(key: string): T | undefined;
  set(key: string, value: unknown): void;
  remove(key: string): void;
};
const stop = new Set(
  "the and about tell would could when what how you your have this that with from into where which should than rather through does for are been was were will need describe".split(
    " ",
  ),
);
export const tokens = (text: string) =>
  new Set(
    (text.toLowerCase().match(/[\p{L}\p{N}+#]+/gu) ?? [])
      .filter(
        (t) =>
          (t.length > 2 ||
            ["go", "c#", "js", "ts", "db", "ui", "ai", "os"].includes(t)) &&
          !stop.has(t),
      )
      .map((t) => t.replace(/s$/, "")),
  );
export function score(text: string, query: string) {
  const terms = tokens(query);
  for (const group of [
    [
      "performance",
      "latency",
      "optimization",
      "optimisation",
      "optimize",
      "query",
      "querie",
      "sql",
      "slow",
      "speed",
    ],
    ["leadership", "leading", "led", "mentored", "team", "managed"],
    ["migration", "migrating", "migrated"],
    ["api", "spring", "endpoint"],
  ])
    if (group.some((t) => terms.has(t))) group.forEach((t) => terms.add(t));
  return [...tokens(text)].reduce(
    (sum, t) => sum + (terms.has(t) ? t.length : 0),
    0,
  );
}
export function redactContact(text: string) {
  return text
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[contact omitted]")
    .replace(/\+?\d[\d ()-]{8,}\d/g, "[contact omitted]");
}
export class AgentKnowledge {
  readonly state: AgentSnapshot;
  constructor(
    private store: Store,
    private retain: () => boolean,
    private changed: () => void,
  ) {
    const saved = retain()
      ? z.array(noteSchema).max(100).safeParse(store.get("agentNotes"))
      : null;
    const materials = z
      .array(materialSchema)
      .max(30)
      .safeParse(store.get("preparedMaterials"));
    this.state = {
      questionId: randomUUID(),
      revision: 0,
      notes: saved?.success ? saved.data : [],
      materials: materials.success ? materials.data : [],
      clarification: null,
      trace: [],
      stage: "Ready",
    };
    if (!retain() && store.get("agentNotes") !== undefined)
      store.remove("agentNotes");
  }
  touch() {
    this.state.revision++;
    this.persist();
    this.changed();
  }
  persist() {
    if (this.retain()) this.store.set("agentNotes", this.state.notes);
    else if (this.store.get("agentNotes") !== undefined)
      this.store.remove("agentNotes");
  }
  newSession() {
    this.state.notes = [];
    this.state.clarification = null;
    this.touch();
  }
  addNote(input: Omit<AgentNote, "id" | "timestamp">) {
    const duplicate = this.state.notes.find(
      (n) =>
        n.text === input.text &&
        n.source === input.source &&
        n.segmentId === input.segmentId &&
        n.supersedesId === input.supersedesId &&
        n.category === input.category,
    );
    if (duplicate) return duplicate;
    const note = noteSchema.parse({
      ...input,
      id: randomUUID(),
      timestamp: Date.now(),
    });
    this.state.notes = [...this.state.notes.slice(-99), note];
    this.touch();
    return note;
  }
  capture(segment: Segment) {
    if (
      !segment.final ||
      !/\b(must|only|cannot|can't|do not|don't|instead|actually|require|without|avoid|later|next question)\b/i.test(
        segment.text,
      )
    )
      return;
    this.addNote({
      text: segment.text.slice(0, 2000),
      category: /instead|actually/i.test(segment.text)
        ? "correction"
        : /later|next question/i.test(segment.text)
          ? "follow-up"
          : "constraint",
      source: "transcript",
      reviewed: false,
      active: true,
      segmentId: segment.id,
    });
  }
  review(id: string) {
    const note = this.state.notes.find((n) => n.id === id);
    if (!note) throw new Error("Note no longer exists.");
    note.reviewed = true;
    note.active = true;
    if (note.supersedesId) {
      const older = this.state.notes.find((n) => n.id === note.supersedesId);
      if (older) older.active = false;
    }
    this.touch();
  }
  removeNote(id: string) {
    this.state.notes = this.state.notes.filter((n) => n.id !== id);
    this.touch();
  }
  clearNotes() {
    this.state.notes = [];
    this.touch();
  }
  addMaterial(value: unknown) {
    if (this.state.materials.length >= 30)
      throw new Error("Remove a prepared document before importing another.");
    const material = materialSchema.parse({
      ...(value as object),
      id: randomUUID(),
      importedAt: Date.now(),
    });
    this.state.materials.push(material);
    this.store.set("preparedMaterials", this.state.materials);
    this.touch();
    return material;
  }
  removeMaterial(id: string) {
    this.state.materials = this.state.materials.filter((m) => m.id !== id);
    this.store.set("preparedMaterials", this.state.materials);
    this.touch();
  }
  evidence(profile: Profile): Evidence[] {
    const fields = [
      "resume",
      "experience",
      "projects",
      "achievements",
      "skills",
      "name",
      "role",
      "company",
      "summary",
      "education",
      "certifications",
    ] as const;
    const extracted = verifiedResumeFacts(
      profile.resume,
      profile.resumeFacts ?? [],
    );
    const source = normalizedResumeText(profile.resume);
    // Retain neighboring source sentences: dates and metrics commonly sit beside a project bullet.
    // These windows are verbatim resume text, never generated associations.
    const evidence: Evidence[] = extracted.map((fact) => {
      const index = source.indexOf(fact.sourceQuote);
      const excerpt = source.slice(
        Math.max(0, index - 400),
        Math.min(source.length, index + fact.sourceQuote.length + 700),
      );
      return {
        id: `resume:${createHash("sha256").update(excerpt).digest("hex").slice(0, 16)}`,
        text: redactContact(excerpt),
        source: "user:resume",
        personal: true,
      };
    });
    evidence.push(
      ...fields.flatMap((field) =>
        profile[field]
          .split(/\r?\n|(?<=[.!?])\s+/)
          .filter((s) => s.trim())
          .slice(0, 120)
          .map((text) => ({
            id: `profile:${field}:${createHash("sha256").update(text).digest("hex").slice(0, 16)}`,
            text: redactContact(text.trim()).slice(0, 3000),
            source: `user:${field}`,
            personal: true,
          })),
      ),
    );
    for (const n of this.state.notes.filter(
      (n) =>
        n.active && n.reviewed && n.source === "user" && n.category === "fact",
    ))
      evidence.push({
        id: `note:${n.id}`,
        text: n.text,
        source: "user:clarification",
        personal: true,
      });
    return [...new Map(evidence.map((e) => [e.id, e])).values()];
  }
  findEvidence(profile: Profile, query: string, limit = 8) {
    const intro = isIntroductionQuestion(query);
    const priority = [
      "user:name",
      "user:role",
      "user:company",
      "user:summary",
      "user:projects",
      "user:experience",
      "user:skills",
      "user:education",
    ];
    return this.evidence(profile)
      .map((e, i) => ({
        e,
        rank: score(e.text + " " + e.source.replace(/^user:/, ""), query),
        i,
      }))
      .filter(
        (e) =>
          e.rank > 0 ||
          /who are you|introduce yourself|yourself|background|why.*hire|your experience/i.test(
            query,
          ),
      )
      .sort((a, b) => {
        if (intro) {
          const first = priority.indexOf(a.e.source),
            second = priority.indexOf(b.e.source);
          if (first !== second)
            return (first < 0 ? 99 : first) - (second < 0 ? 99 : second);
        }
        return b.rank - a.rank || a.i - b.i;
      })
      .slice(0, limit)
      .map(({ e }) => e);
  }
  retrieve(query: string, collection?: PreparedMaterial["collection"]) {
    return this.state.materials
      .filter((m) => !collection || m.collection === collection)
      .flatMap((m) =>
        m.text.split(/\r?\n\s*\r?\n/).map((text, i) => ({
          id: `material:${m.id}:${i}`,
          name: m.name,
          collection: m.collection,
          text: redactContact(text).slice(0, 3000),
          personal: false,
          rank: score(text, query),
        })),
      )
      .filter((e) => e.rank > 0)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 5);
  }
  context(base: string, profile: Profile, query: string) {
    return JSON.stringify({
      ...JSON.parse(base),
      resumeEvidence: this.findEvidence(profile, query),
      interviewContext: this.state.notes
        .filter((n) => n.active)
        .slice(-20)
        .map((n) => ({
          ...n,
          id: `note:${n.id}`,
          authority:
            n.source === "ai-suggestion"
              ? "suggestion"
              : n.reviewed
                ? "reviewed"
                : "speaker-unverified",
        })),
      preparedMaterial: this.retrieve(query),
      contextRevision: this.state.revision,
      contextHierarchy: [
        "current question",
        "latest constraints and corrections",
        "candidate evidence for personal claims",
        "prepared material and technical knowledge",
      ],
      rules:
        "Only resumeEvidence and reviewed user facts prove personal history. Interviewer constraints, external material and prior AI replies are never candidate facts. Missing evidence does not prove absence of experience. Pending corrections do not replace active notes until reviewed.",
    });
  }
}
