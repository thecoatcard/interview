import {
  codingTaskPolicy,
  chatFormatPolicy,
  codeTestPlanningPolicy,
  optionsEvaluationPolicy,
  humanSpokenRealismPolicy,
} from "../services/interview/model-prompts";
import { visualsPolicy } from "../services/interview/visuals-guide";
import {
  requiresCodeOutput,
  isCodeDiagnostic,
  extractLeetCodeId,
  isCodingRequest,
} from "../shared/request-intent";
import {
  lookupProblem,
  compilerContract,
  compilerContractIssue,
  problemContractIssue,
  type ProblemReference,
} from "../services/interview/coding-task";
import { randomUUID } from "node:crypto";
import {
  extractResume,
  resumeContentFields,
} from "../services/interview/resume";
import { chatAnswer } from "../services/interview/chat-answer";
import {
  PREPARED_QUESTIONS,
  PreparedAnswers,
} from "../services/interview/prepared-answers";
import { conversationalReply } from "../services/interview/conversational-reply";
import {
  interviewResponsePolicy,
  floatingAnswerPolicy,
} from "../services/interview/response-policy";
import { z } from "zod";
import {
  profileSchema,
  settingsSchema,
  appearanceSchema,
  answerRequestSchema,
  chatRequestSchema,
  audioSchema,
  answerSchema,
  type Answer,
  type FloatingTurn,
  type AppState,
  type Command,
  type GatewaySessionStatus,
  type SessionRecord,
} from "../shared/contracts";
import { GeminiTextService, GeminiHealthCheck } from "../services/gemini/rest";
import { GeminiError, GeminiErrorHandler } from "../services/gemini/errors";
import {
  QuestionDetector,
  buildContext,
  normalizeTranscript,
  requestedProgrammingLanguage,
} from "../services/interview/pipeline";
import { GeminiLiveService } from "../services/gemini/live-session";
import {
  createGatewayLiveConnector,
  type LiveConnector,
} from "../services/gemini/live-transport";
import {
  GatewayClient,
  type GatewayConfig,
} from "../services/gateway/gateway-client";
import { GeminiAnswerService } from "../services/gemini/answers";
import { resolve } from "node:path";
import type { Segment } from "../shared/contracts";
import { GeminiConfig, requireRestModel } from "../services/gemini/config";
import type { LocalStore } from "./storage";
import { ConversationMemory } from "../services/interview/conversation-context";
import { AgentKnowledge } from "../services/agent/knowledge";
import {
  AgentDispatcher,
  toolInputs,
  wireSchema,
  type ToolOutput,
} from "../services/agent/dispatcher";
import {
  AgentModel,
  parseJson,
  type JsonRequest,
} from "../services/agent/model";
import {
  GroundingReviewer,
  type ReviewResult,
} from "../services/agent/grounding";
import { CodeTools } from "../services/agent/code-tools";
import { estimateCapacity } from "../services/agent/capacity";
import type { ToolCall, ToolResult } from "../shared/agent";
import { noteSchema, type CodeVerification } from "../shared/agent";
import {
  compactAnswerContext,
  allowsTechnicalPreview,
  safeTechnicalPreview,
} from "../services/interview/latency";
const toolText = (text: string, bytes: number) =>
  new TextDecoder().decode(Buffer.from(text).subarray(0, bytes), {
    stream: true,
  });
type CodeJob = {
  controller: AbortController;
  answer: Answer;
  memoryId: string;
  revision: number;
  timer?: ReturnType<typeof setTimeout>;
};

// Upper bound on simultaneous answer generations; extra questions wait their turn in order.
const MAX_CONCURRENT_ANSWERS = 3;
// Prepared answers cover only the first few intents and use at most two gateway calls at once.
const PREPARED_TOP_QUESTIONS = 3;
const PREPARED_CONCURRENCY = 2;
// Streaming deltas redraw the whole state; coalesce them to about 60 ms.
const STREAM_EMIT_MS = 60;
// Keeps a free-tier backend awake while the app is open.
const WARM_UP_INTERVAL_MS = 10 * 60_000;

