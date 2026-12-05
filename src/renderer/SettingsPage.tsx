import { useEffect, useState } from "react";
import {
  appearanceSchema,
  codeLanguages,
  type appearanceThemes,
  type AppState,
  type Command,
  type Settings,
  type UpdateStatus,
} from "../shared/contracts";
import { SwitchRow, Icon } from "./ui";
import { useSavedDraft } from "./hooks";
// Settings are grouped so people can tell where a setting lives: who you are, how interviews run, the app itself.
const groups = [
  { label: "Account", items: ["Connection"] },
  { label: "Interview", items: ["Answer behavior", "Capture & privacy", "Shortcuts"] },
  { label: "App", items: ["Appearance", "Updates", "Advanced"] },
] as const;
type Category = (typeof groups)[number]["items"][number];
const categories: Category[] = groups.flatMap((g) => [...g.items]);
// Preview colours match the palette blocks in styles/tokens.css (ported from CoatcardAi).
const APPEARANCE_THEMES: {
  id: (typeof appearanceThemes)[number];
  name: string;
  bg: string;
  card: string;
  accent: string;
  text: string;
}[] = [
  { id: "default", name: "Default", bg: "#050913", card: "#142034", accent: "#3b82f6", text: "#f8fafc" },
  { id: "coatcard-dark", name: "Coatcard Dark", bg: "#0a0e1b", card: "#101629", accent: "#8e9bff", text: "#e9edf9" },
  { id: "coatcard-light", name: "Coatcard Light", bg: "#f4f6fb", card: "#ffffff", accent: "#4f58e0", text: "#161a2c" },
  { id: "dark-modern-like", name: "Dark Modern-like", bg: "#1b1b1c", card: "#222224", accent: "#4daafc", text: "#d4d4d8" },
  { id: "solarized-dark-like", name: "Solarized Dark-like", bg: "#002b36", card: "#04353f", accent: "#67b7ed", text: "#b9c6c6" },
  { id: "monokai-like", name: "Monokai-like", bg: "#232420", card: "#2b2c26", accent: "#a6e22e", text: "#f1f1e8" },
  { id: "high-contrast", name: "High Contrast", bg: "#000000", card: "#080808", accent: "#ffd60a", text: "#ffffff" },
];

