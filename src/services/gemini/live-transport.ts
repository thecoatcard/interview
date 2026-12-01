import type {
  LiveConnectConfig,
  LiveServerMessage,
  FunctionResponse,
} from "@google/genai";
import type { GeminiError } from "./errors";
export interface LiveConnection {
  model?: string;
  sendAudio(data: string): Promise<boolean>;
  sendVideo?(data: string, mime?: "image/jpeg" | "image/png"): void;
  endAudio(): void;
  sendText(
    text: string,
    image?: string | { mime: "image/jpeg" | "image/png"; data: string },
  ): void;
  sendToolResponse?(responses: FunctionResponse[]): void;
  reauth?(accessToken: string): void;
  close(): void;
}
export {
  createGatewayLiveConnector,
  type GatewayLiveConnectorOptions,
} from "../gateway/gateway-live-transport";
export type LiveCallbacks = {
  model?: (model: string) => void;
  message: (message: LiveServerMessage) => void;
  closed: (error: GeminiError) => void;
};
export type LiveConnector = (
  model: string,
  key: string,
  config: LiveConnectConfig,
  callbacks: LiveCallbacks,
  signal: AbortSignal,
) => Promise<LiveConnection>;
