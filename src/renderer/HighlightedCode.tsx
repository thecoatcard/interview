import hljs from "highlight.js/lib/common";
import { useMemo } from "react";

export default function HighlightedCode({
  code,
  language,
}: {
  code: string;
  language?: string | null;
}) {
  const highlighted = useMemo(() => {
    const raw = typeof code === "string" ? code : "";
    try {
      const lang = language ? language.toLowerCase().trim() : "";
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(raw, { language: lang, ignoreIllegals: true })
          .value;
      }
      return hljs.highlightAuto(raw).value;
    } catch {
      return raw
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    }
  }, [code, language]);

  return (
    <pre className="code">
      <code dangerouslySetInnerHTML={{ __html: highlighted }} />
    </pre>
  );
}
