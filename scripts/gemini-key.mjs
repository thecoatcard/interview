// First configured Gemini key. GEMINI_API_KEYS may hold several; these opt-in checks use one.
export const geminiKey = () =>
  ((process.env.GEMINI_API_KEYS ?? process.env.GEMINI_API_KEY) || "")
    .split(/[\s,;]+/)
    .map((key) => key.replace(/^["']+|["']+$/g, ""))
    .find(Boolean) ?? "";
