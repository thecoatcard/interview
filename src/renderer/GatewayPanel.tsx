import { useCallback, useEffect, useState } from "react";
import type {
  GatewayUsageBucket,
  GatewayUsageEvent,
  GatewayUsageSummary,
  GatewaySessionStatus,
} from "../shared/contracts";

const fmt = (n: number | undefined) => n?.toLocaleString() ?? "Unavailable";
const tokens = (bucket: GatewayUsageBucket) => ({
  input: bucket.counters.input_tokens,
  output: bucket.counters.output_tokens,
  total: bucket.counters.total_tokens,
});

export function UsagePanel({ session }: { session: GatewaySessionStatus }) {
  const [summary, setSummary] = useState<GatewayUsageSummary>();
  const [events, setEvents] = useState<GatewayUsageEvent[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const api = window.copilot.gateway;
      const [s, e] = await Promise.all([
        api.usageSummary(),
        api.usageEvents({ limit: 20 }),
      ]);
      if (s.ok) setSummary(s.value);
      else setError(s.error);
      if (e.ok) setEvents(e.value.events);
      else if (s.ok) setError(e.error);
    } catch {
      setError("Could not load usage.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const observed = summary ? tokens(summary.observed) : undefined;
  return (
    <div className="usage-panel">
      <section className="card">
        <span className="eyebrow">ACCOUNT</span>
        <h2>{session.email}</h2>
        <p className="muted">
          {[session.plan, session.role].filter(Boolean).join(" · ") ||
            "Signed in"}
        </p>
        <div className="row">
          <button type="button" disabled={loading} onClick={() => void load()}>
            Refresh usage
          </button>
          <button
            type="button"
            className="text-button danger-text"
            onClick={() => void window.copilot.gateway.logout()}
          >
            Sign out
          </button>
        </div>
      </section>
      {error && <p role="alert">{error}</p>}
      {summary && (
        <section className="card" aria-label="Usage summary">
          <span className="eyebrow">USAGE</span>
          <div className="stats-grid">
            <div className="stat">
              <span>Requests</span>
              <strong>{fmt(summary.observed.event_count)}</strong>
              <span>
                {fmt(summary.estimated.event_count)} estimated,{" "}
                {fmt(summary.missing.event_count)} missing
              </span>
            </div>
            <div className="stat">
              <span>Tokens</span>
              <strong>{fmt(observed?.total)}</strong>
              <span>
                {fmt(observed?.input)} in, {fmt(observed?.output)} out
              </span>
            </div>
            <div className="stat">
              <span>Period</span>
              <strong>{new Date(summary.from).toLocaleDateString()}</strong>
              <span>to {new Date(summary.to).toLocaleDateString()}</span>
            </div>
          </div>
        </section>
      )}
      <section className="card" aria-label="Recent requests">
        <span className="eyebrow">RECENT REQUESTS</span>
        {events.length === 0 ? (
          <p className="muted">{loading ? "Loading…" : "No requests yet."}</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Operation</th>
                <th>Status</th>
                <th>Tokens</th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.event_id}>
                  <td>{new Date(event.occurred_at).toLocaleString()}</td>
                  <td>{event.operation}</td>
                  <td>{event.status}</td>
                  <td>{fmt(event.usage?.total_tokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
