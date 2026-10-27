import { z } from "zod";

export const noteSchema = z.object({
  id: z.string().uuid(),
  text: z.string().trim().min(2).max(2000),
  category: z.enum([
    "constraint",
    "correction",
    "requirement",
    "technology",
    "follow-up",
    "fact",
  ]),
  source: z.enum(["user", "transcript", "ai-suggestion"]),
  reviewed: z.boolean(),
  active: z.boolean(),
  timestamp: z.number(),
  segmentId: z.string().optional(),
  supersedesId: z.string().optional(),
});
export type AgentNote = z.infer<typeof noteSchema>;
export const materialSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(150),
  collection: z.enum(["project", "job", "study"]),
  text: z.string().trim().min(10).max(30000),
  importedAt: z.number(),
});
export type PreparedMaterial = z.infer<typeof materialSchema>;
export const toolNames = [
  "get_interview_context",
  "find_resume_evidence",
  "get_previous_answer",
  "prepare_answer",
  "request_clarification",
  "get_recent_transcript",
  "evaluate_options",
  "estimate_capacity",
  "search_official_docs",
  "propose_note",
  "propose_correction",
  "run_code_tests",
  "inspect_code",
  "retrieve_prepared_material",
] as const;
export type ToolName = (typeof toolNames)[number];
export type ToolCall = { id: string; name: string; args: unknown };
export type ToolResult = {
  callId: string;
  questionId: string;
  contextRevision: number;
  status:
    | "success"
    | "missing-data"
    | "needs-clarification"
    | "cancelled"
    | "unavailable"
    | "error";
  data: unknown;
  sourceIds: string[];
  warnings: string[];
};
export type ToolTrace = {
  id: string;
  name: string;
  status: string;
  timestamp: number;
  durationMs?: number;
};
export type AgentSnapshot = {
  questionId: string;
  revision: number;
  notes: AgentNote[];
  materials: PreparedMaterial[];
  clarification: { question: string; reason: string } | null;
  trace: ToolTrace[];
  stage: string;
};
export const groundingSchema = z.object({
  status: z.enum([
    "evidence-linked",
    "not-personal",
    "needs-clarification",
    "limited-evidence",
    "unchecked",
  ]),
  warnings: z.array(z.string().max(2000)).max(20),
  evidenceIds: z.array(z.string().max(150)).max(30),
});
export type Grounding = z.infer<typeof groundingSchema>;
export const codeVerificationSchema = z.object({
  status: z.enum(["passed", "failed", "unavailable", "pending"]),
  executed: z.boolean(),
  runtime: z.string().nullable(),
  tests: z
    .array(
      z.object({
        name: z.string(),
        passed: z.boolean(),
        actual: z.string().optional(),
        error: z.string().optional(),
      }),
    )
    .max(15),
  diagnostics: z.array(z.string()).max(30),
});
export type CodeVerification = z.infer<typeof codeVerificationSchema>;
