export type ErrorCode =
  | "MISSING_KEY"
  | "AUTH"
  | "PERMISSION"
  | "MODEL"
  | "NETWORK"
  | "RATE_LIMIT"
  | "INVALID_RESPONSE"
  | "TIMEOUT"
  | "CANCELLED"
  | "BUSY";
export class GeminiError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public retryable = false,
  ) {
    super(message);
  }
}
export class GeminiErrorHandler {
  static http(status: number): GeminiError {
    if (status === 401)
      return new GeminiError(
        "AUTH",
        "Invalid Gemini API key. Update credentials in Settings.",
      );
    if (status === 400)
      return new GeminiError(
        "AUTH",
        "Gemini rejected the key or request configuration. Check your API key and model settings.",
      );
    if (status === 403)
      return new GeminiError(
        "PERMISSION",
        "Gemini access denied. Check API key restrictions, billing, region and model access.",
      );
    if (status === 404)
      return new GeminiError(
        "MODEL",
        "Selected model is unavailable on this endpoint. Choose an accessible REST model in Settings; no substitute was used.",
      );
    if (status === 429)
      return new GeminiError(
        "RATE_LIMIT",
        "Gemini rate limit reached. Wait before retrying or check your quota.",
        true,
      );
    return new GeminiError(
      "NETWORK",
      `Gemini request failed (HTTP ${status}). Try again shortly.`,
      status >= 500,
    );
  }
  static message(error: unknown): string {
    if (error instanceof GeminiError) return error.message;
    if (error instanceof DOMException && error.name === "AbortError")
      return "Request cancelled.";
    return "Operation failed. Check your connection, permissions and configuration, then retry.";
  }
}
