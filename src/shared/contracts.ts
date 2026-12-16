import { z } from "zod";
import {
  groundingSchema,
  codeVerificationSchema,
  type AgentSnapshot,
} from "./agent";
const text = z.string().max(30000);
export const resumeFactSchema = z.object({
  category: z.enum([
    "background",
    "experience",
    "skill",
    "project",
    "achievement",
    "education",
    "certification",
  ]),
  title: z.string().max(160),
  sourceQuote: z.string().min(2).max(3000),
});
export const codeLanguages = [
  "TypeScript",
  "JavaScript",
  "Python",
  "Java",
  "C++",
  "C#",
  "Go",
  "Rust",
  "SQL",
  "Kotlin",
  "Swift",
] as const;
export const modelId = z
  .string()
  .regex(/^gemini-[a-zA-Z0-9.\-]+$/)
  .max(100);
export const profileSchema = z.object({
  name: text.default(""),
  role: text.default(""),
  company: text.default(""),
  experience: text.default(""),
  summary: text.default(""),
  education: text.default(""),
  certifications: text.default(""),
  skills: text.default(""),
  resume: text.default(""),
  resumeFacts: z.array(resumeFactSchema).max(80).default([]),
  resumeExtractedAt: z.number().nullable().default(null),
  jobDescription: text.default(""),
  projects: text.default(""),
  achievements: text.default(""),
  instructions: text.default(""),
  notes: text.default(""),
  language: z.string().max(100).default("English"),
  programmingLanguage: z.string().max(100).default("TypeScript"),
  style: z
    .enum(["Conversational", "Structured", "Detailed"])
    .default("Conversational"),
  length: z.enum(["Short", "Balanced", "Detailed"]).default("Balanced"),
});
export type Profile = z.infer<typeof profileSchema>;
// "default" keeps the base tokens; the rest are the Coatcard themes (palette blocks in renderer/styles/tokens.css).
export const appearanceThemes = [
  "default",
  "coatcard-dark",
  "coatcard-light",
  "dark-modern-like",
  "solarized-dark-like",
  "monokai-like",
  "high-contrast",
] as const;
export const appearanceSchema = z.object({
  theme: z.enum(appearanceThemes).default("default"),
  mode: z.enum(["glass", "reduced", "solid"]).default("glass"),
  surfaceStrength: z.number().min(0.82).max(1).default(0.9),
  hideWorkspaceTitlebar: z.boolean().default(false),
  reduceMotion: z.boolean().default(false),
});
export const settingsSchema = z.object({
  appearance: appearanceSchema.default({
    theme: "default",
    mode: "glass",
    surfaceStrength: 0.9,
    hideWorkspaceTitlebar: false,
    reduceMotion: false,
  }),
  defaultCodeLanguage: z.string().trim().min(1).max(100).default("TypeScript"),
  textModel: modelId.default("gemini-3.5-flash-lite"),
  liveModel: modelId.default("gemini-3.8-live"),
  retainHistory: z.boolean().default(false),
  agentEnabled: z.boolean().default(true),
  researchEnabled: z.boolean().default(false),
  // Pre-generates answers to common questions. Off: it costs several gateway calls per profile change.
  prepareAnswers: z.boolean().default(false),
  codeExecutionEnabled: z.boolean().default(true),
  responseMode: z.enum(["fast", "thorough"]).default("fast"),
  alwaysOnTop: z.boolean().default(true),
  opacity: z.number().min(0.4).max(1).default(1),
  questionDebounceMs: z.number().int().min(300).max(2000).default(500),
  systemTray: z.boolean().default(false),
  humanizeSpeech: z.boolean().default(true),
  shortcuts: z
    .object({
      toggle: z.string().max(80),
      pause: z.string().max(80),
      chat: z.string().max(80),
      copy: z.string().max(80),
    })
    .default({
      toggle: "CommandOrControl+Shift+Space",
      pause: "CommandOrControl+Shift+P",
      chat: "CommandOrControl+Shift+J",
      copy: "CommandOrControl+Shift+C",
    }),
});
export type Settings = z.infer<typeof settingsSchema>;
export const categorySchema = z.enum([
  "technical",
  "coding",
  "system-design",
  "behavioral",
  "clarification",
  "general",
]);
export const answerSchema = z.object({
  question: z.string().min(1).max(6000),
  category: categorySchema,
  responseRole: z.enum(["candidate", "technical", "conversational"]).optional(),
  answer: z.string().min(1).max(30000),
  keyPoints: z.array(z.string().max(2000)).max(12),
  code: z.string().max(30000).nullable(),
  codeExplanation: z.string().max(15000).optional(),
  language: z.string().max(100).nullable(),
  timeComplexity: z.string().max(500).nullable(),
  spaceComplexity: z.string().max(500).nullable(),
  edgeCases: z.array(z.string().max(1000)).max(12),
  clarifyingNotes: z.string().max(3000).nullable(),
  status: z.literal("success"),
  grounding: groundingSchema.optional(),
  codeVerification: codeVerificationSchema.optional(),
});
export type Answer = z.infer<typeof answerSchema>;
export type FloatingTurn = {
  id: string;
  question: string;
  answer: Answer | null;
  source: "interview" | "chat" | "rewrite";
  status: "pending" | "complete" | "cancelled" | "failed";
  createdAt: number;
  error?: string;
};
export const conversationContextSchema = z.object({
  version: z.literal(1),
  updatedAt: z.number(),
  exchanges: z
    .array(
      z.object({
        id: z.string().uuid(),
        sessionId: z.string().uuid().nullable(),
        question: z.string().min(2).max(6000),
        answer: answerSchema.nullable(),
        askedAt: z.number(),
      }),
    )
    .max(3),
  followUps: z
    .array(
      z.object({ role: z.enum(["user", "model"]), text: z.string().max(6000) }),
    )
    .max(6),
});
export type ConversationContext = z.infer<typeof conversationContextSchema>;
export const answerRequestSchema = z.object({
  question: z.string().trim().min(2).max(6000),
  instruction: z.string().max(1000).optional(),
});
export const chatRequestSchema = z.object({
  message: z.string().trim().min(1).max(12000),
  useContext: z.boolean().default(true),
  floating: z.boolean().default(false),
  codeLanguage: z.string().trim().min(1).max(100).optional(),
});
export const audioSchema = z.object({
  data: z
    .string()
    .min(4)
    .max(12800)
    .regex(/^[A-Za-z0-9+/]*={0,2}$/),
  sessionId: z.string().uuid(),
  sequence: z.number().int().min(0),
});
export type Segment = {
  id: string;
  sessionId: string;
  timestamp: number;
  text: string;
  final: boolean;
  speaker?: string;
};
export type ChatMessage = { role: "user" | "model"; text: string };
export type CaptureStatus =
  "STOPPED" | "STARTING" | "CAPTURING" | "PAUSED" | "ERROR";
