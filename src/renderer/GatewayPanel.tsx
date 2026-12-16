import { useCallback, useEffect, useState } from "react";
import type {
  AccountUsageDashboard,
  Result,
  GatewayUsageBucket,
  GatewayUsageEvent,
  GatewayUsageSummary,
  GatewaySessionStatus,
} from "../shared/contracts";

const fmt = (n: number | null | undefined) => n?.toLocaleString() ?? "Unavailable";
const tokens = (bucket: GatewayUsageBucket) => ({
  input: bucket.counters.input_tokens,
  output: bucket.counters.output_tokens,
  total: bucket.counters.total_tokens,
});

async function loadSection<T>(request: () => Promise<Result<T>>, apply: (value: T) => void, label: string) {
  try {
    const result = await request();
    if (result.ok) {
      apply(result.value);
      return "";
    }
  } catch {
    // Older desktop bridges and rejected IPC calls affect only this section.
  }
  return label;
}

export function UsagePanel({ session }: { session: GatewaySessionStatus }) {
  const [dashboard, setDashboard] = useState<AccountUsageDashboard>();
  const [period, setPeriod] = useState<"today" | "month">("today");
  const [summary, setSummary] = useState<GatewayUsageSummary>();
  const [events, setEvents] = useState<GatewayUsageEvent[]>();
  const [cursor, setCursor] = useState<string | null>(null);
  const [pageLoading, setPageLoading] = useState(false);
  const [pageError, setPageError] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setPageError("");
    setCursor(null);
    const api = window.copilot.gateway;
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
    const failed = await Promise.all([
      loadSection(() => api.usageSummary({ from: from.toISOString(), to: to.toISOString() }), setSummary, "Interview totals"),
      loadSection(() => api.usageEvents({ limit: 20 }), (value) => { setEvents(value.events); setCursor(value.next_cursor ?? null); }, "Recent requests"),
      loadSection(() => api.accountUsage(), setDashboard, "Account statistics"),
    ]);
    const missing = failed.filter(Boolean);
    setError(missing.length ? `Could not refresh: ${missing.join(", ")}.${!api.accountUsage ? " Restart the desktop app to load account statistics." : ""}` : "");
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = async () => {
    if (!cursor || loading || pageLoading) return;
    setPageLoading(true);
    setPageError("");
    const failed = await loadSection(
      () => window.copilot.gateway.usageEvents({ limit: 20, cursor }),
      (value) => {
        setEvents((previous) => [...(previous ?? []), ...value.events]);
        setCursor(value.next_cursor === cursor ? null : value.next_cursor ?? null);
      },
      "Could not load more recent requests.",
    );
    setPageError(failed);
    setPageLoading(false);
  };

  const observed = summary ? tokens(summary.observed) : undefined;
  const { account, quota, breakdown, activity } = dashboard ?? {};
  const privileged = session.role === "owner" || session.role === "admin";
  const unlimited = quota ? quota.remaining === null : privileged;
  const total = period === "today" ? breakdown?.total_requests_today : breakdown?.total_requests_window;
  const lastUsed = breakdown?.services.map(service => service.last_used).filter((date): date is string => !!date).sort().at(-1);
  return (
    <div className="usage-panel">
      <div className="usage-overview">
      <section className="card">
        <span className="eyebrow">ACCOUNT</span>
        <h2>{session.email}</h2>
        <p className="muted">
          {privileged ? (session.role === "owner" ? "Owner" : "Administrator") : [session.plan, session.role].filter(Boolean).join(" · ") || "Signed in"}
        </p>
        <div className="row">
          <button type="button" disabled={loading || pageLoading} onClick={() => void load()}>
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
      <section className="card quota-card">
        <span className="eyebrow">DAILY ACCOUNT QUOTA</span>
        <h2>{unlimited ? "Unlimited" : !quota && loading ? "Loading…" : fmt(quota?.remaining)}</h2>
        <p>{unlimited ? "No daily account limit" : "Requests left today"}</p>
        {quota && !unlimited && <small>{fmt(quota.used_today)} used{quota.limit !== null && ` of ${fmt(quota.limit)}`}</small>}
        {quota?.limit != null && quota.limit > 0 && <progress aria-label="Daily quota used" value={quota.used_today} max={quota.limit} />}
        {quota?.reset_in_seconds != null && <small>Resets in {Math.ceil(quota.reset_in_seconds / 60)} min</small>}
      </section>
      </div>
      <dl className="usage-metrics">
        {[
          ["Member since", account?.created_at && new Date(account.created_at).toLocaleDateString()],
          ["Lifetime requests", fmt(account?.usage?.total_requests)],
          ["Account rate limit", privileged ? "Exempt" : account?.limits?.max_requests_per_min != null && `${fmt(account.limits.max_requests_per_min)} / min`],
          [privileged ? "Platform API latency" : "Average API latency", activity?.overall?.avg_latency_ms != null && `${(activity.overall.avg_latency_ms / 1000).toFixed(2)} s`],
          ["Latest service activity", lastUsed ? new Date(lastUsed).toLocaleString() : breakdown ? "No recent activity" : null],
        ].map(([label, value]) => <div key={String(label)}><dt>{label}</dt><dd>{value || (loading ? "Loading…" : "Unavailable")}</dd></div>)}
      </dl>
      {breakdown && <section className="card" aria-label="Usage by service">
        <div className="section-heading"><h2>Usage by service</h2>
          <div className="row" role="group" aria-label="Service usage timeframe">
            <button aria-pressed={period === "today"} onClick={() => setPeriod("today")}>Last 24 hours</button>
            <button aria-pressed={period === "month"} onClick={() => setPeriod("month")}>Last {breakdown.days} days</button>
          </div>
        </div>
        <p>{fmt(total)} requests across services</p>
        <div className="service-usage-list">
          {breakdown.services.map(service => {
            const count = period === "today" ? service.requests_today : service.requests_window;
            const share = total ? Math.round(count / total * 100) : 0;
            return <article key={service.service}>
              <div className="section-heading"><strong>{service.label}</strong><span>{fmt(count)} requests · {share}%</span></div>
              <progress aria-label={`${service.label} request share`} max={100} value={share} />
              <small>Last hour: {fmt(service.requests_last_hour)} requests{service.hourly_limit && ` · Hourly limit from ${fmt(service.hourly_limit.min_requests)}`}</small>
              <small>{breakdown.days} days: {fmt(service.observed_tokens)} observed tokens · {fmt(service.estimated_tokens)} estimated</small>
              {period === "today" && (service.today_succeeded == null || service.today_failed == null)
                ? <small>Last 24 hours: outcomes unavailable</small>
                : <small>{fmt(period === "today" ? service.today_succeeded : service.succeeded)} succeeded · {fmt(period === "today" ? service.today_failed : service.failed)} failed</small>}
            </article>;
          })}
        </div>
      </section>}
      {dashboard && Object.values(dashboard).includes(null) && <p role="status">Some account statistics are unavailable. Refresh usage to retry.</p>}
      {error && <p role="alert">{error}</p>}
      {summary && (
        <section className="card" aria-label="Usage summary">
          <h2>Interview Copilot usage</h2>
          <div className="stats-grid">
            {summary.request_count != null && (
              <div className="stat">
                <span>Requests</span>
                <strong>{fmt(summary.request_count)}</strong>
                {summary.request_outcomes && (
                  <span>{fmt(summary.request_outcomes.succeeded)} succeeded,{" "}
                    {fmt(summary.request_outcomes.failed)} failed,{" "}
                    {fmt(summary.request_outcomes.cancelled)} cancelled,{" "}
                    {fmt(summary.request_outcomes.unresolved)} unresolved</span>
                )}
              </div>
            )}
            {summary.attempt_count != null && (
              <div className="stat">
                <span>Provider attempts</span>
                <strong>{fmt(summary.attempt_count)}</strong>
              </div>
            )}
            <div className="stat">
              <span>Attempts with observed usage</span>
              <strong>{fmt(summary.observed.event_count)}</strong>
              <span>
                {fmt(summary.estimated.event_count)} estimated,{" "}
                {fmt(summary.missing.event_count)} missing
              </span>
            </div>
            <div className="stat">
              <span>Observed tokens</span>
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
        {!events?.length ? (
          <p className="muted">{loading ? "Loading…" : events ? "No requests yet." : "Request history unavailable."}</p>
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
                  <td><span className="usage-status" data-status={event.status}>{event.status}</span></td>
                  <td>{fmt(event.usage?.total_tokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {pageError && <p role="alert">{pageError}</p>}
        {cursor && <button type="button" disabled={loading || pageLoading} onClick={() => void loadMore()}>
          {pageLoading ? "Loading requests…" : "Load more requests"}
        </button>}
      </section>
    </div>
  );
}
