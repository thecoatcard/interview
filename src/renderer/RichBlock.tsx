import { useEffect, useMemo, useRef, useState } from "react";
import {
  attachChartTooltip,
  parseChartSpec,
  renderChartHtml,
} from "../shared/chat-rich";

export type RichKind = "chart" | "widget" | "mermaid";

const LABEL: Record<RichKind, string> = {
  chart: "Chart",
  widget: "Interactive content",
  mermaid: "Diagram",
};

// Widget variable name -> app token it takes its colour from.
const THEME_VARS: Record<string, string> = {
  "--ink": "--text-primary",
  "--ink-2": "--text-secondary",
  "--panel": "--surface-raised",
  "--line": "--border-strong",
  "--brand": "--accent",
  "--field": "--surface-input",
};

const MERMAID_DARK = {
  primaryColor: "#0b2a4a",
  primaryBorderColor: "#1e4f8a",
  primaryTextColor: "#cfe3ff",
  lineColor: "#9aa4b2",
  textColor: "#e6edf3",
  secondaryColor: "#12263f",
  tertiaryColor: "#0f1b2d",
  edgeLabelBackground: "#0f1b2d",
};

/** The one light theme. Every other theme is dark. */
const isDarkTheme = () =>
  document.documentElement.dataset.theme !== "coatcard-light";

function useThemeName(): string {
  const read = () => document.documentElement.dataset.theme ?? "default";
  const [name, setName] = useState(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setName(read()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);
  return name;
}

function Pending({ kind }: { kind: RichKind }) {
  return <div className="rich-pending">{LABEL[kind]}…</div>;
}

/** The block as plain code, for a chart or diagram that cannot be drawn. */
function AsCode({ code, kind }: { code: string; kind: RichKind }) {
  return (
    <pre className="code" data-kind={kind}>
      <code>{code}</code>
    </pre>
  );
}

function Chart({ code }: { code: string }) {
  const html = useMemo(() => renderChartHtml(parseChartSpec(code)), [code]);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const figure = host.current?.firstElementChild as HTMLElement | null;
    return figure ? attachChartTooltip(figure) : undefined;
  }, [html]);
  if (!html) return <AsCode code={code} kind="chart" />;
  // Built from escaped values only (see shared/chat-rich.ts).
  return (
    <div
      ref={host}
      className="rich-block"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function Mermaid({ code }: { code: string }) {
  const theme = useThemeName();
  const [state, setState] = useState<{ svg: string } | "error" | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      const { default: mermaid } = await import("mermaid");
      const dark = theme !== "coatcard-light";
      // Strict mode: Mermaid cleans the diagram text and the SVG, and links or scripts in it are not run.
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: dark ? "base" : "default",
        themeVariables: dark ? MERMAID_DARK : {},
      });
      const { svg } = await mermaid.render(
        `interviewMermaid${Math.random().toString(36).slice(2)}`,
        code,
      );
      if (live) setState({ svg });
    })().catch(() => {
      if (live) setState("error");
    });
    return () => {
      live = false;
    };
  }, [code, theme]);
  if (state === "error") return <AsCode code={code} kind="mermaid" />;
  if (!state)
    return (
      <div className="rich-block">
        <Pending kind="mermaid" />
      </div>
    );
  return (
    <div className="rich-block">
      <div
        className="rich-mermaid"
        dangerouslySetInnerHTML={{ __html: state.svg }}
      />
    </div>
  );
}

// Model-written HTML runs in a sandboxed frame: its own origin, no network, scripts only.
function Widget({ code }: { code: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(80);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const next = Number(event.data?.height);
      if (event.data?.type === "height" && Number.isFinite(next))
        setHeight(Math.min(900, Math.max(40, Math.ceil(next))));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  const send = () => {
    const style = getComputedStyle(document.documentElement);
    const vars: Record<string, string> = { "--danger": "#ef4444" };
    for (const [name, token] of Object.entries(THEME_VARS)) {
      const value = style.getPropertyValue(token).trim();
      if (value) vars[name] = value;
    }
    frame.current?.contentWindow?.postMessage(
      { type: "init", html: code, vars, dark: isDarkTheme() },
      "*",
    );
  };
  return (
    <div className="rich-block">
      <iframe
        ref={frame}
        src={new URL("widget-frame.html", document.baseURI).href}
        title="Interactive content"
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        onLoad={send}
        className="rich-widget"
        style={{ height }}
      />
    </div>
  );
}

export function RichBlock({
  kind,
  code,
  streaming,
}: {
  kind: RichKind;
  code: string;
  streaming?: boolean;
}) {
  // While an answer streams, the block is incomplete, so only a placeholder shows.
  if (streaming)
    return (
      <div className="rich-block">
        <Pending kind={kind} />
      </div>
    );
  if (kind === "chart") return <Chart code={code} />;
  if (kind === "mermaid") return <Mermaid code={code} />;
  return <Widget code={code} />;
}

export function isRichKind(language: string | undefined): language is RichKind {
  return language === "chart" || language === "widget" || language === "mermaid";
}
