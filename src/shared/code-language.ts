export function requestedProgrammingLanguage(text: string): string | undefined {
  const canonical: Record<string, string> = {
    javascript: "JavaScript",
    typescript: "TypeScript",
    python: "Python",
    java: "Java",
    golang: "Go",
    go: "Go",
    rust: "Rust",
    sql: "SQL",
    "c++": "C++",
    "c#": "C#",
    js: "JavaScript",
    ts: "TypeScript",
    py: "Python",
    cpp: "C++",
    csharp: "C#",
    kotlin: "Kotlin",
    swift: "Swift",
  };
  if (canonical[text.trim().toLowerCase()])
    return canonical[text.trim().toLowerCase()];
  const explicit = [
    ...text.matchAll(
      /\b(?:in|using|to|standalone)\s+(JavaScript|TypeScript|Python|Java|Golang|Go|Rust|SQL|Kotlin|Swift|C\+\+|C#)(?!\w)/gi,
    ),
  ].at(-1)?.[1];
  if (explicit) return canonical[explicit.toLowerCase()];
  const mentioned = [
    ...new Set(
      [
        ...text.matchAll(
          /(?<!\w)(JavaScript|TypeScript|Python|Java|Golang|Rust|SQL|Kotlin|Swift|C\+\+|C#)(?!\w)/gi,
        ),
      ].map((match) => canonical[match[1].toLowerCase()]),
    ),
  ];
  return mentioned.length === 1 ? mentioned[0] : undefined;
}
export function detectedCodeLanguage(code: string): string | undefined {
  if (
    /\bimport\s+java\.|\bpublic\s+(?:static\s+)?String\[\]\s+\w+\s*\(|\bnew\s+HashMap\s*</.test(
      code,
    )
  )
    return "Java";
}

export const supportedCodeLanguages = [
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