export type QuestionState =
  | "IDLE"
  | "TRANSCRIBING"
  | "POSSIBLE_QUESTION"
  | "QUESTION_CONFIRMED"
  | "GENERATING_ANSWER"
  | "ANSWER_READY"
  | "ERROR";
export type LocalHistoryPage = { rows: SessionRecord[]; nextCursor: string | null };
export type SessionRecord = {
  id: string;
  started: number;
  ended: number | null;
  answers: Answer[];
  transcripts: Segment[];
  title?: string;
  notes?: string;
  tags?: string[];
};
export type GatewaySessionStatus = {
  loggedIn: boolean;
  gatewayUrl: string;
  email: string | null;
  role: string | null;
  plan: string | null;
  installationId: string | null;
  secureStorageAvailable: boolean;
};
export const accountUsageSchemas = {
  account: z.object({
    created_at: z.string().nullish(),
    status: z.string().optional(),
    limits: z.object({ max_requests_per_min: z.number().nullish() }).nullish(),
    usage: z.object({ total_requests: z.number().optional() }).nullish(),
  }),
  quota: z.object({
    used_today: z.number(), limit: z.number().nullable(),
    remaining: z.number().nullable(), reset_in_seconds: z.number().nullable(),
  }),
  activity: z.object({
    overall: z.object({ avg_latency_ms: z.number().nullish() }).nullable(),
  }),
  breakdown: z.object({
    days: z.number(), total_requests_today: z.number(), total_requests_window: z.number(),
    services: z.array(z.object({
      service: z.string(), label: z.string(), requests_today: z.number(), requests_window: z.number(),
      requests_last_hour: z.number(), observed_tokens: z.number(), estimated_tokens: z.number(),
      succeeded: z.number(), failed: z.number(), last_used: z.string().nullish(),
      today_succeeded: z.number().optional(),
      today_failed: z.number().optional(),
      today_cancelled: z.number().optional(),
      today_observed_tokens: z.number().optional(),
      today_estimated_tokens: z.number().optional(),
      hourly_limit: z.object({ min_requests: z.number() }).nullish(),
    })),
  }),
};
export type AccountUsageDashboard = {
  [K in keyof typeof accountUsageSchemas]: z.infer<(typeof accountUsageSchemas)[K]> | null;
};

