import { useState } from "react";
import {
  codeLanguages,
  type AppState,
  type Command,
  type Settings,
} from "../shared/contracts";
import { SwitchRow, Icon } from "./ui";
import { useSavedDraft } from "./hooks";
const categories = [
  "Connection",
  "Answer behavior",
  "Appearance",
  "Capture & privacy",
  "Shortcuts",
  "Advanced",
] as const;
type Category = (typeof categories)[number];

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
  const [busy, setBusy] = useState(false);
  const [pastedKey, setPastedKey] = useState("");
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
          if (pastedKey) {
            const ok = await run({ type: "saveKey", value: { key: pastedKey } });
            if (ok) setPastedKey("");
          }
          await onSave(draft);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div
        className="settings-tabs"
        role="tablist"
        aria-label="Settings categories"
      >
        {categories.map((name, i) => (
          <button
            type="button"
            key={name}
            role="tab"
            id={`settings-tab-${i}`}
            aria-controls={`settings-${i}`}
            aria-selected={category === name}
            tabIndex={category === name ? 0 : -1}
            onKeyDown={(e) => {
              if (
                [
                  "ArrowDown",
                  "ArrowRight",
                  "ArrowUp",
                  "ArrowLeft",
                  "Home",
                  "End",
                ].includes(e.key)
              ) {
                e.preventDefault();
                const index =
                  e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? categories.length - 1
                      : (i +
                          (e.key === "ArrowDown" || e.key === "ArrowRight"
                            ? 1
                            : -1) +
                          categories.length) %
                        categories.length;
                setCategory(categories[index]);
                document.getElementById(`settings-tab-${index}`)?.focus();
              }
            }}
            onClick={() => setCategory(name)}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="settings-content">
        <section {...panel("Connection")}>
          <span className="eyebrow">CONNECTION</span>
          <h2>Gemini Live and SDK chat</h2>
          <p className="connection-status">
            <span className={`status-dot ${state.hasKey ? "recording" : ""}`} />
            {state.hasKey
              ? `API key configured · ${state.keySource}`
              : "API key required"}
          </p>
          <p className="muted">
            Paste your Gemini API key directly. The key is encrypted with
            operating system storage and never saved in plaintext.
          </p>
          <div className="row">
            <label>
              API key
              <input
                type="password"
                value={pastedKey}
                onChange={(e) => setPastedKey(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    if (pastedKey) {
                      void run({
                        type: "saveKey",
                        value: { key: pastedKey },
                      }).then((ok) => {
                        if (ok) setPastedKey("");
                      });
                    }
                  }
                }}
                disabled={busy}
                placeholder="Paste your Gemini API key"
              />
            </label>
            <button
              type="button"
              disabled={busy || !pastedKey}
              onClick={async () => {
                const ok = await run({ type: "saveKey", value: { key: pastedKey } });
                if (ok) setPastedKey("");
              }}
            >
              Save API key
            </button>
            <button
              type="button"
              disabled={busy || !state.hasKey}
              onClick={() => void run({ type: "health" })}
            >
              Test chat connection (SDK)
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
              Text model
              <input
                value={draft.textModel}
                onChange={(e) => update("textModel", e.target.value)}
              />
            </label>
            <label>
              Live audio model
              <input
                value={draft.liveModel}
                onChange={(e) => update("liveModel", e.target.value)}
              />
            </label>
          </div>
          <details className="help-details">
            <summary>How these connections work</summary>
            <p>
              Manual chat uses the Gemini SDK. Audio uses the persistent Live
              connection; automatic answers use the text model. Live fallback:
              gemini-3.8-live-extended-thinking. Text model fallback:
              gemini-3.1-flash-lite. Fallback use is shown in the workspace.
              Connectivity tests send small requests and may incur API charges.
              Save model changes before testing.
            </p>
          </details>
          <button
            type="button"
            className="text-button danger-text"
            disabled={busy}
            onClick={() => void run({ type: "removeKey" })}
          >
            Remove saved key
          </button>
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
          <div className="appearance-options">
            {(["glass", "reduced", "solid"] as const).map((mode) => (
              <label
                className={`appearance-option ${(draft.appearance?.mode ?? "glass") === mode ? "selected" : ""}`}
                key={mode}
              >
                <input
                  type="radio"
                  name="appearance-mode"
                  value={mode}
                  checked={(draft.appearance?.mode ?? "glass") === mode}
                  onChange={() =>
                    update("appearance", {
                      ...(draft.appearance ?? {
                        surfaceStrength: 0.92,
                        reduceMotion: false,
                      }),
                      mode,
                    })
                  }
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
            Surface strength ·{" "}
            {Math.round((draft.appearance?.surfaceStrength ?? 0.92) * 100)}%
            <input
              type="range"
              min={0.82}
              max={1}
              step={0.01}
              value={draft.appearance?.surfaceStrength ?? 0.92}
              onChange={(e) =>
                update("appearance", {
                  ...(draft.appearance ?? {
                    mode: "glass",
                    reduceMotion: false,
                  }),
                  surfaceStrength: Number(e.target.value),
                })
              }
            />
          </label>
          <SwitchRow
            label="Reduce motion"
            description="Operating system reduced-motion preferences are always respected."
            checked={draft.appearance?.reduceMotion ?? false}
            onChange={(v) =>
              update("appearance", {
                ...(draft.appearance ?? {
                  mode: "glass",
                  surfaceStrength: 0.92,
                }),
                reduceMotion: v,
              })
            }
          />
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onAppearance(
                draft.appearance ?? {
                  mode: "glass",
                  surfaceStrength: 0.92,
                  reduceMotion: false,
                },
              ).finally(() => setBusy(false));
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
            data; only the key is encrypted. Gemini processes streamed audio,
            messages and selected context. Delete saved data from Profile and
            History.
          </p>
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
