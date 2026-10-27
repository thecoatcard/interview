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
          <div>
            <span>01</span>
            <h3>Add your context</h3>
            <p>
              Bring your experience, skills, and the role into every relevant
              answer.
            </p>
          </div>
          <div>
            <span>02</span>
            <h3>Connect Gemini</h3>
            <p>
              Import a key securely. Test Live and chat connectivity in
              Settings.
            </p>
          </div>
          <div>
            <span>03</span>
            <h3>Start a conversation</h3>
            <p>
              Capture permitted audio or type a question. Keep the floating
              panel nearby.
            </p>
          </div>
        </div>
      </section>
    </>
  );
});