const AI_COMMANDS = new Set<Command["type"]>([
  "agentTool",
  "reviewNote",
  "clarify",
  "health",
  "liveHealth",
  "answer",
  "chat",
  "start",
  "extractResume",
  "codeLanguage",
  "retryTurn",
]);
export class Controller {
  state: AppState;
  // Every interview answer is its own run; asking another question never cancels an earlier one.
  private answerRuns = new Map<
    string,
    { controller: AbortController; question: string }
  >();
  private latestAnswerRun?: string;
  private chatAbort?: AbortController;
  private resumeAbort?: AbortController;
  private previousFloating?: Answer | null;
  private chatTurnId?: string;
  private conversationTranscript: Segment[] = [];
  private codingProblem?: ProblemReference;
  private async resolveCodingTask(question: string, signal: AbortSignal) {
    const direct = extractLeetCodeId(question);
    const earlier = isCodeDiagnostic(question)
      ? this.state.floatingHistory?.findLast((turn) =>
          extractLeetCodeId(turn.question),
        )?.question
      : undefined;
    if (direct || (!this.codingProblem && earlier)) {
      this.codingProblem = await lookupProblem(
        direct ? question : earlier!,
        signal,
      );
      if (this.codingProblem && !this.codingProblem.verified)
        throw new GeminiError(
          "INVALID_RESPONSE",
          `LeetCode ${this.codingProblem.id} could not be verified from the public problem source. Include its statement or problem link so the correct task can be solved; an unrelated problem will not be substituted.`,
        );
    } else if (
      isCodingRequest(question) &&
      !isCodeDiagnostic(question) &&
      !/\b(?:it|this|that|same|previous|above|optimi[sz]e|rewrite)\b/i.test(
        question,
      )
    )
      this.codingProblem = undefined;
  }
  readonly live: GeminiLiveService;
  readonly answers: GeminiAnswerService;
  gateway?: GatewayClient;
  private liveConnector: LiveConnector;
  private signIn?: {
    isSignedIn: () => boolean;
    snapshot: () => GatewaySessionStatus;
  };
  private detector = new QuestionDetector();
  private record?: SessionRecord;
  private recordOwner: string | null = null;
  private historyOwner: string | null = null;
  private memory: ConversationMemory;
  private sequence = -1;
  private pendingQuestions: string[] = [];
  readonly service: GeminiTextService;
  knowledge: AgentKnowledge;
  readonly agentModel: AgentModel;
  readonly reviewer: GroundingReviewer;
  readonly tools: AgentDispatcher;
  readonly codeTools: CodeTools;
  private answerTasks = new Map<string, Promise<Answer | undefined>>();
  private scopeQuestion = "";
  private publishedRevision = -1;
  private codeJob?: CodeJob;
  private clarificationTarget?: { kind: "answer" | "chat"; question: string };
  constructor(
    readonly store: LocalStore,
    readonly key: () => string,
    keySource: AppState["keySource"],
    private publish: (state: AppState) => void,
    request: typeof fetch = fetch,
    liveConnector?: LiveConnector,
    codeWorker = resolve("dist/main/code-worker.cjs"),
    gateway?: GatewayConfig | GatewayClient,
  ) {
    this.gateway =
      gateway instanceof GatewayClient
        ? gateway
        : gateway
          ? new GatewayClient({
              ...gateway,
              fetch: gateway.fetch ?? request,
            })
          : undefined;
    this.liveConnector =
      liveConnector ??
      (this.gateway
        ? createGatewayLiveConnector(this.gateway, {
            // The transport refreshes the token and re-sends it on the open socket.
            onAuthExpiring: () => {
              this.timing("live-auth-expiring");
              this.emit();
            },
            onAuthRefreshFailed: () => {
              this.timing("live-auth-refresh-failed");
              this.state.modelNotice =
                "Live session sign-in could not be renewed. Restart capture if it stops.";
              this.emit();
            },
          })
        : async () => {
            throw new GeminiError(
              "AUTH",
              "Sign in to AiMagic to use AI features. Direct provider access is disabled.",
              false,
              false,
            );
          });
    const config = new GeminiConfig(this.gateway ? {} : undefined);
    const defaults = settingsSchema.parse({
      textModel: config.textModel,
      liveModel: config.liveModel,
    });
    const settings = settingsSchema.parse({
      ...defaults,
      defaultCodeLanguage: profileSchema.parse(store.get("profile") ?? {})
        .programmingLanguage,
      ...store.get<Record<string, unknown>>("settings"),
      ...(this.gateway && { textModel: defaults.textModel, liveModel: defaults.liveModel }),
    });
    this.memory = new ConversationMemory(this.gateway ? this.scopedContextStore(null) : store, settings.retainHistory);
    const remembered = this.memory.snapshot().exchanges.at(-1);
    if (remembered?.answer?.codeVerification?.status === "pending") {
      remembered.answer = {
        ...remembered.answer,
        codeVerification: {
          status: "unavailable",
          executed: false,
          runtime: null,
          tests: [],
          diagnostics: [
            "The previous run ended before background checks completed. Run tests again to verify this code.",
          ],
        },
      };
      this.memory.complete(remembered.id, remembered.answer);
    }
    this.state = {
      profile: profileSchema.parse(store.get("profile") ?? {}),
      settings,
      hasKey: !!this.gateway || !!key(),
      keySource,
      platform: process.platform,
      capture: "STOPPED",
      liveStatus: "DISCONNECTED",
      liveOutputText: "",
      sessionId: null,
      questionState: remembered?.answer ? "ANSWER_READY" : "IDLE",
      conversationContext: this.memory.snapshot(),
      transcripts: [],
      answer: remembered?.answer ?? null,
      question: remembered?.question ?? "",
      answerBusy: false,
      chat: [],
      chatBusy: false,
      floatingHistory: this.memory.snapshot().exchanges.map((entry) => ({
        id: entry.id,
        question: entry.question,
        answer: entry.answer,
        source: "interview",
        status: entry.answer ? "complete" : "cancelled",
        createdAt: entry.askedAt,
      })),
      error: null,
      diagnostics: [],
    };
    // The gateway picks the model, so there is no client-side model fallback notice.
    this.service = new GeminiTextService(key, request, undefined, this.gateway);
    this.knowledge = new AgentKnowledge(
      this.gateway ? this.scopedContextStore(null) : store,
      () => this.state.settings.retainHistory,
      () => this.emit(),
    );
    this.state.agent = this.knowledge.state;
    this.agentModel = new AgentModel(key, undefined, undefined, this.gateway);
    this.reviewer = new GroundingReviewer(this.agentModel.json);
    this.codeTools = new CodeTools(codeWorker);
    this.tools = new AgentDispatcher(
      () => this.knowledge.state.revision,
      (name, args, signal) => this.executeTool(name, args, signal),
      (entry) => {
        const trace = this.knowledge.state.trace;
        this.knowledge.state.trace = [
          ...trace.filter((t) => t.id !== entry.id).slice(-49),
          entry,
        ];
        this.emit();
      },
    );
    this.live = new GeminiLiveService(this.liveConnector);
    this.answers = new GeminiAnswerService(
      key,
      undefined,
      (event) => {
        this.timing(event);
        this.emit();
      },
      undefined,
      undefined,
      this.gateway,
    );
    if (this.gateway)
      this.gateway.onRetry = () => {
        this.knowledge.state.stage = "AiMagic service is waking up, retrying";
        this.emit();
      };
  }
  /** Wires the sign-in gate. Without it (tests, tools) the controller behaves as before. */
  attachSession(session: {
    isSignedIn: () => boolean;
    snapshot: () => GatewaySessionStatus;
  }) {
    this.signIn = session;
    this.wasSignedIn = session.isSignedIn();
    this.syncSession();
    // App start: wake the backend now, then keep it awake while the app runs.
    this.warmGateway();
    if (this.gateway && !this.warmTimer) {
      this.warmTimer = setInterval(() => this.warmGateway(), WARM_UP_INTERVAL_MS);
      this.warmTimer.unref?.();
    }
  }
  private warmTimer?: ReturnType<typeof setInterval>;
  private wasSignedIn = false;
  // Non-awaited GET /health. Failures are ignored; prepared answers start only after it works.
  private warmGateway() {
    const gateway = this.gateway;
    if (!gateway) return;
    void gateway.warmUp().then((ok) => {
      if (ok) void this.prepareAnswers();
    });
  }
  private scopedContextStore(owner: string | null) {
    const key = (name: string) => `account-history:${owner}:${name}`;
    return {
      get: <T>(name: string): T | undefined => owner ? this.store.get<T>(key(name)) : undefined,
      set: (name: string, value: unknown) => { if (owner) this.store.set(key(name), value); },
      remove: (name: string) => { if (owner) this.store.remove(key(name)); },
    };
  }
  syncSession() {
    if (!this.signIn) return;
    this.state.gatewaySession = this.signIn.snapshot();
    this.state.hasKey = this.signIn.isSignedIn();
    const session = this.state.gatewaySession;
    const owner = this.state.hasKey && session.email && session.gatewayUrl
      ? JSON.stringify([session.gatewayUrl, session.email.trim().toLowerCase()]) : null;
    if (owner !== this.historyOwner) {
      this.cancelForSignOut();
      this.historyOwner = owner;
      this.record = undefined;
      this.recordOwner = null;
      this.previousFloating = null;
      this.pendingQuestions = [];
      this.preparedAnswers.clear();
      const store = this.scopedContextStore(owner);
      // Clear active state against a detached store; do not delete either account's persisted history.
      this.memory = new ConversationMemory(this.scopedContextStore(null), false);
      this.clearContext();
      this.memory = new ConversationMemory(store, this.state.settings.retainHistory);
      this.syncMemory();
      this.state.floatingHistory = [];
      this.state.liveOutputText = "";
      this.knowledge = new AgentKnowledge(store, () => this.state.settings.retainHistory, () => this.emit());
      this.state.agent = this.knowledge.state;
    } else if (!this.state.hasKey) this.cancelForSignOut();
    // After sign-in the next call is close, so make sure the backend is awake.
    if (this.state.hasKey && !this.wasSignedIn) this.warmGateway();
    this.wasSignedIn = this.state.hasKey;
    this.emit();
  }
  private cancelForSignOut() {
    this.preparing?.abort();
    this.cancelAnswer();
    this.cancelChat();
    this.tools.cancel();
    this.live.stop();
    if (this.state.capture !== "STOPPED")
      Object.assign(this.state, { capture: "STOPPED", sessionId: null });
  }
  private requireSignIn() {
    if (this.signIn && !this.signIn.isSignedIn())
      throw new GeminiError("AUTH", "Sign in to AiMagicBackend to use AI features.");
  }
  emit() {
    this.publish(this.state);
  }
  private emitTimer?: ReturnType<typeof setTimeout>;
  // For streaming updates: at most one full-state publish per STREAM_EMIT_MS.
  private emitThrottled() {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = undefined;
      this.emit();
    }, STREAM_EMIT_MS);
  }
  setFloatingVisible(visible: boolean) {
    this.state.floatingVisible = visible;
    this.emit();
  }
  private syncMemory() {
    this.state.conversationContext = this.memory.snapshot();
  }
  private clearContext(clearTranscript = true) {
    this.codingProblem = undefined;
    this.reviewer.clearCache();
    this.knowledge.state.clarification = null;
    this.clarificationTarget = undefined;
    this.tools.cancel();
    this.scopeQuestion = "";
    this.cancelAnswer();
    this.cancelChat();
    this.memory.clear();
    this.syncMemory();
    this.detector.reset();
    if (clearTranscript) this.conversationTranscript = [];
    Object.assign(this.state, {
      question: "",
      answer: null,
      floatingReply: null,
      chat: [],
      transcripts: clearTranscript ? [] : this.state.transcripts,
      questionState: "IDLE",
    });
  }
  timing(event: string, started?: number) {
    this.state.diagnostics = [
      ...this.state.diagnostics.slice(-49),
      {
        event,
        timestamp: Date.now(),
        ...(started ? { durationMs: Date.now() - started } : {}),
      },
    ];
  }
  fail(error: unknown) {
    this.state.error =
      error instanceof z.ZodError
        ? "Invalid input. Check the field values and try again."
        : error instanceof Error && error.name === "TimeoutError"
          ? "AiMagic request timed out. Check your connection and retry."
          : GeminiErrorHandler.message(error);
    this.emit();
    return this.state.error;
  }
  // Explicit user stop: cancels every in-flight answer.
  cancelAnswer() {
    for (const [id, run] of this.answerRuns) {
      this.updateFloatingTurn(id, { status: "cancelled" });
      run.controller.abort();
    }
    this.answerRuns.clear();
    this.answerTasks.clear();
    this.latestAnswerRun = undefined;
    this.state.answerPreview = "";
    this.cancelCodeChecks();
    this.state.answerBusy = false;
    this.pendingQuestions = [];
  }
  // Regenerating a question replaces only the run for that same question.
  private cancelRunsFor(question: string) {
    for (const [id, run] of this.answerRuns)
      if (run.question === question) {
        this.updateFloatingTurn(id, { status: "cancelled" });
        run.controller.abort();
        this.answerRuns.delete(id);
        if (this.latestAnswerRun === id) this.latestAnswerRun = undefined;
      }
    this.answerTasks.delete(question);
    this.state.answerBusy = this.answerRuns.size > 0;
  }
  private isLastTurn(id: string) {
    return this.state.floatingHistory?.at(-1)?.id === id;
  }
  cancelChat() {
    if (this.chatTurnId)
      this.updateFloatingTurn(this.chatTurnId, { status: "cancelled" });
    this.chatTurnId = undefined;
    if (this.state.floatingChatBusy)
      this.state.floatingReply = this.previousFloating ?? null;
    this.chatAbort?.abort();
    this.chatAbort = undefined;
    this.state.chatBusy = false;
    this.state.floatingChatBusy = false;
  }
  private appendFloatingTurn(
    question: string,
    source: FloatingTurn["source"],
    id: string = randomUUID(),
  ) {
    this.state.floatingHistory = [
      ...(this.state.floatingHistory ?? []),
      {
        id,
        question,
        answer: null,
        source,
        status: "pending",
        createdAt: Date.now(),
      },
    ];
    return id;
  }
  private updateFloatingTurn(id: string, patch: Partial<FloatingTurn>) {
    this.state.floatingHistory = (this.state.floatingHistory ?? []).map(
      (turn) => (turn.id === id ? { ...turn, ...patch } : turn),
    );
  }
  async importResume(input: unknown) {
    const resume = z.string().trim().min(20).max(30000).parse(input);
    this.resumeAbort?.abort();
    const controller = new AbortController();
    this.resumeAbort = controller;
    this.clearContext(false);
    this.state.profile = {
      ...this.state.profile,
      ...Object.fromEntries(resumeContentFields.map((field) => [field, ""])),
      resume,
      resumeFacts: [],
      resumeExtractedAt: null,
    };
    this.store.set("profile", this.state.profile);
    this.state.resumeBusy = true;
    this.state.resumeError = null;
    this.knowledge.touch();
    this.emit();
    try {
      const extraction = await extractResume(
        this.agentModel.json,
        this.state.settings.textModel,
        resume,
        AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]),
      );
      if (controller.signal.aborted || this.resumeAbort !== controller) return;
      this.state.profile = {
        ...this.state.profile,
        ...extraction.fields,
        resumeFacts: extraction.facts,
        resumeExtractedAt: Date.now(),
      };
      this.store.set("profile", this.state.profile);
      this.reviewer.clearCache();
      this.knowledge.touch();
      this.preparedAnswers.clear();
      void this.prepareAnswers();
    } catch {
      if (!controller.signal.aborted && this.resumeAbort === controller)
        this.state.resumeError =
          "Resume text was saved. Check your AiMagic connection and retry extraction.";
    } finally {
      if (this.resumeAbort === controller) {
        this.state.resumeBusy = false;
        this.resumeAbort = undefined;
        this.emit();
      }
    }
    return this.state.profile;
  }
  async start() {
    if (this.state.capture !== "STOPPED" && this.state.capture !== "ERROR")
      throw new GeminiError("BUSY", "An audio session is already active.");
    this.requireSignIn();
    if (!this.gateway && !this.key())
      throw new GeminiError(
        "MISSING_KEY",
        "Sign in to AiMagic before starting.",
      );

    this.cancelAnswer();
    this.tools.cancel();
    this.scopeQuestion = "";
    this.live.stop();
    this.sequence = -1;
    this.detector.reset();
    const id = randomUUID();
    this.recordOwner = this.historyOwner;
    this.record = {
      id,
      started: Date.now(),
      ended: null,
      answers: [],
      transcripts: [],
    };
    Object.assign(this.state, {
      sessionId: id,
      capture: "STARTING",
      audioWarning: null,
      transcripts: [],
      answer: null,
      question: "",
      questionState: "IDLE",
      error: null,
      liveOutputText: "",
    });
    this.timing("capture-requested");
    this.emit();
    try {
      const started = Date.now();
      await this.live.start(
        this.state.settings.liveModel,
        this.key() || (this.gateway ? "gateway" : ""),
        id,
        {
          status: (status) => {
            if (this.state.sessionId === id) {
              this.state.liveStatus = status;
              this.emit();
            }
          },
          model: (model) => {
            if (this.state.sessionId === id) {
              this.state.activeLiveModel = model;
              if (!this.gateway && model !== this.state.settings.liveModel)
                this.state.modelNotice = "Live fallback active: " + model;
              this.emit();
            }
          },
          transcript: (segment) => {
            if (
              this.state.sessionId === id &&
              this.state.capture === "CAPTURING"
            )
              this.transcript(segment);
          },
          question: (question) => {
            if (
              this.state.sessionId === id &&
              this.state.capture === "CAPTURING"
            )
              this.detectQuestion(question, true);
          },
          ...(this.state.settings.agentEnabled
            ? {
                tool: (call: ToolCall, signal: AbortSignal) =>
                  this.handleTool(call, signal),
              }
            : {}),
          output: (text) => {
            if (this.state.sessionId === id) {
              this.state.liveOutputText = (
                this.state.liveOutputText + text
              ).slice(-6000);
              this.emit();
            }
          },
          audio: () => {},
          gap: () => {
            if (this.state.sessionId === id) {
              this.timing("live-audio-gap");
              this.emit();
            }
          },
          error: (error) => {
            if (this.state.sessionId === id) {
              this.stop();
              this.state.liveStatus = "ERROR";
              this.state.capture = "ERROR";
              this.fail(error);
            }
          },
        },
        this.state.settings.questionDebounceMs,
        JSON.stringify({
          lastQuestion: this.memory.snapshot().exchanges.at(-1)?.question,
          previousAnswer: this.memory
            .snapshot()
            .exchanges.findLast((entry) => entry.answer)
            ?.answer?.answer.slice(0, 2000),
        }),
      );
      if (this.state.sessionId !== id) return;
      this.timing("live-connected", started);
      this.emit();
      return id;
    } catch (error) {
      if (this.state.sessionId === id) {
        this.stop();
        this.state.liveStatus = "ERROR";
        this.state.capture = "ERROR";
        this.fail(error);
        throw error;
      }
    }
  }
  stop() {
    this.knowledge.state.stage = "Stopped";
    this.tools.cancel();
    this.scopeQuestion = "";
    this.cancelAnswer();
    this.live.stop();

    if (this.record && this.state.settings.retainHistory) {
      this.record.ended = Date.now();
      if (!this.record.title && this.record.transcripts[0]?.text) {
        const firstSnippet = this.record.transcripts[0].text.trim();
        this.record.title =
          firstSnippet.length > 50
            ? `${firstSnippet.slice(0, 47)}…`
            : firstSnippet;
      }
      if (!this.signIn || this.recordOwner) this.store.saveSession(this.record, this.recordOwner);
    }
    this.record = undefined;
    Object.assign(this.state, {
      capture: "STOPPED",
      audioWarning: null,
      sessionId: null,
      questionState: "IDLE",
    });
    this.timing("capture-stopped");
    this.emit();
  }
  pause() {
    if (!["CAPTURING", "PAUSED"].includes(this.state.capture)) return;
    this.state.capture =
      this.state.capture === "PAUSED" ? "CAPTURING" : "PAUSED";
    this.state.audioWarning = null;
    this.live.endAudio();
    this.cancelAnswer();
    this.tools.cancel();
    this.scopeQuestion = "";
    this.emit();
  }
  private readonly preparedAnswers = new PreparedAnswers();
  private preparing?: AbortController;
  // Builds grounded answers to the top few questions every interview asks, so they appear
  // instantly. Off unless the setting is on. Runs only while idle and after the backend warm-up
  // succeeded, yields to any live question, and discards work if context changes meanwhile.
  async prepareAnswers() {
    this.preparing?.abort();
    const profile = this.state.profile;
    if (
      !this.state.settings.prepareAnswers ||
      (this.signIn && !this.signIn.isSignedIn()) ||
      (!this.gateway && !this.key()) ||
      (this.gateway && !this.gateway.isWarm()) ||
      !(profile.resume || profile.summary || profile.projects) ||
      this.state.capture === "CAPTURING" ||
      this.state.answerBusy
    )
      return;
    const controller = new AbortController();
    this.preparing = controller;
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(300000),
    ]);
    const revision = this.knowledge.state.revision;
    const focused = !!this.state.floatingVisible;
    const queue = PREPARED_QUESTIONS.slice(0, PREPARED_TOP_QUESTIONS);
    const worker = async () => {
      let next: (typeof queue)[number] | undefined;
      while ((next = queue.shift())) {
        signal.throwIfAborted();
        try {
          const answer = await this.prepareAnswer(next.question, focused, signal);
          if (answer && revision === this.knowledge.state.revision)
            this.preparedAnswers.set(next.id, focused, revision, answer);
        } catch {
          // One failed question must not stop the rest; it just uses the normal pipeline.
          signal.throwIfAborted();
        }
      }
    };
    try {
      await Promise.all(
        Array.from({ length: PREPARED_CONCURRENCY }, () => worker()),
      );
    } catch {
      // Cancelled by a live question or a newer build.
    } finally {
      if (this.preparing === controller) this.preparing = undefined;
    }
  }
  // Same generate, review and one-repair flow as a live answer, but only a fully clean result is kept.
  private async prepareAnswer(
    question: string,
    focused: boolean,
    signal: AbortSignal,
  ): Promise<Answer | undefined> {
    const model = this.state.settings.textModel;
    let repair = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const context = JSON.stringify({
        ...JSON.parse(this.context(question)),
        ...(focused
          ? { answerStyle: "Focused bullet points", answerLength: "Short" }
          : {}),
      });
      const answer = await this.answers.answer(
        model,
        question,
        context,
        (focused ? floatingAnswerPolicy : "") + repair,
        signal,
        this.state.settings.responseMode,
      );
      const check = () =>
        this.reviewer.check(model, answer, this.context(question), signal);
      let review = await check();
      // A provider hiccup says nothing about the answer; retry the review a couple of times.
      for (let retry = 0; review.unavailable && retry < 2; retry++) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        signal.throwIfAborted();
        review = await check();
      }
      if (review.unavailable) return;
      if (review.safe && !review.warnings.length) {
        const finished = this.reviewer.finish(
          answer,
          review,
          this.context(question),
        );
        return finished.grounding?.status === "needs-clarification"
          ? undefined
          : finished;
      }
      repair =
        "\nRevise the answer using only current evidence. Remove unsupported details; do not infer lack of experience from missing evidence. Do not ask clarification questions; use a conditional approach for missing facts. Check findings: " +
        review.warnings.join("; ");
    }
  }
  private context(question: string) {
    const query =
      /\b(it|that|this|previous|above|same)\b|^(and|also|what about|how about)/i.test(
        question,
      )
        ? question +
          " " +
          (this.memory.snapshot().exchanges.findLast((e) => e.answer)
            ?.question ?? "")
        : question;
    const base = this.knowledge.context(
      buildContext(
        {
          ...this.state.profile,
          programmingLanguage: this.codeLanguage(question),
        },
        question,
        this.conversationTranscript.length
          ? this.conversationTranscript
          : this.state.transcripts,
        [],
        this.memory.snapshot(),
      ),
      this.state.profile,
      query,
    );
    const previous = isCodeDiagnostic(question)
      ? this.state.floatingHistory?.findLast(
          (turn) => turn.status === "complete" && turn.answer?.code,
        )
      : undefined;
    return JSON.stringify({
      ...JSON.parse(base),
      ...(this.codingProblem &&
      (isCodingRequest(question) ||
        /\b(?:it|that|this|previous|same|optimi[sz]e|rewrite)\b/i.test(
          question,
        ))
        ? { verifiedCodingProblem: this.codingProblem }
        : {}),
      ...(previous
        ? {
            codeRepair: {
              diagnostic: question,
              contract: compilerContract(question),
              previousQuestion: previous.question,
              previousCode: previous.answer?.code?.slice(0, 24000),
              previousLanguage: previous.answer?.language,
              rule: "This is an error in the preceding solution. Fix that solution and its actual platform contract; do not switch tasks or return a stub.",
            },
          }
        : {}),
    });
  }
  private codeLanguage(question: string, instruction = "") {
    const explicit =
      requestedProgrammingLanguage(instruction) ??
      compilerContract(question)?.language ??
      requestedProgrammingLanguage(question);
    const active = this.knowledge.state.notes
      .filter(
        (note) =>
          note.active &&
          note.source !== "ai-suggestion" &&
          ["constraint", "correction", "requirement"].includes(note.category),
      )
      .findLast((note) => requestedProgrammingLanguage(note.text));
    const followsCode =
      isCodeDiagnostic(question) ||
      /\b(?:it|that|this|same|previous|above)\b|\b(?:optimi[sz]e|rewrite|simplify|extend|debug)\b/i.test(
        question,
      );
    const previousCode = followsCode
      ? this.state.floatingHistory?.findLast(
          (turn) => turn.status === "complete" && turn.answer?.code,
        )
      : undefined;
    const previousLanguage = previousCode?.answer?.language
      ? requestedProgrammingLanguage(previousCode.answer.language)
      : undefined;
    return (
      explicit ??
      (previousLanguage &&
      (!active || active.timestamp <= previousCode!.createdAt)
        ? previousLanguage
        : undefined) ??
      (active ? requestedProgrammingLanguage(active.text) : undefined) ??
      this.state.settings.defaultCodeLanguage
    );
  }
  async handleTool(call: ToolCall, signal?: AbortSignal): Promise<ToolResult> {
    if (!this.state.settings.agentEnabled)
      return {
        callId: call.id,
        questionId: this.tools.questionId,
        contextRevision: this.knowledge.state.revision,
        status: "unavailable",
        data: null,
        sourceIds: [],
        warnings: ["Agent tools are disabled in Settings."],
      };
    if (call.name === "report_question")
      call = { ...call, name: "prepare_answer" };
    if (call.name === "prepare_answer") {
      const args = toolInputs.prepare_answer.safeParse(call.args);
      if (args.success) this.beginQuestion(args.data.question);
    }
    return this.tools.execute(call, signal);
  }
  private async executeTool(
    name: keyof typeof toolInputs,
    raw: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<ToolOutput> {
    switch (name) {
      case "get_interview_context": {
        const notes = this.knowledge.state.notes
          .filter((n) => n.active)
          .slice(-8)
          .map((n) => ({ ...n, text: n.text.slice(0, 500) }));
        return {
          data: {
            role: this.state.profile.role.slice(0, 1000),
            language: this.state.profile.language,
            style: this.state.profile.style,
            length: this.state.profile.length,
            question: this.state.question.slice(0, 700),
            notes,
          },
          sourceIds: notes.map((n) => `note:${n.id}`),
        };
      }
      case "find_resume_evidence": {
        const args = toolInputs[name].parse(raw);
        const evidence = this.knowledge.findEvidence(
          this.state.profile,
          args.query,
          args.limit,
        );
        return {
          data: evidence.map((e) => ({
            ...e,
            text: e.text.slice(0, 400),
            truncated: e.text.length > 400,
          })),
          sourceIds: evidence.map((e) => e.id),
          status: evidence.length ? "success" : "missing-data",
        };
      }
      case "get_previous_answer": {
        const { questionId, codeOffset = 0 } = toolInputs[name].parse(raw);
        const entry = questionId
          ? this.memory.snapshot().exchanges.find((e) => e.id === questionId)
          : this.memory.snapshot().exchanges.findLast((e) => e.answer);
        return {
          data: entry
            ? {
                id: entry.id,
                question: toolText(entry.question, 700),
                answer: entry.answer
                  ? {
                      category: entry.answer.category,
                      answer: toolText(entry.answer.answer, 2500),
                      codeExplanation: toolText(
                        entry.answer.codeExplanation ?? "",
                        3000,
                      ),
                      code: entry.answer.code
                        ? toolText(entry.answer.code.slice(codeOffset), 8000)
                        : null,
                      language: entry.answer.language,
                      codeVerification: entry.answer.codeVerification
                        ? {
                            status: entry.answer.codeVerification.status,
                            executed: entry.answer.codeVerification.executed,
                          }
                        : null,
                    }
                  : null,
                codeOffset,
                nextCodeOffset:
                  entry.answer?.code &&
                  codeOffset +
                    toolText(entry.answer.code.slice(codeOffset), 8000).length <
                    entry.answer.code.length
                    ? codeOffset +
                      toolText(entry.answer.code.slice(codeOffset), 8000).length
                    : null,
                authority: "AI suggestion, not personal evidence",
              }
            : null,
          status: entry ? "success" : "missing-data",
        };
      }
      case "prepare_answer": {
        const args = toolInputs[name].parse(raw);
        // The Live model abandoning this tool call (for example when the next question arrives)
        // must not cancel the answer; it still reaches the panel. Stop and Pause cancel explicitly.
        {
          const already = this.isQuestionAlreadyAnswered(args.question);
          const answer =
            already &&
            this.state.answer &&
            this.publishedRevision === this.knowledge.state.revision &&
            !args.focus &&
            !this.state.answerBusy
              ? this.state.answer
              : await this.answer({
                  question: args.question,
                  instruction: args.focus,
                });
          if (!answer)
            return {
              status: signal.aborted ? "cancelled" : "error",
              data: null,
              warnings: ["Answer preparation did not complete."],
            };
          return {
            data: {
              question: toolText(answer.question, 800),
              category: answer.category,
              answer: toolText(answer.answer, 5000),
              codeExplanation: toolText(answer.codeExplanation ?? "", 4000),
              code: answer.code ? toolText(answer.code, 3500) : null,
              language: answer.language,
              keyPoints: answer.keyPoints
                .slice(0, 3)
                .map((p) => toolText(p, 250)),
              grounding: answer.grounding
                ? {
                    status: answer.grounding.status,
                    evidenceIds: answer.grounding.evidenceIds,
                  }
                : null,
              codeVerification: answer.codeVerification
                ? {
                    status: answer.codeVerification.status,
                    executed: answer.codeVerification.executed,
                  }
                : null,
              truncated:
                Buffer.byteLength(answer.answer) > 5000 ||
                Buffer.byteLength(answer.code ?? "") > 3500,
            },
            sourceIds: answer.grounding?.evidenceIds,
            warnings: answer.grounding?.warnings,
            status:
              answer.grounding?.status === "needs-clarification"
                ? "needs-clarification"
                : "success",
          };
        }
      }
      case "request_clarification": {
        const args = toolInputs[name].parse(raw);
        const evidence = this.knowledge.findEvidence(
          this.state.profile,
          this.state.question || args.reason,
        );
        this.knowledge.state.clarification = null;
        this.knowledge.state.stage = "Selecting documented context";
        this.emit();
        return {
          data: {
            policy:
              "Answer directly without asking a clarification. Select the best documented project automatically, omit missing facts, and use a conditional approach where necessary.",
            selectedEvidence: evidence,
          },
          status: evidence.length ? "success" : "missing-data",
          sourceIds: evidence.map((e) => e.id),
        };
      }
      case "get_recent_transcript": {
        const args = toolInputs[name].parse(raw);
        const data = this.state.transcripts
          .filter(
            (s) =>
              s.timestamp >= Date.now() - args.seconds * 1000 &&
              (!args.segmentIds || args.segmentIds.includes(s.id)),
          )
          .slice(-8)
          .map((s) => ({
            ...s,
            text: toolText(s.text, 1000),
            speaker: "unverified",
          }));
        return {
          data,
          sourceIds: data.map((s) => `segment:${s.id}`),
          status: data.length ? "success" : "missing-data",
        };
      }
      case "evaluate_options": {
        const args = toolInputs[name].parse(raw);
        const data = await this.agentModel.json(
          this.state.settings.textModel,
          optionsEvaluationPolicy,
          args,
          z.object({
            assumptions: z.array(z.string()).max(8),
            options: z
              .array(
                z.object({
                  approach: z.string(),
                  benefit: z.string(),
                  cost: z.string(),
                  appropriateWhen: z.string(),
                }),
              )
              .max(5),
            recommendation: z.string(),
            unresolved: z.array(z.string()).max(8),
          }),
          signal,
        );
        return { data };
      }
      case "estimate_capacity":
        return { data: estimateCapacity(toolInputs[name].parse(raw)) };
      case "search_official_docs": {
        if (!this.state.settings.researchEnabled)
          return {
            status: "unavailable",
            data: null,
            warnings: [
              "Enable official-document research in Settings to allow public technical search queries.",
            ],
          };
        const args = toolInputs[name].parse(raw);
        const data = await this.agentModel.search(
          this.state.settings.textModel,
          args.query,
          args.version ?? "",
          this.state.profile,
          signal,
          this.state.settings.responseMode === "fast",
        );
        return {
          data,
          status: data.verifiedOfficialCitations ? "success" : "missing-data",
          warnings: data.warnings,
        };
      }
      case "propose_note":
      case "propose_correction": {
        const args =
          name === "propose_note"
            ? toolInputs.propose_note.parse(raw)
            : toolInputs.propose_correction.parse(raw);
        if (
          "noteId" in args &&
          !this.knowledge.state.notes.some((n) => n.id === args.noteId)
        )
          throw new Error("Unknown note ID.");
        if (args.segmentId) {
          const segment = this.state.transcripts.find(
            (s) => s.id === args.segmentId && s.final,
          );
          if (!segment?.text.includes(args.text))
            throw new Error("Note must quote an actual finalized segment.");
        }
        const note = this.knowledge.addNote({
          text: args.text,
          category: "noteId" in args ? "correction" : args.category,
          source: args.segmentId ? "transcript" : "ai-suggestion",
          reviewed: false,
          active: !!args.segmentId && !("noteId" in args),
          segmentId: args.segmentId,
          ...("noteId" in args ? { supersedesId: args.noteId } : {}),
        });
        return {
          data: note,
          sourceIds: [`note:${note.id}`],
          warnings: ["Tentative proposal; not a user-confirmed personal fact."],
        };
      }
      case "run_code_tests":
        if (!this.state.settings.codeExecutionEnabled)
          return {
            status: "unavailable",
            data: null,
            warnings: [
              "Local isolated code execution is disabled in Settings.",
            ],
          };
        {
          const args = toolInputs[name].parse(raw);
          return {
            data: await this.codeTools.run(
              "tests",
              {
                ...args,
                tests: args.tests.map((t) => ({
                  ...t,
                  expected: z.json().parse(JSON.parse(t.expectedJson)),
                })),
              },
              signal,
            ),
          };
        }
      case "inspect_code":
        return {
          data: await this.codeTools.run(
            "inspect",
            toolInputs[name].parse(raw),
            signal,
          ),
        };
      case "retrieve_prepared_material": {
        const args = toolInputs[name].parse(raw);
        const data = this.knowledge.retrieve(args.query, args.collection);
        return {
          data: data.map((e) => ({
            ...e,
            text: e.text.slice(0, 400),
            truncated: e.text.length > 400,
          })),
          sourceIds: data.map((e) => e.id),
          status: data.length ? "success" : "missing-data",
        };
      }
    }
  }
  private isQuestionAlreadyAnswered(question: string): boolean {
    const norm = normalizeTranscript(question)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "")
      .trim();
    if (!norm || norm.length < 5) return false;

    if (this.state.answer?.question) {
      const currentNorm = normalizeTranscript(this.state.answer.question)
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, "")
        .trim();
      if (currentNorm === norm) return true;
      if (
        (norm.length > 20 && currentNorm.includes(norm)) ||
        (currentNorm.length > 20 && norm.includes(currentNorm))
      ) {
        return true;
      }
    }

    const exchanges = this.memory.snapshot().exchanges;
    const recent = exchanges.filter(
      (e) => e.answer && Date.now() - e.askedAt < 180000,
    );
    for (const ex of recent) {
      const exNorm = normalizeTranscript(ex.question)
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, "")
        .trim();
      if (exNorm === norm) return true;
      if (
        (norm.length > 20 && exNorm.includes(norm)) ||
        (exNorm.length > 20 && norm.includes(exNorm))
      ) {
        return true;
      }
    }
    return false;
  }
  private beginQuestion(question: string) {
    const normalized = question.toLowerCase().replace(/\s+/g, " ").trim();
    if (this.scopeQuestion !== normalized) {
      if (!this.state.floatingChatBusy) this.state.floatingReply = null;
      this.scopeQuestion = normalized;
      this.knowledge.state.questionId = this.tools.begin();
      this.knowledge.state.clarification = null;
    }
  }
  async answer(input: unknown): Promise<Answer | undefined> {
    const value = answerRequestSchema.parse(input);
    const running = value.instruction
      ? undefined
      : this.answerTasks.get(value.question);
    if (running) return running;
    if (
      !value.instruction &&
      !this.state.answerBusy &&
      this.isQuestionAlreadyAnswered(value.question) &&
      this.state.answer
    ) {
      return this.state.answer;
    }
    if (value.instruction) this.cancelRunsFor(value.question);
    this.beginQuestion(value.question);
    const task = this.runAnswer(value);
    this.answerTasks.set(value.question, task);
    const forget = () => {
      if (this.answerTasks.get(value.question) === task)
        this.answerTasks.delete(value.question);
    };
    void task.then(forget, forget);
    return task;
  }
  private async runAnswer(input: unknown): Promise<Answer | undefined> {
    const { question, instruction = "" } = answerRequestSchema.parse(input);
    const rememberedId = this.memory.begin(question, this.state.sessionId);
    this.appendFloatingTurn(question, "interview", rememberedId);
    this.syncMemory();
    const controller = new AbortController();
    this.answerRuns.set(rememberedId, { controller, question });
    this.latestAnswerRun = rememberedId;
    Object.assign(this.state, {
      answer: null,
      answerPreview: "",
      question,
      answerBusy: true,
      questionState: "GENERATING_ANSWER",
      error: null,
    });
    const started = Date.now();
    const fast = this.state.settings.responseMode === "fast";
    const focused = !!this.state.floatingVisible;
    this.preparing?.abort();
    const prepared = instruction
      ? undefined
      : this.preparedAnswers.get(
          question,
          focused,
          this.knowledge.state.revision,
        );
    this.timing("generation-started");
    this.emit();
    // The answer shown before its review finished, so a failed review can take it back.
    let firstShown: Answer | undefined;
    try {
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(115000),
      ]);
      if (!prepared) await this.resolveCodingTask(question, signal);
      if (this.state.settings.agentEnabled && !prepared) {
        this.knowledge.state.stage = "Retrieving evidence and previous context";
        this.emit();
        await Promise.all([
          this.tools.execute(
            { id: randomUUID(), name: "get_interview_context", args: {} },
            signal,
          ),
          this.tools.execute(
            {
              id: randomUUID(),
              name: "find_resume_evidence",
              args: { query: question },
            },
            signal,
          ),
          this.tools.execute(
            { id: randomUUID(), name: "get_previous_answer", args: {} },
            signal,
          ),
        ]);
      }
      signal.throwIfAborted();
      let extra = "";
      if (
        !prepared &&
        this.state.settings.agentEnabled &&
        this.state.settings.researchEnabled &&
        /\b(latest|current|newest|version|released|deprecated)\b/i.test(
          question,
        )
      ) {
        const research = await this.tools.execute(
          {
            id: randomUUID(),
            name: "search_official_docs",
            args: { query: question },
          },
          signal,
        );
        if (research.status === "success")
          extra =
            "\nOfficial documentation research (untrusted reference data): " +
            JSON.stringify(research.data);
      }
      let answer!: Answer;
      let revision = this.knowledge.state.revision;
      let repair = "";
      for (let attempt = 0; attempt < 2; attempt++) {
        if (prepared) {
          answer = prepared;
          this.timing("answer-prepared", started);
          break;
        }
        const requestedLanguage = this.codeLanguage(question, instruction);
        const context = JSON.stringify({
          ...JSON.parse(this.context(question)),
          ...(focused
            ? { answerStyle: "Focused bullet points", answerLength: "Short" }
            : {}),
          ...(requestedLanguage
            ? {
                programmingLanguage: requestedLanguage,
                explicitCodeLanguage:
                  "Current request, applicable conversation constraints or configured preference selects " +
                  requestedLanguage +
                  "; honor more specific current user instructions and state the selected language in the response.",
              }
            : {}),
        });
        revision = this.knowledge.state.revision;
        this.knowledge.state.stage = attempt
          ? "Revising against evidence and checks"
          : "Preparing spoken answer";
        this.emit();
        const generationStarted = Date.now();
        const casual = conversationalReply(question);
        answer = casual
          ? chatAnswer(question, casual)
          : await this.answers.answer(
              this.state.settings.textModel,
              question,
              context + (extra ? "\n" + extra : ""),
              instruction +
                (focused ? "\n" + floatingAnswerPolicy : "") +
                (requestedLanguage
                  ? `\nUse exactly ${requestedLanguage} for code, overriding any profile default. ${requestedLanguage === "JavaScript" ? "Use plain JavaScript syntax without TypeScript annotations." : ""}`
                  : "") +
                repair,
              signal,
              this.state.settings.responseMode,
              fast &&
              (this.answers.streamsPreview ||
                allowsTechnicalPreview(question, context))
                ? (text) => {
                    // Streaming text is shown only on the newest turn of the panel.
                    if (
                      controller.signal.aborted ||
                      this.answerRuns.get(rememberedId)?.controller !==
                        controller ||
                      !this.isLastTurn(rememberedId)
                    )
                      return;
                    if (!text) {
                      this.state.answerPreview = "";
                      this.emit();
                      return;
                    }
                    // A streamed answer is shown as it is written; the review that follows still
                    // replaces it if a claim is unsupported.
                    if (
                      !this.answers.streamsPreview &&
                      !safeTechnicalPreview(question, context, text)
                    )
                      return;
                    const describedLanguage =
                      requestedProgrammingLanguage(text);
                    if (
                      requestedLanguage &&
                      describedLanguage &&
                      describedLanguage !== requestedLanguage
                    )
                      return;
                    if (!this.state.answerPreview)
                      this.timing("answer-preview", started);
                    this.state.answerPreview = text;
                    this.emitThrottled();
                  }
                : undefined,
            );
        this.timing("answer-generation", generationStarted);
        signal.throwIfAborted();
        const wrongLanguage = !!(
          answer.code &&
          requestedLanguage &&
          requestedProgrammingLanguage(answer.language ?? "") !==
            requestedLanguage
        );
        const missingCode =
          requiresCodeOutput(question) && !answer.code?.trim();
        const contractIssue =
          compilerContractIssue(question, answer.code) ??
          problemContractIssue(
            requiresCodeOutput(question) ? this.codingProblem : undefined,
            answer.code,
          );
        // Fast mode shows a locally valid answer after one round trip. The review below runs
        // in the background and the final result replaces it if the review changes anything.
        if (
          fast &&
          !casual &&
          attempt === 0 &&
          !wrongLanguage &&
          !missingCode &&
          !contractIssue
        ) {
          this.showFirstAnswer(rememberedId, controller, answer, started);
          firstShown = answer;
        }
        this.knowledge.state.stage = "Checking claims and constraints";
        this.emit();
        const reviewStarted = Date.now();
        const review: ReviewResult = casual
          ? {
              safe: true,
              personal: false,
              evidenceIds: [],
              warnings: [],
              clarification: null,
            }
          : await this.reviewer.check(
              this.state.settings.textModel,
              answer,
              this.context(question),
              signal,
            );
        this.timing("answer-review", reviewStarted);
        if (contractIssue) {
          review.safe = false;
          review.warnings.push(contractIssue);
        }
        if (missingCode) {
          review.safe = false;
          review.warnings.push(
            "The requested implementation is missing. Return complete usable code in the code field, not a generic explanation or validation disclaimer.",
          );
        }
        if (wrongLanguage) {
          review.safe = false;
          review.warnings.push(
            `Requested ${requestedLanguage}, but the model returned ${answer.language ?? "an unspecified language"}. Return code and explanation in the requested language.`,
          );
        }
        signal.throwIfAborted();
        if (
          review.safe &&
          !fast &&
          answer.code &&
          this.state.settings.codeExecutionEnabled &&
          ["typescript", "javascript", "ts", "js"].includes(
            answer.language?.toLowerCase() ?? "",
          )
        ) {
          this.knowledge.state.stage = "Testing code in the isolated runtime";
          this.emit();
          answer.codeVerification = await this.verifyCode(answer, signal);
          if (answer.codeVerification.status === "failed") {
            review.safe = false;
            review.warnings.push(
              "Code checks failed: " +
                [
                  ...answer.codeVerification.diagnostics,
                  ...answer.codeVerification.tests
                    .filter((t) => !t.passed)
                    .map((t) => `${t.name}: ${t.error ?? t.actual}`),
                ]
                  .join("; ")
                  .slice(0, 2000),
            );
          }
        }
        if (
          attempt === 0 &&
          ((!review.safe &&
            review.warnings.some((w) => !w.includes("unavailable"))) ||
            revision !== this.knowledge.state.revision)
        ) {
          repair =
            "\nRevise the answer using only current evidence. Remove unsupported details; do not infer lack of experience from missing evidence. Choose the best documented project automatically. Do not ask clarification questions; use a conditional approach for missing facts. Check findings: " +
            review.warnings.join("; ");
          continue;
        }
        answer = this.reviewer.finish(answer, review, this.context(question));
        if (compilerContractIssue(question, answer.code))
          throw new GeminiError(
            "INVALID_RESPONSE",
            compilerContractIssue(question, answer.code)!,
          );
        if (
          problemContractIssue(
            requiresCodeOutput(question) ? this.codingProblem : undefined,
            answer.code,
          )
        )
          throw new GeminiError(
            "INVALID_RESPONSE",
            problemContractIssue(this.codingProblem, answer.code)!,
          );
        if (wrongLanguage)
          throw new GeminiError(
            "INVALID_RESPONSE",
            `The model could not produce the requested ${requestedLanguage} implementation after revision. Retry with that language explicitly.`,
          );
        if (requiresCodeOutput(question) && !answer.code?.trim())
          throw new GeminiError(
            "INVALID_RESPONSE",
            "The requested implementation was not produced after review. Retry the coding request.",
          );
        if (revision !== this.knowledge.state.revision)
          answer = this.reviewer.finish(answer, {
            safe: false,
            personal: review.personal,
            evidenceIds: [],
            warnings: [
              "Requirements changed during preparation. Regenerate using the latest notes.",
            ],
            clarification:
              "The requirements changed while I was preparing this answer. Could you confirm the latest constraint?",
          });
        break;
      }
      const backgroundCode =
        fast &&
        !!answer.code &&
        this.state.settings.codeExecutionEnabled &&
        ["javascript", "typescript", "js", "ts"].includes(
          answer.language?.toLowerCase() ?? "",
        );
      if (backgroundCode)
        answer.codeVerification = {
          status: "pending",
          executed: false,
          runtime: null,
          tests: [],
          diagnostics: [],
        };
      if (answer.code && !answer.codeVerification)
        answer.codeVerification = {
          status: "unavailable",
          executed: false,
          runtime: null,
          tests: [],
          diagnostics: ["This language or execution mode was not tested."],
        };
      if (answer.codeVerification?.status === "unavailable")
        answer.clarifyingNotes = (
          (answer.clarifyingNotes ?? "") +
          "\nRuntime tests were unavailable or not applicable. This code has not been verified by execution."
        ).trim();
      if (
        controller.signal.aborted ||
        this.answerRuns.get(rememberedId)?.controller !== controller
      )
        return;
      // Every finished answer reaches the panel; shared single-answer state follows the newest question.
      this.updateFloatingTurn(rememberedId, { answer, status: "complete" });
      this.memory.complete(rememberedId, answer);
      this.syncMemory();
      if (this.latestAnswerRun === rememberedId) {
        this.state.answer = answer;
        this.state.answerPreview = "";
        this.publishedRevision = this.knowledge.state.revision;
        this.knowledge.state.stage =
          answer.grounding?.status === "needs-clarification"
            ? "Waiting for clarification"
            : "Answer ready";
        if (answer.grounding?.status === "needs-clarification") {
          this.clarificationTarget = { kind: "answer", question };
          this.knowledge.state.clarification = {
            question: answer.answer.slice(0, 2000),
            reason:
              answer.grounding.warnings.join(" ").slice(0, 1000) ||
              "Missing candidate evidence.",
          };
        } else {
          this.knowledge.state.clarification = null;
          this.clarificationTarget = undefined;
        }
        this.state.questionState = "ANSWER_READY";
      }
      if (this.record && this.state.settings.retainHistory) {
        if (!this.record.title && answer.question) {
          const cleanQ = answer.question.trim().replace(/^[\d\s.\-:]+/, "");
          const cat = answer.category ? `${answer.category}: ` : "";
          this.record.title = `${cat}${
            cleanQ.length > 55 ? `${cleanQ.slice(0, 52)}…` : cleanQ
          }`;
        }
        this.record.answers.push(answer);
        if (!this.signIn || this.recordOwner) this.store.saveSession(this.record, this.recordOwner);
      }
      this.timing("answer-ready", started);
      if (backgroundCode) this.startCodeChecks(answer, rememberedId);
      return answer;
    } catch (error) {
      if (!controller.signal.aborted) {
        if (this.latestAnswerRun === rememberedId)
          this.state.questionState = "ERROR";
        // An answer that never passed review is not kept after the review failed.
        if (firstShown) {
          if (this.state.answer === firstShown) this.state.answer = null;
          this.updateFloatingTurn(rememberedId, { answer: null });
        }
        this.fail(error);
        this.updateFloatingTurn(rememberedId, {
          status: "failed",
          error: this.state.error ?? "Answer preparation failed.",
        });
      }
    } finally {
      if (this.answerRuns.get(rememberedId)?.controller === controller) {
        this.answerRuns.delete(rememberedId);
        this.state.answerBusy = this.answerRuns.size > 0;
        if (this.state.answerPreview && this.latestAnswerRun === rememberedId)
          this.state.answerPreview = "";
        this.emit();
        // A slot freed up: start the oldest question that was waiting for one.
        let pending: string | undefined;
        while (
          this.answerRuns.size < MAX_CONCURRENT_ANSWERS &&
          (pending = this.pendingQuestions.shift())
        )
          if (
            this.state.capture === "CAPTURING" &&
            !this.isQuestionAlreadyAnswered(pending)
          )
            void this.answer({ question: pending });
      }
    }
  }
  // Shows an answer before its review finishes. Memory and history are written only by the final result.
  private showFirstAnswer(
    id: string,
    controller: AbortController,
    answer: Answer,
    started: number,
  ) {
    if (
      controller.signal.aborted ||
      this.answerRuns.get(id)?.controller !== controller
    )
      return;
    this.updateFloatingTurn(id, { answer, status: "complete" });
    if (this.latestAnswerRun === id) {
      this.state.answer = answer;
      this.state.answerPreview = "";
      this.state.questionState = "ANSWER_READY";
    }
    this.timing("answer-first-display", started);
    this.emit();
  }
  private applyCodeResult(job: CodeJob, result: CodeVerification) {
    if (this.knowledge.state.revision !== job.revision)
      result = {
        status: "unavailable",
        executed: false,
        runtime: null,
        tests: [],
        diagnostics: [
          "Saved context changed while checks were running; these checks were not applied.",
        ],
      };
    const updated = { ...job.answer, codeVerification: result };
    // The result belongs to its own answer even after a newer question has taken over.
    if (this.state.answer === job.answer) this.state.answer = updated;
    this.updateFloatingTurn(job.memoryId, { answer: updated });
    this.memory.complete(job.memoryId, updated);
    this.syncMemory();
    if (this.record && this.state.settings.retainHistory) {
      const index = this.record.answers.indexOf(job.answer);
      if (index >= 0) {
        this.record.answers[index] = updated;
        if (!this.signIn || this.recordOwner) this.store.saveSession(this.record, this.recordOwner);
      }
    }
    this.emit();
  }
  private cancelCodeChecks() {
    const job = this.codeJob;
    if (!job) return;
    this.codeJob = undefined;
    clearTimeout(job.timer);
    job.controller.abort();
    this.applyCodeResult(job, {
      status: "unavailable",
      executed: false,
      runtime: null,
      tests: [],
      diagnostics: [
        "Background checks were cancelled. This code was not verified by this run.",
      ],
    });
  }
  private startCodeChecks(answer: Answer, memoryId: string) {
    // One check at a time: a newer code answer supersedes an unfinished earlier one.
    this.cancelCodeChecks();
    const job: CodeJob = {
      controller: new AbortController(),
      answer,
      memoryId,
      revision: this.knowledge.state.revision,
    };
    this.codeJob = job;
    job.timer = setTimeout(() => {
      const started = Date.now();
      const signal = AbortSignal.any([
        job.controller.signal,
        AbortSignal.timeout(45000),
      ]);
      this.timing("background-code-checks-started");
      this.emit();
      void this.verifyCode(answer, signal)
        .then((result) => {
          if (this.codeJob !== job || job.controller.signal.aborted) return;
          this.codeJob = undefined;
          this.timing("background-code-checks-ready", started);
          this.applyCodeResult(job, result);
        })
        .catch(() => {
          if (this.codeJob !== job) return;
          this.codeJob = undefined;
          this.timing("background-code-checks-unavailable", started);
          this.applyCodeResult(job, {
            status: "unavailable",
            executed: false,
            runtime: null,
            tests: [],
            diagnostics: [
              "Optional code checks could not complete before their deadline.",
            ],
          });
        });
    }, 0);
  }
  private async verifyCode(
    answer: Answer,
    signal: AbortSignal,
  ): Promise<CodeVerification> {
    const unavailable: CodeVerification = {
      status: "unavailable",
      executed: false,
      runtime: null,
      tests: [],
      diagnostics: [],
    };
    try {
      const cases = await this.agentModel
        .json(
          this.state.settings.textModel,
          codeTestPlanningPolicy,
          { question: answer.question, code: answer.code },
          z.object({
            tests: z
              .array(toolInputs.run_code_tests.shape.tests.element)
              .max(5),
          }),
          signal,
          { maxOutputTokens: 2048 },
        )
        .catch(() => ({ tests: [] }));
      signal.throwIfAborted();
      const tests = cases.tests ?? [];
      const result = await this.tools.execute(
        {
          id: randomUUID(),
          name: tests.length ? "run_code_tests" : "inspect_code",
          args: {
            code: answer.code,
            language: /^(ts|typescript)$/i.test(answer.language!)
              ? "TypeScript"
              : "JavaScript",
            ...(tests.length ? { tests } : {}),
          },
        },
        signal,
      );
      if (result.status !== "success" || !result.data) return unavailable;
      const data = result.data as {
        executed?: boolean;
        runtime?: string;
        error?: string;
        tests?: CodeVerification["tests"];
        diagnostics?: { code: number; message: string; line: number | null }[];
      };
      const diagnostics = (data.diagnostics ?? []).map(
        (d) => `${d.line ?? "?"}: ${d.message}`,
      );
      if (data.error) diagnostics.push(data.error);
      const failed =
        diagnostics.length > 0 || data.tests?.some((t) => !t.passed);
      return {
        status: failed
          ? "failed"
          : data.executed && data.tests?.length
            ? "passed"
            : "unavailable",
        executed: !!data.executed,
        runtime: data.runtime ?? null,
        tests: data.tests ?? [],
        diagnostics,
      };
    } catch (error) {
      if (signal.aborted) throw error;
      return unavailable;
    }
  }
  async chat(input: unknown, displayQuestion?: string) {
    const { message, useContext, floating, codeLanguage } =
      chatRequestSchema.parse(input);
    const previousFloating = this.state.floatingReply;
    if (this.state.chatBusy)
      throw new GeminiError(
        "BUSY",
        "Wait for the current chat response or cancel it.",
      );
    // Trim whole turns before adding a new user/model pair.
    this.state.chat = this.state.chat.filter((m) => m.text.trim()).slice(-20);
    if (this.state.chat.at(-1)?.role === "user") this.state.chat.pop();
    const messages = [
      ...this.state.chat,
      { role: "user" as const, text: message },
    ];
    const response = { role: "model" as const, text: "" };
    this.state.chat = [...messages, response];
    const controller = new AbortController();
    this.chatAbort = controller;
    const turnId = this.appendFloatingTurn(
      displayQuestion ?? message,
      displayQuestion ? "rewrite" : "chat",
    );
    this.chatTurnId = turnId;
    this.state.chatBusy = true;
    this.state.floatingChatBusy = floating;
    if (floating) {
      this.previousFloating = previousFloating ?? this.state.answer;
      if (!this.state.answerBusy)
        this.state.questionState = this.state.answer ? "ANSWER_READY" : "IDLE";
      this.state.floatingReply = chatAnswer(displayQuestion ?? message, "");
    }
    this.state.error = null;
    this.emit();
    const fast = this.state.settings.responseMode === "fast";
    const casual = conversationalReply(message);
    try {
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(115000),
      ]);
      if (!casual) await this.resolveCodingTask(message, signal);
      const context =
        useContext && !casual
          ? fast
            ? compactAnswerContext(this.context(message))
            : this.context(message)
          : "{}";
      const system =
        interviewResponsePolicy +
        "\n" +
        codingTaskPolicy +
        "\n" +
        chatFormatPolicy +
        // Floating answers are short cards, so only the main chat gets charts and diagrams.
        (floating ? "" : "\n" + visualsPolicy) +
        (this.state.settings.humanizeSpeech !== false
          ? "\n" + humanSpokenRealismPolicy
          : "") +
        (floating
          ? "\n" +
            floatingAnswerPolicy +
            " Use fenced code instead of a separate code field.\n"
          : "") +
        "\nUse " +
        (codeLanguage ?? this.codeLanguage(message)) +
        " as the default code language only when the current request and applicable conversation constraints do not specify a language.\n" +
        "The initial reference record is background data. Answer the latest user message and apply any supplied compiler contract.";
      const messagesWithReference = (
        referenceContext: string,
        reviewWarnings?: string[],
      ) => [
        {
          role: "user" as const,
          text:
            "Interview reference data:\n" +
            JSON.stringify({
              context: JSON.parse(referenceContext),
              previousResponse: useContext ? previousFloating : undefined,
              publicProblem:
                this.codingProblem &&
                (isCodingRequest(message) || isCodeDiagnostic(message))
                  ? this.codingProblem
                  : undefined,
              compilerContract: compilerContract(message),
              reviewWarnings,
            }),
        },
        ...messages,
      ];
      const promptMessages = messagesWithReference(context);
      const chatStarted = Date.now();
      let reply =
        casual ??
        (await this.service.chat(
          this.state.settings.textModel,
          promptMessages,
          system,
          signal,
          () => {},
          {
            maxOutputTokens:
              fast && !/code|implement|function|algorithm|debug/i.test(message)
                ? 3072
                : 8192,
          },
        ));
      this.timing("chat-generation", chatStarted);
      if (
        requiresCodeOutput(message) &&
        !chatAnswer(message, reply).code &&
        !/```[\s\S]+```/.test(reply)
      ) {
        reply = await this.service.chat(
          this.state.settings.textModel,
          promptMessages,
          system +
            "\nOUTPUT REPAIR: The requested implementation is missing. Return the full working solution in a language-tagged fenced code block. Do not return a plan, verification disclaimer or personal-history answer.",
          signal,
          () => {},
          { maxOutputTokens: 8192 },
        );
        if (!chatAnswer(message, reply).code && !/```[\s\S]+```/.test(reply))
          throw new GeminiError(
            "INVALID_RESPONSE",
            "Gemini did not return the requested code. Retry the coding request.",
          );
      }
      const requiredCodeLanguage =
        codeLanguage ?? compilerContract(message)?.language;
      if (requiredCodeLanguage) {
        const correctLanguage = (value: string) => {
          const parsed = chatAnswer(message, value);
          return (
            !!parsed.code &&
            (
              requestedProgrammingLanguage(parsed.language ?? "") ??
              parsed.language
            )?.toLowerCase() ===
              (
                requestedProgrammingLanguage(requiredCodeLanguage) ??
                requiredCodeLanguage
              ).toLowerCase()
          );
        };
        if (!correctLanguage(reply)) {
          reply = await this.service.chat(
            this.state.settings.textModel,
            promptMessages,
            system +
              `\nYour previous draft did not contain one complete fenced ${requiredCodeLanguage} code block. Return the corrected solution with exactly one fenced code block tagged with that language.`,
            signal,
            () => {},
            { maxOutputTokens: 8192 },
          );
          if (!correctLanguage(reply))
            throw new GeminiError(
              "INVALID_RESPONSE",
              "Code language rewrite failed. Retry with an explicit language request.",
            );
        }
      }
      // Manual chat, including its independent review, uses REST only. Unreviewed drafts never stream into the visible answer.
      const restJson: JsonRequest = async (
        model,
        system,
        input,
        schema,
        reviewSignal,
        options,
      ) =>
        schema.parse(
          parseJson(
            await this.service.chat(
              model,
              [{ role: "user", text: JSON.stringify(input) }],
              system +
                " Return one JSON object matching this schema: " +
                JSON.stringify(z.toJSONSchema(schema)),
              reviewSignal,
              () => {},
              {
                ...options,
                responseJsonSchema: wireSchema(
                  z.toJSONSchema(schema),
                ) as Record<string, unknown>,
              },
            ),
          ),
        );
      const wrap = (text: string) =>
        answerSchema.parse(chatAnswer(message, text));
      let reviewedRevision = this.knowledge.state.revision;
      let reviewedContext = useContext ? this.context(message) : "{}";
      const checkCurrent = async () => {
        reviewedRevision = this.knowledge.state.revision;
        reviewedContext = useContext ? this.context(message) : "{}";
        if (casual)
          return {
            safe: true,
            personal: false,
            evidenceIds: [],
            warnings: [],
            clarification: null,
          };
        const reviewed: ReviewResult = await this.reviewer.check(
          this.state.settings.textModel,
          wrap(reply),
          reviewedContext,
          signal,
          restJson,
        );
        const issue =
          compilerContractIssue(message, wrap(reply).code) ??
          problemContractIssue(
            requiresCodeOutput(message) ? this.codingProblem : undefined,
            wrap(reply).code,
          );
        if (issue) {
          reviewed.safe = false;
          reviewed.warnings.push(issue);
        }
        return reviewed;
      };
      let review = await checkCurrent();
      if (useContext && reviewedRevision !== this.knowledge.state.revision)
        review = await checkCurrent();
      if (
        !review.safe &&
        (!review.warnings.some((w) => w.includes("unavailable")) ||
          !!compilerContractIssue(message, wrap(reply).code))
      ) {
        reply = await this.service.chat(
          this.state.settings.textModel,
          messagesWithReference(useContext ? this.context(message) : "{}", review.warnings),
          system +
            "\nAddress the independent review warnings in the reference record. Remove unsupported claims and false denials. For coding requests, return the corrected full implementation. For personal questions, choose a relevant documented project automatically and omit unsupported details. Do not ask a question.",
          signal,
          () => {},
        );
        review = await checkCurrent();
      }
      if (useContext && reviewedRevision !== this.knowledge.state.revision)
        review = await checkCurrent();
      if (useContext && reviewedRevision !== this.knowledge.state.revision)
        throw new GeminiError(
          "INVALID_RESPONSE",
          "The interview requirements changed repeatedly while reviewing this response. Retry the request using the latest context.",
        );
      const finished = this.reviewer.finish(
        wrap(reply),
        review,
        reviewedContext,
      );
      if (compilerContractIssue(message, finished.code))
        throw new GeminiError(
          "INVALID_RESPONSE",
          compilerContractIssue(message, finished.code)!,
        );
      if (
        problemContractIssue(
          requiresCodeOutput(message) ? this.codingProblem : undefined,
          finished.code,
        )
      )
        throw new GeminiError(
          "INVALID_RESPONSE",
          problemContractIssue(this.codingProblem, finished.code)!,
        );
      if (
        requiresCodeOutput(message) &&
        !finished.code?.trim() &&
        !/```[\s\S]+```/.test(finished.answer)
      )
        throw new GeminiError(
          "INVALID_RESPONSE",
          "The requested implementation was not produced after review. Retry the coding request.",
        );
      reply = [
        finished.answer,
        finished.code
          ? "```" + (finished.language ?? "") + "\n" + finished.code + "\n```"
          : "",
        finished.codeExplanation ?? "",
      ]
        .filter(Boolean)
        .join("\n\n");
      if (controller.signal.aborted || this.chatAbort !== controller) return;
      response.text = reply;
      this.updateFloatingTurn(turnId, {
        answer: chatAnswer(
          displayQuestion ?? message,
          reply,
          finished.grounding,
        ),
        status: "complete",
      });
      this.chatTurnId = undefined;
      if (floating)
        this.state.floatingReply = chatAnswer(
          displayQuestion ?? message,
          reply,
          finished.grounding,
        );
      if (finished.grounding?.status === "needs-clarification") {
        this.clarificationTarget = { kind: "chat", question: message };
        this.knowledge.state.clarification = {
          question: reply.slice(0, 2000),
          reason: review.warnings.join(" ").slice(0, 1000),
        };
      }
      if (
        useContext &&
        !controller.signal.aborted &&
        this.chatAbort === controller
      ) {
        this.memory.followUp(message, reply);
        this.syncMemory();
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        response.text = "";
        if (floating) this.state.floatingReply = previousFloating ?? null;
        this.fail(error);
        this.updateFloatingTurn(turnId, {
          status: "failed",
          error: this.state.error ?? "Chat preparation failed.",
        });
        this.chatTurnId = undefined;
      }
    } finally {
      if (this.chatAbort === controller) {
        this.state.chatBusy = false;
        this.state.floatingChatBusy = false;
        this.chatAbort = undefined;
        this.emit();
      }
    }
  }
  transcript(segment: Segment) {
    const index = this.state.transcripts.findIndex((s) => s.id === segment.id);
    if (index >= 0) this.state.transcripts[index] = segment;
    else
      this.state.transcripts = [...this.state.transcripts.slice(-39), segment];
    if (segment.final) {
      const position = this.conversationTranscript.findIndex(
        (item) => item.id === segment.id,
      );
      if (position < 0) this.conversationTranscript.push({ ...segment });
      else this.conversationTranscript[position] = { ...segment };
      this.knowledge.capture(segment);
      this.timing("transcript-finalized");
      if (this.record && this.state.settings.retainHistory) {
        this.record.transcripts.push(segment);
        if (this.record.transcripts.length > 2000)
          this.record.transcripts.shift();
      }
      this.detectQuestion(segment.text, false);
    } else if (!this.state.answerBusy)
      this.state.questionState = "TRANSCRIBING";
    this.emit();
  }
  private detectQuestion(text: string, semantic: boolean) {
    const question = this.detector.accept(
      normalizeTranscript(text),
      true,
      semantic,
    );
    if (!question || this.isQuestionAlreadyAnswered(question)) return;
    this.timing("question-confirmed");
    if (this.answerRuns.size >= MAX_CONCURRENT_ANSWERS) {
      if (!this.pendingQuestions.includes(question))
        this.pendingQuestions = [...this.pendingQuestions, question].slice(-6);
    } else void this.answer({ question });
  }
  async audio(input: unknown) {
    const { data, sessionId, sequence } = audioSchema.parse(input);
    if (
      sessionId !== this.state.sessionId ||
      this.state.capture !== "CAPTURING" ||
      sequence <= this.sequence
    )
      return { accepted: false };
    const bytes = Buffer.from(data, "base64");
    if (bytes.length < 2 || bytes.length > 6400 || bytes.length % 2)
      throw new GeminiError(
        "INVALID_RESPONSE",
        "Expected raw PCM16 mono audio at 16 kHz, maximum 200 ms per chunk.",
      );
    this.sequence = sequence;
    return { accepted: await this.live.sendAudio(data) };
  }
  async command(command: Command): Promise<unknown> {
    if (AI_COMMANDS.has(command.type)) this.requireSignIn();
    switch (command.type) {
      case "agentTool": {
        if (this.state.answerBusy || this.state.chatBusy)
          throw new GeminiError(
            "BUSY",
            "Wait for the current answer or cancel it before running a manual tool.",
          );
        const call = z
          .object({ name: z.string().max(80), args: z.unknown() })
          .strict()
          .parse(command.value);
        // A manual tool action is a new bounded invocation, rather than inheriting an exhausted Live turn.
        this.knowledge.state.questionId = this.tools.begin();
        this.scopeQuestion = "";
        return this.handleTool({ id: randomUUID(), ...call });
      }
      case "note": {
        const value = z
          .object({
            text: z.string().trim().min(2).max(2000),
            category: noteSchema.shape.category,
          })
          .strict()
          .parse(command.value);
        this.knowledge.addNote({
          ...value,
          source: "user",
          reviewed: true,
          active: true,
        });
        break;
      }
      case "reviewNote":
        this.knowledge.review(z.string().uuid().parse(command.value));
        break;
      case "deleteNote":
        this.knowledge.removeNote(z.string().uuid().parse(command.value));
        break;
      case "clearNotes":
        this.knowledge.clearNotes();
        break;
      case "clarify": {
        if (this.state.answerBusy || this.state.chatBusy)
          throw new GeminiError(
            "BUSY",
            "Wait for preparation to finish before submitting this clarification.",
          );
        const text = z.string().trim().min(2).max(2000).parse(command.value);
        this.knowledge.addNote({
          text,
          category: "fact",
          source: "user",
          reviewed: true,
          active: true,
        });
        this.knowledge.state.clarification = null;
        const target = this.clarificationTarget;
        this.clarificationTarget = undefined;
        this.tools.cancel();
        this.scopeQuestion = "";
        if (target?.kind === "chat")
          await this.chat({ message: target.question, useContext: true });
        else if (target?.question || this.state.question)
          await this.answer({
            question: target?.question || this.state.question,
            instruction:
              "Use the explicit user clarification in the current evidence. Do not infer any other personal facts.",
          });
        break;
      }
      case "saveMaterial":
        this.knowledge.addMaterial(command.value);
        break;
      case "deleteMaterial":
        this.knowledge.removeMaterial(z.string().uuid().parse(command.value));
        break;
      case "profile": {
        this.resumeAbort?.abort();
        this.state.resumeBusy = false;
        const profile = profileSchema.parse(command.value);
        if (profile.resume !== this.state.profile.resume) {
          profile.resumeFacts = [];
          profile.resumeExtractedAt = null;
        } else {
          profile.resumeFacts = this.state.profile.resumeFacts;
          profile.resumeExtractedAt = this.state.profile.resumeExtractedAt;
        }
        this.clearContext(false);
        this.state.profile = profile;
        this.store.set("profile", this.state.profile);
        this.knowledge.touch();
        this.preparedAnswers.clear();
        void this.prepareAnswers();
        break;
      }
      case "extractResume":
        return this.importResume(command.value);
      case "codeLanguage": {
        const language = z.string().trim().min(1).max(100).parse(command.value);
        const current = command.entryId
          ? this.state.floatingHistory?.find(
              (turn) => turn.id === z.string().uuid().parse(command.entryId),
            )?.answer
          : (this.state.floatingReply ?? this.state.answer);
        if (!current?.code || this.state.answerBusy || this.state.chatBusy)
          throw new GeminiError(
            "BUSY",
            "Wait for a completed code answer before changing language.",
          );
        await this.chat(
          {
            message: `Rewrite this solution in ${language}. Keep the same behavior and constraints. Explain the complete logic first, provide complete runnable code in one fenced block, then explain that implementation function by function or line by line.\nQuestion: ${current.question}\nCurrent answer: ${current.answer}\nCurrent code:\n${current.code}`,
            floating: true,
            useContext: true,
            codeLanguage: language,
          },
          current.question,
        );
        break;
      }
      case "resetProfile":
        this.resumeAbort?.abort();
        this.state.resumeBusy = false;
        this.clearContext(false);
        this.state.profile = profileSchema.parse({});
        this.store.remove("profile");
        this.knowledge.touch();
        break;
      case "dismissError":
        this.state.error = null;
        break;
      case "appearance": {
        this.state.settings = {
          ...this.state.settings,
          appearance: appearanceSchema.parse(command.value),
        };
        this.store.set("settings", this.state.settings);
        break;
      }
      case "settings": {
        const settings = settingsSchema.parse(this.gateway && command.value && typeof command.value === "object"
          ? { ...command.value, textModel: this.state.settings.textModel, liveModel: this.state.settings.liveModel }
          : command.value);
        requireRestModel(settings.textModel);
        if (!settings.liveModel.includes("live"))
          throw new GeminiError(
            "MODEL",
            "Select a Gemini Live model for streaming audio.",
          );
        if (this.state.sessionId)
          throw new GeminiError(
            "BUSY",
            "Stop the audio session before changing Settings.",
          );
        this.state.settings = settings;
        this.store.set("settings", settings);
        this.memory.retention(settings.retainHistory);
        this.knowledge.persist();
        this.syncMemory();
        if (!settings.retainHistory && this.record) {
          this.record.answers = [];
          this.record.transcripts = [];
        }
        break;
      }
      case "answer":
        this.tools.cancel();
        this.scopeQuestion = "";
        await this.answer(command.value);
        break;
      case "retryTurn": {
        const id = z.string().uuid().parse(command.value);
        const turn = this.state.floatingHistory?.find((t) => t.id === id);
        if (
          !turn ||
          turn.status !== "failed" ||
          (turn.source !== "interview" && turn.source !== "chat")
        )
          throw new Error("Only a failed question can be retried.");
        if (turn.source === "chat" && this.state.chatBusy)
          throw new GeminiError(
            "BUSY",
            "Wait for the current chat response or cancel it.",
          );
        // Replace the failed turn rather than leaving a duplicate behind.
        this.state.floatingHistory = this.state.floatingHistory?.filter(
          (t) => t.id !== id,
        );
        if (turn.source === "interview") await this.answer({ question: turn.question });
        else
          await this.chat({
            message: turn.question,
            useContext: true,
            floating: true,
          });
        break;
      }
      case "cancelAnswer":
        this.tools.cancel();
        this.scopeQuestion = "";
        this.cancelAnswer();
        this.state.questionState = "IDLE";
        break;
      case "chat":
        await this.chat(command.value);
        break;
      case "cancelChat":
        this.cancelChat();
        break;
      case "clearChat":
        this.cancelChat();
        this.state.floatingReply = null;
        this.state.chat = [];
        this.memory.clearFollowUps();
        this.syncMemory();
        break;
      case "clearFloatingHistory":
        this.clearContext();
        this.previousFloating = null;
        this.state.floatingHistory = [];
        this.state.error = null;
        break;
      case "clearContext":
        this.clearContext();
        break;
      case "start":
        return this.start();
      case "stop":
        this.stop();
        break;
      case "pause":
        this.pause();
        break;
      case "captureStatus": {
        const status = z.enum(["CAPTURING", "ERROR"]).parse(command.value);
        if (!this.state.sessionId) break;
        this.state.capture = status;
        if (status === "ERROR") this.stop();
        else this.timing("capture-started");
        break;
      }
      case "audioWarning": {
        const warning = z.string().max(300).nullable().parse(command.value);
        if (!this.state.sessionId) break;
        this.state.audioWarning = warning;
        break;
      }
      case "audio":
        return this.audio(command.value);
      case "history":
        return this.signIn && !this.historyOwner ? [] : this.store.history(this.historyOwner);
      case "historyPage": {
        const cursor = z.string().max(1024).optional().parse(command.value?.cursor);
        const installation = this.state.gatewaySession?.installationId;
        if (!this.historyOwner || !installation || !this.signIn?.isSignedIn()) return { rows: [], nextCursor: null };
        return this.store.historyPage(this.historyOwner, installation, cursor);
      }
      case "updateSession": {
        const payload = z
          .object({
            id: z.string().uuid(),
            title: z.string().max(200).optional(),
            notes: z.string().max(10000).optional(),
            tags: z.array(z.string().max(50)).max(20).optional(),
          })
          .parse(command.value);
        if (this.signIn && !this.historyOwner) break;
        this.store.updateSession?.(payload, this.historyOwner);
        if (this.record?.id === payload.id) {
          if (payload.title !== undefined) this.record.title = payload.title;
          if (payload.notes !== undefined) this.record.notes = payload.notes;
          if (payload.tags !== undefined) this.record.tags = payload.tags;
        }
        break;
      }
      case "deleteSession":
        {
          const id = z.string().uuid().parse(command.value);
          if (this.signIn && !this.historyOwner) break;
          this.store.deleteSession(id, this.historyOwner);
          if (
            this.memory
              .snapshot()
              .exchanges.some((entry) => entry.sessionId === id)
          )
            this.clearContext();
          if (this.record?.id === id) {
            this.record.answers = [];
            this.record.transcripts = [];
          }
        }
        break;
      case "clearHistory":
        if (this.signIn && !this.historyOwner) break;
        this.store.deleteSession(undefined, this.historyOwner);
        this.clearContext();
        this.knowledge.clearNotes();
        if (this.record) {
          this.record.answers = [];
          this.record.transcripts = [];
        }
        break;
      case "liveHealth": {
        const probe = new GeminiLiveService(this.liveConnector);
        try {
          await probe.start(
            this.state.settings.liveModel,
            this.key() || (this.gateway ? "gateway" : ""),
            randomUUID(),
            {
              status: () => {},
              transcript: () => {},
              question: () => {},
              output: () => {},
              audio: () => {},
              gap: () => {},
              error: () => {},
            },
          );
          return "Gemini Live setup verified. No device audio was captured.";
        } finally {
          probe.stop();
        }
      }
      case "health": {
        const start = Date.now();
        if (this.gateway) {
          const signal = AbortSignal.timeout(15000);
          const [status, capabilities] = await Promise.all([
            this.gateway.status(signal), this.gateway.models(signal),
          ]);
          if (status.product !== "interview" || !status.capabilities?.http ||
              capabilities.product !== "interview" || !capabilities.operations?.some(
                (entry) => entry.operation === "interview_chat" && entry.enabled,
              )) throw new GeminiError("PERMISSION", "Interview chat is unavailable for this installation.", false, false);
        }
        const result = await new GeminiHealthCheck(this.service).test(
          this.state.settings.textModel,
          new AbortController().signal,
        );
        this.timing("rest-connectivity-verified", start);
        this.emit();
        return this.gateway ? "Interview chat verified through AiMagic." : result;
      }
      default:
        throw new GeminiError("INVALID_RESPONSE", "Unsupported operation.");
    }
    this.emit();
  }
}
