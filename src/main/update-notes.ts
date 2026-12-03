const NOTES_LIMIT = 4000;

/** Turns release notes (GitHub HTML or a list of notes) into short plain text for the Updates page. */
export function notesToText(notes: unknown): string {
  const raw = Array.isArray(notes)
    ? notes
        .map((n) =>
          n && typeof n === "object" && "note" in n
            ? String((n as { note: unknown }).note ?? "")
            : "",
        )
        .join("\n\n")
    : typeof notes === "string"
      ? notes
      : "";
  return raw
    .replace(/<\s*(br|\/p|\/li|\/h[1-6])\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, NOTES_LIMIT);
}
