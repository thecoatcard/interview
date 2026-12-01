import { memo } from "react";
import type { Page } from "./App";
export const OverviewPage = memo(function OverviewPage({
  name,
  role,
  hasKey,
  textModel,
  retainHistory,
  sessions,
  onNavigate,
}: {
  name: string;
  role: string;
  hasKey: boolean;
  textModel: string;
  retainHistory: boolean;
  sessions: number;
  onNavigate: (page: Page) => void;
}) {
  const handleKeyNavigate = (
    e: React.KeyboardEvent,
    targetPage: Page,
  ) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onNavigate(targetPage);
    }
  };

  return (
    <>
      <section className="hero">
        <div>
          <span className="pill accent">YOUR NEXT SESSION</span>
          <h2>Ready for the conversation.</h2>
          <p>
            Prepare your context, open a session, and keep clear answers within
            reach.
          </p>
          <div className="row">
            <button className="primary" onClick={() => onNavigate("Interview")}>
              Open interview session →
            </button>
            <button onClick={() => onNavigate("Manual chat")}>
              Ask Gemini
            </button>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="orb">✦</div>
          <span className="orbit-label">CONTEXT → CLARITY</span>
        </div>
      </section>
      <div className="stats-grid">
        <button className="card stat" onClick={() => onNavigate("Profile")}>
          <span className="muted">Interview profile</span>
          <strong>{role || "Set your target role"}</strong>
          <span>{name || "Personalize your next answer"} ↗</span>
        </button>
        <button className="card stat" onClick={() => onNavigate("Settings")}>
          <span className="muted">Gemini connection</span>
          <strong>{hasKey ? "Key configured" : "Setup needed"}</strong>
          <span>{textModel} ↗</span>
        </button>
        <button className="card stat" onClick={() => onNavigate("History")}>
          <span className="muted">Session history</span>
          <strong>
            {retainHistory
              ? `${sessions} saved sessions`
              : "Private by default"}
          </strong>
          <span>
            {retainHistory
              ? "Review your practice"
              : "Retention is switched off"}{" "}
            ↗
          </span>
        </button>
      </div>
      <section className="card getting-started">
        <h2>Make your next practice count</h2>
        <div className="steps">
          <div
            className="step-card"
            style={{ cursor: "pointer" }}
            onClick={() => onNavigate("Profile")}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => handleKeyNavigate(e, "Profile")}
          >
            <span>01</span>
            <h3>Add your context</h3>
            <p>
              Bring your experience, skills, and target role into every relevant
              answer.
            </p>
            <span
              className="accent-link"
              style={{
                fontSize: 12,
                color: "var(--accent-light, #60a5fa)",
                fontWeight: 600,
              }}
            >
              Open Profile →
            </span>
          </div>
          <div
            className="step-card"
            style={{ cursor: "pointer" }}
            onClick={() => onNavigate("Settings")}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => handleKeyNavigate(e, "Settings")}
          >
            <span>02</span>
            <h3>Connect Gemini</h3>
            <p>
              Import a key securely. Test Live and chat connectivity in
              Settings.
            </p>
            <span
              className="accent-link"
              style={{
                fontSize: 12,
                color: "var(--accent-light, #60a5fa)",
                fontWeight: 600,
              }}
            >
              Open Settings →
            </span>
          </div>
          <div
            className="step-card"
            style={{ cursor: "pointer" }}
            onClick={() => onNavigate("Interview")}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => handleKeyNavigate(e, "Interview")}
          >
            <span>03</span>
            <h3>Start a conversation</h3>
            <p>
              Capture permitted audio or type a question. Keep the floating
              panel nearby.
            </p>
            <span
              className="accent-link"
              style={{
                fontSize: 12,
                color: "var(--accent-light, #60a5fa)",
                fontWeight: 600,
              }}
            >
              Open Interview →
            </span>
          </div>
        </div>
      </section>
      <section className="card feature-guide" style={{ marginTop: 16 }}>
        <div className="section-heading">
          <div>
            <span className="eyebrow">ESSENTIAL WORKFLOWS</span>
            <h2>Core Features at a Glance</h2>
          </div>
        </div>
        <div className="stats-grid">
          <div className="card stat" style={{ textAlign: "left" }}>
            <span className="muted">🗂️ Floating Panel</span>
            <strong>Live Overlay</strong>
            <p className="small muted" style={{ marginTop: 4 }}>
              A compact, frameless window to keep answers in view alongside
              interview calls.
            </p>
          </div>
          <div className="card stat" style={{ textAlign: "left" }}>
            <span className="muted">💬 Live Copilot & Chat</span>
            <strong>Real-time Assistance</strong>
            <p className="small muted" style={{ marginTop: 4 }}>
              Live audio transcription, instant answer formulation, and
              interactive follow-up chat.
            </p>
          </div>
          <div className="card stat" style={{ textAlign: "left" }}>
            <span className="muted">⚡ QuickJS Sandbox</span>
            <strong>Code Verification</strong>
            <p className="small muted" style={{ marginTop: 4 }}>
              Validates TypeScript/JavaScript solutions in an isolated runtime
              with auto-generated test cases.
            </p>
          </div>
        </div>
      </section>
    </>
  );
});
