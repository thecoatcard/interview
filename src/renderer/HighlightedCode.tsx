import hljs from "highlight.js/lib/common";
import { useMemo } from "react";
export default function HighlightedCode({
  code,
  language,
}: {
  code: string;
  language?: string | null;
}) {
  const highlighted = useMemo(
    () =>
      language && hljs.getLanguage(language.toLowerCase())
        ? hljs.highlight(code, { language: language.toLowerCase() }).value
        : hljs.highlightAuto(code).value,
    [code, language],
  );
  return (
    <pre className="code">
      <code dangerouslySetInnerHTML={{ __html: highlighted }} />
    </pre>
  );
}