export type GatewayUsageBucket = {
  event_count: number;
  counters: Record<string, number>;
};
export type GatewayUsageSummary = {
  from: string;
  to: string;
  observed: GatewayUsageBucket;
  estimated: GatewayUsageBucket;
  missing: { event_count: number };
  request_count?: number;
  attempt_count?: number;
  request_outcomes?: {
    succeeded: number;
    failed: number;
    cancelled: number;
    unresolved: number;
  };
};
export type GatewayUsageEvent = {
  event_id: string;
  request_id: string;
  operation: string;
  status: string;
  occurred_at: string;
  latency_ms: number | null;
  retries: number;
  usage:
    | ({
        source?: string;
        input_tokens?: number;
        output_tokens?: number;
        total_tokens?: number;
        [key: string]: unknown;
      })
    | null;
};
export type GatewayUsageEventsResponse = {
  events: GatewayUsageEvent[];
  next_cursor: string | null;
};
export type AppState = {
  windowMaximized?: boolean;
  activeLiveModel?: string;
  modelNotice?: string;
  agent?: AgentSnapshot;
  gatewaySession?: GatewaySessionStatus;
  profile: Profile;
  settings: Settings;
  hasKey: boolean;
  keySource: "environment" | "encrypted" | "none";
  platform: string;
  capture: CaptureStatus;
  audioWarning?: string | null;
  liveStatus:
    "DISCONNECTED" | "CONNECTING" | "CONNECTED" | "RECONNECTING" | "ERROR";
  liveOutputText: string;
  sessionId: string | null;
  questionState: QuestionState;
  conversationContext: ConversationContext;
  transcripts: Segment[];
  answer: Answer | null;
  question: string;
  answerBusy: boolean;
  answerPreview?: string;
  floatingVisible?: boolean;
  floatingReply?: Answer | null;
  floatingHistory?: FloatingTurn[];
  floatingChatBusy?: boolean;
  resumeBusy?: boolean;
  resumeError?: string | null;
  chat: ChatMessage[];
  chatBusy: boolean;
  error: string | null;
  diagnostics: { event: string; timestamp: number; durationMs?: number }[];
};
export type Command =
  | { type: "dismissError" }
  | { type: "appearance"; value: z.input<typeof appearanceSchema> }
  | { type: "agentTool"; value: { name: string; args: unknown } }
  | { type: "note"; value: { text: string; category: string } }
  | { type: "reviewNote"; value: string }
  | { type: "deleteNote"; value: string }
  | { type: "clearNotes" }
  | { type: "clarify"; value: string }
  | { type: "importMaterial" }
  | {
      type: "saveMaterial";
      value: { name: string; collection: string; text: string };
    }
  | { type: "deleteMaterial"; value: string }
  | { type: "profile"; value: Profile }
  | { type: "settings"; value: Settings }
  | { type: "health" }
  | { type: "liveHealth" }
  | { type: "answer"; value: z.infer<typeof answerRequestSchema> }
  | { type: "cancelAnswer" }
  | { type: "chat"; value: z.input<typeof chatRequestSchema> }
  | { type: "cancelChat" }
  | { type: "clearChat" }
  | { type: "clearContext" }
  | { type: "start" }
  | { type: "captureStatus"; value: CaptureStatus }
  | { type: "audioWarning"; value: string | null }
  | { type: "stop" }
  | { type: "pause" }
  | { type: "audio"; value: z.infer<typeof audioSchema> }
  | { type: "sources" }
  | { type: "selectSource"; value: string }
  | { type: "history" }
  | { type: "historyPage"; value?: { cursor?: string } }
  | {
      type: "updateSession";
      value: { id: string; title?: string; notes?: string; tags?: string[] };
    }
  | { type: "deleteSession"; value: string }
  | { type: "clearHistory" }
  | { type: "float" }
  | { type: "workspace" }
  | { type: "importResume" }
  | { type: "extractResume"; value: string }
  | { type: "codeLanguage"; value: string; entryId?: string }
  | { type: "clearFloatingHistory" }
  | { type: "retryTurn"; value: string }
  | { type: "resetProfile" }
  | { type: "window"; value: "minimize" | "toggleMaximize" | "close" | "compact" }
  | { type: "copy"; value: string };