export function SettingsForm({
  state,
  onSave,
  onCommand,
  onAppearance,
}: {
  state: AppState;
  onSave: (settings: Settings) => Promise<boolean>;
  onCommand: (command: Command) => Promise<boolean | void>;
  onAppearance: (value: Settings["appearance"]) => Promise<boolean>;
}) {
  const [draft, setDraft] = useSavedDraft(state.settings);
  const [category, setCategory] = useState<Category>("Connection");
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const visibleGroups = groups
    .map((g) => ({
      label: g.label,
      items: g.items.filter((name) => name.toLowerCase().includes(needle)),
    }))
    .filter((g) => g.items.length);
  const visible = visibleGroups.flatMap((g) => g.items);
  const [busy, setBusy] = useState(false);
  const appearance = appearanceSchema.parse(draft.appearance ?? {});
  const dirty = JSON.stringify(draft) !== JSON.stringify(state.settings);
  const update = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const run = async (command: Command) => {
    setBusy(true);
    try {
      return await onCommand(command);
    } finally {
      setBusy(false);
    }
  };
  const panel = (name: Category) => ({
    hidden: category !== name,
    role: "tabpanel" as const,
    id: `settings-${categories.indexOf(name)}`,
    "aria-labelledby": `settings-tab-${categories.indexOf(name)}`,
    className: "card settings-panel",
  });
  return (
    <form
      className="settings-layout"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await onSave(draft);
        } finally {
          setBusy(false);
        }
      }}
    >
      <aside className="settings-nav">
        <input
          type="search"
          className="settings-search"
          placeholder="Find a setting"
          aria-label="Find a setting"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div
          className="settings-tabs"
          role="tablist"
          aria-orientation="vertical"
          aria-label="Settings categories"
        >
          {visibleGroups.map((group) => (
            <div className="settings-group" key={group.label} role="presentation">
              <span className="settings-group-label" aria-hidden="true">
                {group.label}
              </span>
              {group.items.map((name) => {
                const i = categories.indexOf(name);
                return (
                  <button
                    type="button"
                    key={name}
                    role="tab"
                    id={`settings-tab-${i}`}
                    aria-controls={`settings-${i}`}
                    aria-selected={category === name}
                    tabIndex={category === name || !visible.includes(category) && name === visible[0] ? 0 : -1}
                    onKeyDown={(e) => {
                      if (
                        ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"].includes(e.key)
                      ) {
                        e.preventDefault();
                        const at = visible.indexOf(name);
                        const next =
                          e.key === "Home"
                            ? 0
                            : e.key === "End"
                              ? visible.length - 1
                              : (at + (e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1) + visible.length) %
                                visible.length;
                        setCategory(visible[next]);
                        document.getElementById(`settings-tab-${categories.indexOf(visible[next])}`)?.focus();
                      }
                    }}
                    onClick={() => setCategory(name)}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
          ))}
          {!visible.length && <p className="settings-empty">No setting matches.</p>}
        </div>
      </aside>
      <div className="settings-content">
        <section {...panel("Connection")}>
          <span className="eyebrow">CONNECTION</span>
          <h2>AiMagic connection</h2>
          <p className="connection-status">
            <span className={`status-dot ${state.hasKey ? "ok" : ""}`} />
            {state.gatewaySession?.loggedIn
              ? `Signed in as ${state.gatewaySession.email}`
              : "Sign in required"}
          </p>
          <p className="muted">
            Manage your account and see usage on the Usage page. The free
            service can take up to a minute to wake up after it has been idle.
          </p>
          <div className="row key-row">
            <button
              type="button"
              disabled={busy || !state.hasKey}
              onClick={() => void run({ type: "health" })}
            >
              Test chat connection
            </button>
            <button
              type="button"
              disabled={busy || !state.hasKey}
              onClick={() => void run({ type: "liveHealth" })}
            >
              Test Live connection
            </button>
          </div>
          <div className="form-grid">
            <label>
              Live audio model
              <input
                readOnly
                value="live_voice"
              />
            </label>
          </div>
        </section>
        <section {...panel("Answer behavior")}>
          <span className="eyebrow">ANSWERS</span>
          <h2>Make answers work for you</h2>
          <div className="form-grid">
            <label>
              Default code language
              <input
                list="code-languages"
                maxLength={100}
                value={draft.defaultCodeLanguage}
                onChange={(e) => update("defaultCodeLanguage", e.target.value)}
              />
              <datalist id="code-languages">
                {codeLanguages.map((language) => (
                  <option key={language} value={language} />
                ))}
              </datalist>
            </label>
            <label>
              Response speed
              <select
                value={draft.responseMode}
                onChange={(e) =>
                  update(
                    "responseMode",
                    e.target.value as Settings["responseMode"],
                  )
                }
              >
                <option value="fast">Fast (recommended)</option>
                <option value="thorough">Thorough</option>
              </select>
            </label>
          </div>
          <p className="muted">
            Fast publishes reviewed answers before optional code tests finish.
            Thorough waits for tests and can repair a rejected draft. Personal
            claims are checked in both modes.
          </p>
          <SwitchRow
            label="Enable Live agent tools and automatic context retrieval"
            checked={draft.agentEnabled}
            onChange={(v) => update("agentEnabled", v)}
          />
          <SwitchRow
            label="Allow public technical searches of official documentation"
            description="Research is optional. Queries use public technical terms."
            checked={draft.researchEnabled}
            onChange={(v) => update("researchEnabled", v)}
          />
          <SwitchRow
            label="Prepare answers to common questions in advance"
            description="Uses several AI requests each time your profile changes. Off by default."
            checked={draft.prepareAnswers}
            onChange={(v) => update("prepareAnswers", v)}
          />
          <SwitchRow
            label="Enable local isolated JavaScript / TypeScript tests"
            description="Results identify code that actually ran and checks that are unavailable."
            checked={draft.codeExecutionEnabled}
            onChange={(v) => update("codeExecutionEnabled", v)}
          />
          <SwitchRow
            label="Human-like conversational grammar & natural speech"
            description="Instructs AI to use realistic, conversational spoken phrasing, natural contractions, and authentic spoken cadence instead of sterile, 100% textbook-perfect formal essay grammar."
            checked={draft.humanizeSpeech}
            onChange={(v) => update("humanizeSpeech", v)}
          />
        </section>
        <section {...panel("Appearance")}>
          <span className="eyebrow">APPEARANCE</span>
          <h2>A calmer workspace</h2>
          <p className="muted">
            Appearance can change during capture. Text stays fully opaque at the
            recommended window opacity.
          </p>
          <span className="eyebrow">THEME</span>
          <div className="appearance-options theme-options">
            {APPEARANCE_THEMES.map((theme) => (
              <label
                className={`appearance-option ${appearance.theme === theme.id ? "selected" : ""}`}
                key={theme.id}
              >
                <input
                  type="radio"
                  name="appearance-theme"
                  value={theme.id}
                  checked={appearance.theme === theme.id}
                  onChange={() =>
                    update("appearance", { ...appearance, theme: theme.id })
                  }
                />
                <span
                  className="theme-swatch"
                  style={{ background: theme.bg, color: theme.accent }}
                >
                  <i style={{ background: theme.card }} />
                  <i style={{ background: theme.accent }} />
                  <i style={{ background: theme.text }} />
                </span>
                <strong>{theme.name}</strong>
              </label>
            ))}
          </div>
          <div className="appearance-options">
            {(["glass", "reduced", "solid"] as const).map((mode) => (
              <label
                className={`appearance-option ${appearance.mode === mode ? "selected" : ""}`}
                key={mode}
              >
                <input
                  type="radio"
                  name="appearance-mode"
                  value={mode}
                  checked={appearance.mode === mode}
                  onChange={() => update("appearance", { ...appearance, mode })}
                />
                <span className={`material-swatch ${mode}`} />
                <strong>
                  {mode === "glass"
                    ? "Glass"
                    : mode === "reduced"
                      ? "Reduced effects"
                      : "Solid"}
                </strong>
              </label>
            ))}
          </div>
          <label>
            Surface strength · {Math.round(appearance.surfaceStrength * 100)}%
            <input
              type="range"
              min={0.82}
              max={1}
              step={0.01}
              value={appearance.surfaceStrength}
              onChange={(e) =>
                update("appearance", {
                  ...appearance,
                  surfaceStrength: Number(e.target.value),
                })
              }
            />
          </label>
          <SwitchRow
            label="Hide workspace title bar"
            description="Keep only the page tabs. Drag the space beside them to move the window."
            checked={appearance.hideWorkspaceTitlebar}
            onChange={(v) => update("appearance", { ...appearance, hideWorkspaceTitlebar: v })}
          />
          <SwitchRow
            label="Reduce motion"
            description="Operating system reduced-motion preferences are always respected."
            checked={appearance.reduceMotion}
            onChange={(v) =>
              update("appearance", { ...appearance, reduceMotion: v })
            }
          />
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onAppearance(appearance).finally(() => setBusy(false));
            }}
          >
            Apply appearance
          </button>
          <div className="form-grid">
            <label>
              Floating panel opacity (legacy)
              <input
                type="range"
                min={0.4}
                max={1}
                step={0.05}
                value={draft.opacity}
                onChange={(e) => update("opacity", Number(e.target.value))}
              />
              <small>
                Fades the whole window, including text. Keep at 100% for
                clarity; use surface strength for glass.
              </small>
            </label>
          </div>
          <SwitchRow
            label="Keep the floating panel above other windows"
            checked={draft.alwaysOnTop}
            onChange={(v) => update("alwaysOnTop", v)}
          />
          <div className="settings-section-divider" />
          <span className="eyebrow">APPLICATION DISPLAY</span>
          <p className="muted" style={{ margin: "6px 0 10px" }}>
            Choose whether the application is shown on the taskbar or docked in
            the system tray.
          </p>
          <div className="tray-toggle-container">
            <div
              className="segmented-toggle"
              role="group"
              aria-label="Application display location"
            >
              <button
                type="button"
                className={`segment-btn ${!draft.systemTray ? "active" : ""}`}
                aria-pressed={!draft.systemTray}
                onClick={() => update("systemTray", false)}
              >
                <Icon name="taskbar" size={15} />
                <span>Taskbar</span>
              </button>
              <button
                type="button"
                className={`segment-btn ${draft.systemTray ? "active" : ""}`}
                aria-pressed={draft.systemTray}
                onClick={() => update("systemTray", true)}
              >
                <Icon name="tray" size={15} />
                <span>System tray</span>
              </button>
            </div>
          </div>
          <SwitchRow
            label="Show application in system tray instead of taskbar"
            description={
              draft.systemTray
                ? "The application is docked in the system notification tray and hidden from the taskbar."
                : "The application is visible in the taskbar."
            }
            checked={draft.systemTray}
            onChange={(v) => update("systemTray", v)}
          />
        </section>
        <section {...panel("Capture & privacy")}>
          <span className="eyebrow">CAPTURE & PRIVACY</span>
          <h2>You control the session</h2>
          <p className="notice">
            {["win32", "darwin"].includes(state.platform)
              ? "Screen capture protection is enabled automatically for all app windows, including the floating panel."
              : "Screen capture protection is unavailable on this platform."}{" "}
            Capture behavior depends on the operating system and sharing
            software.
          </p>
          <label>
            Question finalization debounce (milliseconds)
            <input
              type="number"
              min={300}
              max={2000}
              step={100}
              value={draft.questionDebounceMs}
              onChange={(e) =>
                update("questionDebounceMs", Number(e.target.value))
              }
            />
          </label>
          <SwitchRow
            label="Save question context and interview history locally across restarts"
            description="Off by default. Saved profiles and imported materials persist independently."
            checked={draft.retainHistory}
            onChange={(v) => update("retainHistory", v)}
          />
          <p className="muted small">
            Raw audio is not saved. Profile and history are plaintext local
            data. Saved AiMagic session credentials are encrypted. Gemini processes streamed audio,
            messages and selected context. Delete saved data from Profile and
            History.
          </p>
        </section>
        <section {...panel("Updates")}>
          <span className="eyebrow">UPDATES</span>
          <h2>Stay on the latest version</h2>
          <UpdatesPanel />
        </section>
        <section {...panel("Shortcuts")}>
          <span className="eyebrow">SHORTCUTS</span>
          <h2>Keep your hands on the keyboard</h2>
          <p className="muted">
            Use Electron accelerator syntax. Leave a shortcut empty to disable
            it.
          </p>
          <div className="form-grid">
            {(
              Object.keys(draft.shortcuts ?? {}) as (keyof Settings["shortcuts"])[]
            ).map((key) => (
              <label key={key}>
                {
                  {
                    toggle: "Show / hide floating panel",
                    pause: "Pause / resume capture",
                    chat: "Open manual chat",
                    copy: "Copy latest answer",
                  }[key]
                }
                <input
                  value={draft.shortcuts?.[key] ?? ""}
                  onChange={(e) =>
                    update("shortcuts", {
                      ...(draft.shortcuts ?? {}),
                      [key]: e.target.value,
                    })
                  }
                />
              </label>
            ))}
          </div>
        </section>
        <section {...panel("Advanced")}>
          <span className="eyebrow">ADVANCED</span>
          <h2>Diagnostics</h2>
          <p className="muted">
            Timings only. No secrets, audio or transcript content.
          </p>
          <div className="diagnostics">
            {(state.diagnostics ?? []).length ? (
              (state.diagnostics ?? []).map((entry, i) => (
                <div key={`${entry.timestamp}-${entry.event}-${i}`}>
                  <time>{new Date(entry.timestamp).toLocaleTimeString()}</time>
                  <span>{entry.event}</span>
                  <strong>
                    {entry.durationMs == null ? "—" : `${entry.durationMs} ms`}
                  </strong>
                </div>
              ))
            ) : (
              <p>No events recorded in this run.</p>
            )}
          </div>
        </section>
        <footer className="save-bar">
          <span role="status">
            {dirty ? "Unsaved changes" : "All changes saved"}
            {state.sessionId
              ? " · Stop capture to save connection and behavior changes"
              : ""}
          </span>
          <div className="row">
            <button
              type="button"
              disabled={busy || !dirty}
              onClick={() => setDraft(state.settings)}
            >
              Discard
            </button>
            <button className="primary" disabled={busy || !!state.sessionId}>
              {busy ? "Saving…" : "Save settings"}
            </button>
          </div>
        </footer>
      </div>
    </form>
  );
}

