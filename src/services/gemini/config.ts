import { modelId } from "../../shared/contracts";
export class GeminiConfig {
  readonly textModel: string;
  readonly liveModel: string;
  constructor(env: Record<string, string | undefined> = process.env) {
    this.textModel = modelId.parse(
      env.GEMINI_TEXT_MODEL || "gemini-3.5-flash-lite",
    );
    this.liveModel = modelId.parse(env.GEMINI_LIVE_MODEL || "gemini-3.8-live");
  }
}
export function requireRestModel(model: string) {
  modelId.parse(model);
  if (/live/i.test(model))
    throw new Error(
      "Gemini Live requires WebSockets. Select a text model for chat and automatic answers.",
    );
}
