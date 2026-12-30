import React, { useEffect, useState } from "react";
import "./DocsUpdates.css";

const states = {
  waiting: "Waiting", running: "Checking", opened: "Opened a pull request",
  unchanged: "No change needed", skipped: "Skipped", failed: "Failed",
};

interface Status {
  available: boolean;
  connected: boolean;
  enabled: boolean;
  provider: string;
  limit: number;
  used: number;
  runs: {
    id: number; repository: string; pr: number; state: keyof typeof states;
    reason: string; result_pr: number | null; charged: number; can_retry: number;
  }[];
}

interface Props {
  slug: string;
  token: string;
  api: <T>(path: string, options: { token: string; method?: string; body?: unknown }) => Promise<T>;
}

export default function DocsUpdates({ slug, token, api }: Props) {
  const base = "/api/docs-updates/" + encodeURIComponent(slug);
  const [data, setData] = useState<Status>();
  const [error, setError] = useState("");
  const [number, setNumber] = useState("");
  const [numberError, setNumberError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let active = true;
    api<Status>(base + "/status", { token })
      .then(status => { if (active) setData(status); })
      .catch(() => { if (active) setError("Couldn’t load Docs updates. Reload to try again."); });
    return () => { active = false; };
  }, [api, base, token]);

  async function submit(action: string, body: object) {
    if (pending) return;
    setError("");
    setNumberError("");
    setPending(true);
    let submitted = false;
    try {
      await api(base + "/" + action, { token, method: "POST", body });
      submitted = true;
      if (action === "start") setNumber("");
      setData(await api<Status>(base + "/status", { token }));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Reload and try again.";
      if (action === "start" && !submitted) setNumberError(message);
      else setError(message);
    } finally {
      setPending(false);
    }
  }

  const ready = data?.available && data.connected && data.limit > 0;
  const exhausted = data && data.used >= data.limit;
  return <section className="docs-updates" aria-labelledby="docs-heading" aria-busy={pending}>
    <h3 id="docs-heading">Docs updates</h3>
    <div className="card">
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading…</p>}
      {data && <>
        <p>After a merge, Tome sends the pull request’s title, description and code changes,
          the list of docs pages and the pages it may edit to {data.provider === "anthropic" ? "Anthropic" : "OpenAI"}.
          If existing pages need edits, Tome opens a pull request and builds a preview before you review it.
          The preview is public unless your site is protected.</p>
        <div className="docs-row">
          <label>
            <input type="checkbox" role="switch" checked={data.enabled}
              disabled={pending || (!ready && !data.enabled)}
              onChange={e => submit("settings", { enabled: e.target.checked })} />
            Check merged pull requests
          </label>
          {data.limit > 0 && <span>{data.used} of {data.limit} checks used this month across your account</span>}
        </div>
        {!data.available ? <p>Docs updates is unavailable. The provider key is missing.</p>
          : !data.limit ? <p>Docs updates requires Cloud or Team.</p>
          : !data.connected ? <p>Connect a GitHub repository first.</p>
          : exhausted && <p role="status">You’ve reached the monthly limit. You can start skipped checks next month (UTC).</p>}
        {ready && data.enabled && <form className="docs-row" onSubmit={e => {
          e.preventDefault();
          void submit("start", { number: Number(number) });
        }}>
          <label htmlFor="docs-pr">Merged pull request number</label>
          <input id="docs-pr" className="input-field" inputMode="numeric" pattern="[1-9][0-9]*"
            aria-invalid={!!numberError} aria-describedby={numberError ? "docs-pr-error" : undefined}
            required value={number} onChange={e => { setNumber(e.target.value); setNumberError(""); }} disabled={pending || exhausted} />
          <button className="btn-primary" type="submit" disabled={pending || exhausted}>Start check</button>
          {numberError && <p id="docs-pr-error" role="alert">{numberError}</p>}
        </form>}
        <div aria-live="polite">
          {data.runs.length > 0 && <h4>Recent checks</h4>}
          {data.runs.map(run => {
            const link = "https://github.com/" + run.repository + "/pull/";
            return <div className="docs-row docs-run" key={run.id}>
              <a href={link + run.pr}>#{run.pr}</a>
              <div>
                <strong>{states[run.state]}</strong>
                {run.reason && <p>{run.reason}</p>}
              </div>
              {run.result_pr && <a href={link + run.result_pr}>Review #{run.result_pr}</a>}
              {run.state === "failed" && !!run.can_retry && ready && data.enabled &&
                <button type="button" className="btn-ghost" disabled={pending || (exhausted && !run.charged)}
                  aria-label={"Retry check for #" + run.pr} onClick={() => submit("retry", { id: run.id })}>Retry</button>}
            </div>;
          })}
        </div>
      </>}
    </div>
  </section>;
}
