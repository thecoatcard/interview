import { extractLeetCodeId } from "../../shared/request-intent";
export type ProblemReference = {
  id: string;
  title?: string;
  url?: string;
  description?: string;
  signatures?: { language: string; code: string }[];
  verified: boolean;
  entryPoint?: string;
};
const verified3963: ProblemReference = {
  id: "3963",
  title: "Create Grid With Exactly One Path",
  url: "https://leetcode.com/problems/create-grid-with-exactly-one-path/",
  verified: true,
  entryPoint: "createGrid",
  description:
    "Given m rows and n columns (each 1 through 25), return an m-by-n grid as strings using '.' for free cells and '#' for obstacles. There must be exactly one path of free cells from the top-left to the bottom-right, moving only right or down. Any grid meeting these conditions is valid. A valid construction opens the entire first row and the final column, blocking the other cells. Handle a single row or a single column.",
  signatures: [
    {
      language: "java",
      code: "class Solution { public String[] createGrid(int m, int n) { /* return one string per row */ } }",
    },
    {
      language: "javascript",
      code: "function createGrid(m, n) { /* return string[] */ }",
    },
    {
      language: "typescript",
      code: "function createGrid(m: number, n: number): string[] { }",
    },
    {
      language: "python3",
      code: "class Solution:\n    def createGrid(self, m: int, n: int) -> list[str]: ...",
    },
  ],
};
const cache = new Map<string, ProblemReference>();
const query = async (
  text: string,
  variables: unknown,
  signal: AbortSignal,
  request: typeof fetch,
) => {
  const response = await request("https://leetcode.com/graphql/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: text, variables }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
    redirect: "error",
  });
  if (!response.ok || !response.body)
    throw new Error("Problem lookup unavailable");
  const reader = response.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 250000) throw new Error("Problem lookup too large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
};
export async function lookupProblem(
  question: string,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<ProblemReference | undefined> {
  const id = extractLeetCodeId(question);
  if (!id) return;
  if (id === "3963") return structuredClone(verified3963);
  if (cache.has(id)) return structuredClone(cache.get(id)!);
  try {
    const list = await query(
      'query($filters: QuestionListFilterInput){problemsetQuestionList: questionList(categorySlug: "", limit: 10, skip: 0, filters: $filters){questions: data{questionFrontendId title titleSlug}}}',
      { filters: { searchKeywords: id } },
      signal,
      request,
    );
    const found = list.data?.problemsetQuestionList?.questions?.find(
      (p: { questionFrontendId: string }) => p.questionFrontendId === id,
    );
    if (!found?.titleSlug || !/^[a-z0-9-]+$/.test(found.titleSlug))
      return { id, verified: false };
    const data = await query(
      "query($slug: String!){question(titleSlug: $slug){questionFrontendId title content metaData codeSnippets{langSlug code}}}",
      { slug: found.titleSlug },
      signal,
      request,
    );
    const problem = data.data?.question;
    if (
      problem?.questionFrontendId !== id ||
      typeof problem.content !== "string" ||
      !problem.content.trim()
    )
      return { id, verified: false };
    let entryPoint: string | undefined;
    try {
      const meta = JSON.parse(problem.metaData ?? "{}");
      if (typeof meta.name === "string" && /^\w+$/.test(meta.name))
        entryPoint = meta.name;
    } catch {
      /* Metadata is optional. */
    }
    const result: ProblemReference = {
      entryPoint,
      id,
      title: String(problem.title).slice(0, 200),
      url: "https://leetcode.com/problems/" + found.titleSlug + "/",
      description: problem.content
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .slice(0, 16000),
      signatures: (problem.codeSnippets ?? [])
        .slice(0, 20)
        .map((s: { langSlug: string; code: string }) => ({
          language: s.langSlug,
          code: s.code.slice(0, 4000),
        })),
      verified: true,
    };
    if (cache.size >= 32) cache.delete(cache.keys().next().value!);
    cache.set(id, result);
    return structuredClone(result);
  } catch {
    return { id, verified: false };
  }
}
export function compilerContract(text: string) {
  const signature = text.match(/symbol:\s*method\s+(\w+)\(([^)]*)\)/i);
  const driver = text.match(
    /\b([\w]+(?:\[\])*)\s+\w+\s*=\s*new\s+Solution\s*\(\s*\)\s*\.\s*(\w+)\s*\(/,
  );
  if (
    !signature ||
    !driver ||
    signature[1] !== driver[2] ||
    !/\.java\b|__Driver__|\bSolution\b|\bString\[\]/i.test(text)
  )
    return undefined;
  return {
    language: "Java",
    method: signature[1],
    returnType: driver[1],
    parameterTypes: signature[2]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    requiredSignature: `public ${driver[1]} ${signature[1]}(${signature[2]
      .split(",")
      .map((s, i) => s.trim() + " arg" + i)
      .join(", ")})`,
  };
}
export function compilerContractIssue(text: string, code: string | null) {
  const contract = compilerContract(text);
  if (!contract) return undefined;
  const declaration = code?.match(
    new RegExp(
      "\\b(?:public\\s+)?(?:static\\s+)?" +
        contract.returnType.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
        "\\s+" +
        contract.method +
        "\\s*\\(([^)]*)\\)",
    ),
  );
  const types = declaration?.[1]
    .split(",")
    .map((s) => s.trim().replace(/\s+\w+$/, ""))
    .filter(Boolean);
  if (!types || types.join(",") !== contract.parameterTypes.join(","))
    return `The Java driver requires ${contract.requiredSignature}. Preserve the method name, return type and parameter types; correct the previous solution rather than inventing a different task.`;
}
export function problemContractIssue(
  problem: ProblemReference | undefined,
  code: string | null,
) {
  if (
    problem?.verified &&
    problem.entryPoint &&
    (!code || !new RegExp("\\b" + problem.entryPoint + "\\s*\\(").test(code))
  )
    return `Solve LeetCode ${problem.id}: ${problem.title}. The required entry point is ${problem.entryPoint}; do not substitute Two Sum or another problem.`;
}
