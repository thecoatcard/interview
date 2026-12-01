import { useEffect, useRef, useState, type FormEvent } from "react";
import type { GatewaySessionStatus } from "../shared/contracts";

export const RESEND_COOLDOWN_SECONDS = 60;
const CODE_LENGTH = 6;

/** Keeps digits only and caps the length, so typing, pasting and autofill all behave the same. */
export function otpDigits(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, CODE_LENGTH);
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The only screen shown while there is no valid session. One form: an email step, then a code step.
 * The backend creates the account on the first verified code, so signing in is also signing up.
 */
export function LoginScreen({ session }: { session: GatewaySessionStatus }) {
  const [email, setEmail] = useState(session.email ?? "");
  const [referral, setReferral] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const lastSubmitted = useRef("");

  useEffect(() => {
    (step === "email" ? emailRef : codeRef).current?.focus();
  }, [step]);

  // The input is disabled while busy, which drops focus. Put it back once the request ends.
  useEffect(() => {
    if (!busy && step === "code") codeRef.current?.focus();
  }, [busy, step]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const sendCode = async (): Promise<boolean> => {
    setBusy(true);
    setError("");
    try {
      const result = await window.copilot.gateway.requestOtp({
        gatewayUrl: session.gatewayUrl,
        email: email.trim(),
      });
      if (!result.ok) {
        setError(result.error);
        if (/too many/i.test(result.error)) setCooldown(RESEND_COOLDOWN_SECONDS);
        return false;
      }
      setCooldown(RESEND_COOLDOWN_SECONDS);
      return true;
    } catch {
      setError("You appear to be offline. Check your connection and try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const verify = async (digits: string) => {
    if (busy || digits.length !== CODE_LENGTH) return;
    lastSubmitted.current = digits;
    setBusy(true);
    setError("");
    try {
      const result = await window.copilot.gateway.verifyOtp({
        gatewayUrl: session.gatewayUrl,
        email: email.trim(),
        otp: digits,
        referralCode: referral.trim() || undefined,
      });
      // On success the main process pushes new state and this screen is replaced by the app.
      if (!result.ok) setError(result.error);
    } catch {
      setError("You appear to be offline. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (step === "email") {
      if (!EMAIL_PATTERN.test(email.trim())) {
        setError("Enter a valid email address.");
        return;
      }
      if (await sendCode()) {
        setCode("");
        lastSubmitted.current = "";
        setStep("code");
      }
    } else if (code.length === CODE_LENGTH) await verify(code);
    else setError("Enter the 6-digit code from your email.");
  };

  const changeCode = (raw: string) => {
    const digits = otpDigits(raw);
    setCode(digits);
    if (error) setError("");
    // Auto-submit once, and never re-submit the same rejected code in a loop.
    if (digits.length === CODE_LENGTH && digits !== lastSubmitted.current)
      void verify(digits);
  };

  const resend = async () => {
    if (busy || cooldown > 0) return;
    lastSubmitted.current = "";
    setCode("");
    if (await sendCode()) codeRef.current?.focus();
  };

  const changeEmail = () => {
    setStep("email");
    setCode("");
    setError("");
    lastSubmitted.current = "";
  };

  const errorId = "auth-error";
  return (
    <main className="auth-screen" aria-label="Sign in to Interview Copilot">
      <div className="auth-glow" aria-hidden="true" />
      <div className="auth-shell">
        <div className="auth-wordmark">
          <span className="auth-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
          </span>
          Interview Copilot
        </div>
        <section className="auth-card" aria-labelledby="auth-title">
          <div>
            <h1 id="auth-title">
              {step === "email" ? "Sign in" : "Check your email"}
            </h1>
            <p className="auth-sub">
              {step === "email" ? (
                "Enter your email and we will send you a one-time code."
              ) : (
                <>
                  Enter the 6-digit code we sent to <strong>{email.trim()}</strong>.
                </>
              )}
            </p>
          </div>
          {!session.secureStorageAvailable && (
            <p className="auth-error" role="alert">
              Operating system secure storage is unavailable, so sign-in cannot be saved.
            </p>
          )}
          <form className="auth-form" onSubmit={submit} noValidate aria-busy={busy}>
            {step === "email" ? (
              <>
                <div className="auth-field">
                  <label htmlFor="auth-email">Email address</label>
                  <input
                    id="auth-email"
                    ref={emailRef}
                    className="auth-input"
                    type="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (error) setError("");
                    }}
                    disabled={busy}
                    placeholder="you@example.com"
                    autoComplete="email"
                    spellCheck={false}
                    aria-invalid={!!error}
                    aria-describedby={error ? errorId : "auth-help"}
                    autoFocus
                  />
                  <p className="auth-help" id="auth-help">
                    New here? We create your account automatically.
                  </p>
                </div>
                <details className="auth-referral">
                  <summary>Have a referral code?</summary>
                  <input
                    className="auth-input"
                    value={referral}
                    onChange={(e) => setReferral(e.target.value)}
                    disabled={busy}
                    aria-label="Referral code"
                    placeholder="Referral code"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={64}
                  />
                </details>
              </>
            ) : (
              <div className="auth-field">
                <label htmlFor="auth-code">6-digit code</label>
                <input
                  id="auth-code"
                  ref={codeRef}
                  className="auth-input auth-code"
                  value={code}
                  onChange={(e) => changeCode(e.target.value)}
                  disabled={busy}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={CODE_LENGTH * 2}
                  autoComplete="one-time-code"
                  placeholder="000000"
                  aria-invalid={!!error}
                  aria-describedby={error ? errorId : undefined}
                  autoFocus
                />
              </div>
            )}
            {error && (
              <p className="auth-error" id={errorId} role="alert">
                {error}
              </p>
            )}
            <button
              type="submit"
              className="auth-primary"
              disabled={busy || (step === "email" ? !email.trim() : code.length !== CODE_LENGTH)}
            >
              {busy && <span className="auth-spinner" aria-hidden="true" />}
              {busy
                ? step === "email"
                  ? "Sending code"
                  : "Signing in"
                : step === "email"
                  ? "Continue with email"
                  : "Verify and continue"}
            </button>
            {step === "code" && (
              <div className="auth-links">
                <button
                  type="button"
                  className="auth-link"
                  onClick={() => void resend()}
                  disabled={busy || cooldown > 0}
                >
                  {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
                </button>
                <button
                  type="button"
                  className="auth-link"
                  onClick={changeEmail}
                  disabled={busy}
                >
                  Use a different email
                </button>
              </div>
            )}
          </form>
        </section>
      </div>
    </main>
  );
}