const fmtBytes = (n: number) =>
  n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

function fmtWhen(ms?: number): string {
  if (!ms) return "Not yet";
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  return new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function updateCopy(s: UpdateStatus | null): { title: string; detail: string } {
  if (!s) return { title: "Checking...", detail: "Reading the installed version." };
  const sized =
    s.state === "downloading" && s.total
      ? ` (${fmtBytes(s.transferred ?? 0)} of ${fmtBytes(s.total)})`
      : "";
  switch (s.state) {
    case "checking":
      return { title: "Checking for updates...", detail: "Looking for a newer version." };
    case "downloading":
      return {
        title: `Downloading version ${s.latest ?? ""}`,
        detail: `${s.percent == null ? "" : `${s.percent}% done`}${sized}`,
      };
    case "ready":
      return { title: `Version ${s.latest ?? ""} is ready`, detail: "It installs when you quit, or restart now." };
    case "uptodate":
      return { title: "You are up to date", detail: `You have the latest version, ${s.version}.` };
    case "error":
      return { title: "Could not check for updates", detail: "Check your connection and try again." };
    case "unavailable":
      return { title: "Updates are off here", detail: "Updates work in the installed Windows app." };
    default:
      return { title: "Interview is installed", detail: `You have version ${s.version}.` };
  }
}

function UpdatesPanel() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    const updates = window.copilot?.updates;
    if (!updates) return;
    void updates.status().then((r) => r.ok && setStatus(r.value));
    return updates.onStatus(setStatus);
  }, []);
  const state = status?.state;
  const busy = state === "checking" || state === "downloading";
  const { title, detail } = updateCopy(status);
  const hasNotes = !!status?.notes;
  const newer = !!status?.latest && status.latest !== status.version;
  return (
    <>
      <div className="upd-hero" data-state={state ?? "idle"}>
        <span className="upd-dot" aria-hidden="true" />
        <div className="upd-copy">
          <strong>{title}</strong>
          <span role="status">{detail}</span>
        </div>
        <div className="upd-actions">
          {state === "ready" ? (
            <button type="button" className="primary" onClick={() => void window.copilot.updates.install()}>
              Restart and install
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || state === "unavailable"}
              onClick={() => void window.copilot.updates.check()}
            >
              Check for updates
            </button>
          )}
        </div>
        {state === "downloading" && (
          <div className="upd-bar">
            <i style={{ width: `${status?.percent ?? 0}%` }} />
          </div>
        )}
      </div>
      {state === "error" && status?.message && (
        <p className="notice error" role="status">
          {status.message}
        </p>
      )}
      <span className="eyebrow">DETAILS</span>
      <dl className="upd-facts">
        <div><dt>Installed version</dt><dd>{status?.version ?? "..."}</dd></div>
        <div><dt>Latest version</dt><dd>{status?.latest ?? "-"}</dd></div>
        <div><dt>Last checked</dt><dd>{fmtWhen(status?.checkedAt)}</dd></div>
        {status?.releaseDate && (
          <div>
            <dt>Released</dt>
            <dd>{new Date(status.releaseDate).toLocaleDateString(undefined, { dateStyle: "medium" })}</dd>
          </div>
        )}
        {status?.size ? (
          <div><dt>Download size</dt><dd>{fmtBytes(status.size)}</dd></div>
        ) : null}
      </dl>
      <p className="muted small">
        Interview checks at startup and once a day, downloads quietly, and installs when you quit.
      </p>
      <span className="eyebrow">{newer ? `WHAT IS NEW IN ${status?.latest}` : "WHAT CHANGED"}</span>
      <div className={`upd-notes ${hasNotes ? "" : "blank"}`} tabIndex={0}>
        {hasNotes ? status?.notes : "Release notes are on the release page."}
      </div>
      <button type="button" className="quiet" onClick={() => void window.copilot.updates.openReleases()}>
        View release notes online
      </button>
    </>
  );
}
