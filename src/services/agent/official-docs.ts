import { score } from "./knowledge";
const catalog = [
  {
    match: /postgres|sql isolation|transaction isolation/i,
    title: "PostgreSQL transaction isolation",
    url: "https://www.postgresql.org/docs/current/transaction-iso.html",
  },
  {
    match: /postgres|sql index/i,
    title: "PostgreSQL indexes",
    url: "https://www.postgresql.org/docs/current/indexes.html",
  },
  {
    match: /javascript|promise|async|event loop/i,
    title: "JavaScript execution model",
    url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Execution_model",
  },
  {
    match: /typescript|type system/i,
    title: "TypeScript handbook",
    url: "https://www.typescriptlang.org/docs/handbook/2/everyday-types.html",
  },
  {
    match: /node(?:\.js)?|http server/i,
    title: "Node.js HTTP",
    url: "https://nodejs.org/api/http.html",
  },
  {
    match: /python/i,
    title: "Python tutorial",
    url: "https://docs.python.org/3/tutorial/",
  },
  {
    match: /spring|spring boot/i,
    title: "Spring Boot reference",
    url: "https://docs.spring.io/spring-boot/reference/index.html",
  },
  {
    match: /redis|cache/i,
    title: "Redis documentation",
    url: "https://redis.io/docs/latest/develop/",
  },
  {
    match: /kubernetes|k8s|deployment/i,
    title: "Kubernetes deployments",
    url: "https://kubernetes.io/docs/concepts/workloads/controllers/deployment/",
  },
  {
    match: /docker|container/i,
    title: "Docker concepts",
    url: "https://docs.docker.com/get-started/docker-concepts/the-basics/what-is-a-container/",
  },
  {
    match: /react/i,
    title: "React state",
    url: "https://react.dev/learn/managing-state",
  },
  {
    match: /golang|\bgo\b/i,
    title: "Effective Go",
    url: "https://go.dev/doc/effective_go",
  },
  {
    match: /rabbitmq|message queue|delivery|idempoten/i,
    title: "RabbitMQ reliability",
    url: "https://www.rabbitmq.com/docs/reliability",
  },
  {
    match: /kafka/i,
    title: "Apache Kafka documentation",
    url: "https://kafka.apache.org/documentation/",
  },
];
async function boundedText(response: Response) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 256000) {
        chunks.push(
          value.subarray(0, Math.max(0, 256000 - (bytes - value.byteLength))),
        );
        break;
      }
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
export async function lookupOfficialDocs(
  query: string,
  version: string,
  signal: AbortSignal,
  request: typeof fetch = fetch,
) {
  const matches = catalog.filter((d) => d.match.test(query));
  const selected = matches
    .map((doc) => ({
      doc,
      relevance: score(doc.title + " " + doc.url, query),
    }))
    .sort((a, b) => b.relevance - a.relevance)
    .map((x) => x.doc)
    .slice(0, 2);
  const documents = await Promise.all(
    selected.map(async (document) => {
      try {
        let url = document.url;
        const cleanVersion = version.replace(/^v/i, "").split(".")[0];
        if (
          url.includes("postgresql.org/docs/") &&
          /^(?:1[2-9]|current)$/.test(cleanVersion)
        )
          url = url.replace("/current/", `/${cleanVersion}/`);
        const response = await request(url, {
          redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]),
          headers: { Accept: "text/html" },
        });
        if (!response.ok) {
          await response.body?.cancel();
          return null;
        }
        const html = await boundedText(response);
        const passages = html
          .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
          .replace(/<\/(p|h[1-6]|li|pre|div)>/gi, "\n")
          .replace(/<[^>]+>/g, " ")
          .replace(/&nbsp;|&#160;/g, " ")
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"')
          .replace(/&apos;|&#39;/g, "'")
          .split(/\n+/)
          .map((text) => text.replace(/\s+/g, " ").trim())
          .filter((text) => text.length > 40)
          .map((text) => ({ text, rank: score(text, query) }))
          .filter((p) => p.rank > 0)
          .sort((a, b) => b.rank - a.rank)
          .slice(0, 3)
          .map((p) => p.text.slice(0, 350));
        return passages.length
          ? { title: document.title, url, excerpts: passages }
          : null;
      } catch {
        return null;
      }
    }),
  );
  const sources = documents.filter(
    (d): d is NonNullable<typeof d> => d !== null,
  );
  return {
    query,
    version,
    retrievedAt: Date.now(),
    method: "official-document-lookup",
    sources,
    summary:
      sources
        .map((s) => `${s.title}: ${s.excerpts.join(" ")}`)
        .join("\n")
        .slice(0, 2500) ||
      "No matching official documentation could be retrieved. Try a narrower supported technology or retry search later.",
    verifiedOfficialCitations: sources.length > 0,
    warnings: [
      "Provider search was unavailable or returned no verifiable citations. These are ranked excerpts from a curated official-document catalogue, not comprehensive web search.",
      "Check the cited page's version; non-PostgreSQL fallback pages use their canonical documented version.",
    ],
  };
}
