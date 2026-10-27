import type { AppState } from "../shared/contracts";
import type { ToolName } from "../shared/agent";

export const toolCatalog: {
  name: ToolName;
  title: string;
  description: string;
  tab: string;
  mode: "local" | "model" | "research" | "execution";
}[] = [
  {
    name: "get_interview_context",
    title: "Interview context",
    description:
      "Read the role, response preferences and active notes used by the model.",
    tab: "Context & notes",
    mode: "local",
  },
  {
    name: "find_resume_evidence",
    title: "Resume evidence",
    description: "Find exact candidate facts and their source references.",
    tab: "Context & notes",
    mode: "local",
  },
  {
    name: "get_previous_answer",
    title: "Previous answer",
    description: "Retrieve the last answer and code for a follow-up.",
    tab: "Context & notes",
    mode: "local",
  },
  {
    name: "get_recent_transcript",
    title: "Recent transcript",
    description:
      "Read the last minute of captured conversation with timestamps.",
    tab: "Context & notes",
    mode: "local",
  },
  {
    name: "prepare_answer",
    title: "Prepare an answer",
    description:
      "Generate and publish an answer using current context and review checks.",
    tab: "Answer lab",
    mode: "model",
  },
  {
    name: "evaluate_options",
    title: "Compare approaches",
    description:
      "Compare technical options against your requirements, including costs and assumptions.",
    tab: "Answer lab",
    mode: "model",
  },
  {
    name: "estimate_capacity",
    title: "Capacity calculator",
    description:
      "Calculate concurrency or storage with explicit inputs and units.",
    tab: "Capacity",
    mode: "local",
  },
  {
    name: "search_official_docs",
    title: "Official documentation",
    description: "Retrieve public technical documentation with source links.",
    tab: "Research",
    mode: "research",
  },
  {
    name: "inspect_code",
    title: "Code inspection",
    description:
      "Parse and type-check standalone JavaScript or TypeScript without executing it.",
    tab: "Code",
    mode: "local",
  },
  {
    name: "run_code_tests",
    title: "Isolated code tests",
    description:
      "Execute synchronous JS/TS tests in QuickJS and return actual pass/fail results.",
    tab: "Code",
    mode: "execution",
  },
  {
    name: "retrieve_prepared_material",
    title: "Prepared material",
    description:
      "Search relevant excerpts from documents you explicitly saved.",
    tab: "Materials",
    mode: "local",
  },
  {
    name: "propose_note",
    title: "Tentative notes",
    description:
      "Propose a note for review before it becomes confirmed context.",
    tab: "Context & notes",
    mode: "local",
  },
  {
    name: "propose_correction",
    title: "Correct a note",
    description:
      "Propose a replacement while preserving the current note until review.",
    tab: "Context & notes",
    mode: "local",
  },
  {
    name: "request_clarification",
    title: "Resolve missing context",
    description:
      "Select documented context automatically and continue without interrupting for questions.",
    tab: "Context & notes",
    mode: "local",
  },
];

export function toolUnavailable(
  name: string,
  state: AppState,
): string | undefined {
  if (!state.settings.agentEnabled)
    return "Enable agent tools in Settings → Answer behavior.";
  if (state.answerBusy || state.chatBusy)
    return "Wait for the current response or cancel it before running a tool.";
  const mode = toolCatalog.find((t) => t.name === name)?.mode;
  if ((mode === "model" || mode === "research") && !state.hasKey)
    return "Add a Gemini API key in Settings → Connection.";
  if (mode === "research" && !state.settings.researchEnabled)
    return "Enable official-document research in Settings → Answer behavior.";
  if (mode === "execution" && !state.settings.codeExecutionEnabled)
    return "Enable code execution in Settings → Answer behavior.";
  return undefined;
}