export type Result<T = unknown> =
  { ok: true; value: T } | { ok: false; error: string };
export type GatewayBridge = {
  accountUsage: () => Promise<Result<AccountUsageDashboard>>;
  requestOtp: (input: {
    gatewayUrl: string;
    email: string;
  }) => Promise<Result<{ message?: string }>>;
  verifyOtp: (input: {
    gatewayUrl: string;
    email: string;
    otp: string;
    referralCode?: string;
  }) => Promise<Result<GatewaySessionStatus>>;
  logout: () => Promise<Result<GatewaySessionStatus>>;
  sessionStatus: () => Promise<Result<GatewaySessionStatus>>;
  usageSummary: (input?: {
    from?: string;
    to?: string;
  }) => Promise<Result<GatewayUsageSummary>>;
  usageEvents: (input?: {
    limit?: number;
    cursor?: string;
  }) => Promise<Result<GatewayUsageEventsResponse>>;
};
/** What Settings > Updates shows. `version` is the installed version. */
export type UpdateStatus = {
  state:
    | "idle"
    | "checking"
    | "downloading"
    | "ready"
    | "uptodate"
    | "error"
    | "unavailable";
  version: string;
  latest?: string;
  percent?: number;
  message?: string;
  /** Facts about the last check. They stay while the state changes. */
  transferred?: number;
  total?: number;
  checkedAt?: number;
  releaseDate?: string;
  notes?: string;
  size?: number;
};
export type UpdatesBridge = {
  status: () => Promise<Result<UpdateStatus>>;
  check: () => Promise<Result<UpdateStatus>>;
  install: () => Promise<Result<UpdateStatus>>;
  /** Opens this app's release page in the default browser. */
  openReleases: () => Promise<Result<true>>;
  onStatus: (cb: (status: UpdateStatus) => void) => () => void;
};
export type Bridge = {
  state: () => Promise<AppState>;
  command: <T = unknown>(command: Command) => Promise<Result<T>>;
  onState: (cb: (state: AppState) => void) => () => void;
  onAction: (cb: (action: string) => void) => () => void;
  dictate: () => Promise<Result<string>>;
  cancelDictation: () => Promise<Result>;
  gateway: GatewayBridge;
  updates: UpdatesBridge;
};
declare global {
  interface Window {
    copilot: Bridge;
  }
}
