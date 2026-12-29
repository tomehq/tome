import React, { useEffect, useRef, useState } from "react";

const outcomes = {
  answered: "Answered",
  no_answer: "Not answered",
  stopped: "Stopped by reader",
  failed: "Failed",
};

interface Question {
  id: string;
  question: string;
  outcome: keyof typeof outcomes;
  page: string | null;
  createdAt: string;
}

interface ChatLog {
  enabled: boolean;
  used: number;
  limit: number;
  resetsAt: string;
  questions: Question[];
  next: string | null;
}

interface Props {
  slug: string;
  token: string;
  api: <T>(path: string, options: { token: string; method?: string }) => Promise<T>;
}

const publicOnly = "Chat is available on public sites only. Previews and sites with password protection or SSO don’t have chat.";
const emptyMessages = {
  none: "No questions yet.",
  answered: "Every question has been answered.",
  filtered: "No questions marked “Not answered”.",
};

function Usage({ log }: { log: ChatLog }) {
  const { limit, used, resetsAt } = log;
  return <section className="card" style={{ marginBlock: 24 }}>
    <h2 style={{ fontSize: 18, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
      {used.toLocaleString()} of {limit.toLocaleString()} answers used this month
    </h2>
    <div style={{ height: 6, marginBlock: 12, borderRadius: 4, background: "var(--bdLight)" }}>
      <div style={{ height: "100%", borderRadius: 4, width: Math.min(100, used / limit * 100) + "%", background: "var(--coral)" }} />
    </div>
    <p>All sites on this account share the limit. It resets on <time dateTime={resetsAt}>
      {new Date(resetsAt).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" })}
    </time>.</p>
    {used >= limit ? <strong>Monthly limit reached. Chat is hidden from readers until the reset.</strong>
      : used >= limit * 0.9 && <strong>Almost at the limit. Chat will be hidden when you run out of answers.</strong>}
    {!log.enabled && <p style={{ marginTop: 12 }}>
      To turn on chat, add <code>{"ai: { enabled: true }"}</code> to <code>tome.config.js</code>. To deploy again, run <code>tome build</code> and then <code>tome deploy</code>.
      You don’t need an API key on Tome Cloud.
    </p>}
    <p style={{ color: "var(--txM)", marginTop: 8 }}>{publicOnly}</p>
  </section>;
}

function QuestionRow({ entry, slug }: { entry: Question; slug: string }) {
  const { page, createdAt } = entry;
  const safePath = page?.startsWith("/") && !page.startsWith("//") && !/[\\\u0000-\u001f]/.test(page);
  return <li tabIndex={-1} style={{ paddingBlock: 14, borderBottom: "1px solid var(--bd)" }}>
    <p dir="auto" style={{ fontSize: 16, whiteSpace: "pre-wrap" }}>{entry.question}</p>
    <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", columnGap: 16, color: "var(--tx2)" }}>
      <span>{outcomes[entry.outcome]}</span>
      {safePath && <a href={`https://${slug}.tome.center${page}`} target="_blank" rel="noreferrer">{page}</a>}
      <time dateTime={createdAt} style={{ marginInlineStart: "auto" }}>
        {new Date(createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })}
      </time>
    </div>
  </li>;
}

export default function ChatPage({ slug, token, api }: Props) {
  const path = `/api/chat/projects/${encodeURIComponent(slug)}`;
  const [query, setQuery] = useState({ unanswered: true, before: "" });
  const [log, setLog] = useState<ChatLog>();
  const [empty, setEmpty] = useState<keyof typeof emptyMessages>("none");
  const [status, setStatus] = useState<"loading" | "ready" | "error" | "deleting" | "deleteError">("loading");
  const heading = useRef<HTMLHeadingElement>(null);
  const filters = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const nextRow = useRef(0);
  const busy = status === "loading" || status === "deleting";

  useEffect(() => { heading.current?.focus(); }, []);

  // Keep keyboard users at the start of the newly loaded page.
  useEffect(() => {
    const firstNewRow = list.current?.children[nextRow.current];
    if (nextRow.current && firstNewRow instanceof HTMLElement) firstNewRow.focus();
    nextRow.current = 0;
  }, [log]);

  useEffect(() => {
    let current = true;
    async function load() {
      const params = new URLSearchParams();
      if (query.unanswered) params.set("outcome", "no_answer");
      if (query.before) params.set("before", query.before);
      const data = await api<ChatLog>(params.size ? path + "?" + params : path, { token });
      let message: keyof typeof emptyMessages = "none";
      // An empty filtered page alone can't tell us whether anyone has asked a question.
      if (current && query.unanswered && !query.before && !data.questions.length) {
        const all = await api<ChatLog>(path, { token });
        if (all.questions.length) {
          message = !all.next && all.questions.every(q => q.outcome === "answered")
            ? "answered" : "filtered";
        }
      }
      if (!current) return;
      setLog(previous => query.before && previous
        ? { ...data, questions: [...previous.questions, ...data.questions] }
        : data);
      setEmpty(message);
      setStatus("ready");
    }
    setStatus("loading");
    load().catch(() => { if (current) setStatus("error"); });
    return () => { current = false; };
  }, [api, path, token, query]);

  async function deleteLog() {
    if (!log || !window.confirm(`Delete all saved questions for ${slug}, including questions outside this view? This can’t be undone.`)) return;
    setStatus("deleting");
    try {
      await api(path + "/questions", { token, method: "DELETE" });
      setLog({ ...log, questions: [], next: null });
      setEmpty("none");
      setStatus("ready");
      if (log.limit) filters.current?.focus();
      else heading.current?.focus();
    } catch {
      setStatus("deleteError");
    }
  }

  const showRows = (status !== "loading" && status !== "error") || !!query.before;
  const hasQuestions = !!log?.questions.length || empty !== "none";
  return <div className="chat-page rv" style={{ font: "14px/1.55 Inter, sans-serif", color: "var(--tx)", overflowWrap: "anywhere" }}>
    <a href={`/dashboard/project/${slug}`}>Back to {slug}</a>
    <h1 ref={heading} tabIndex={-1} style={{ font: '500 42px/1.2 "Cormorant Garamond", serif', letterSpacing: "-0.02em" }}>AI chat</h1>
    {log?.limit === 0 && <div className="card" style={{ marginBlock: 24 }}>
      <p>Upgrade from Community to let readers ask questions and get answers with links to your docs.
        See which questions your docs leave unanswered.</p>
      <p style={{ marginBlock: 16 }}>Cloud includes 500 answers a month and Team includes 2,000. {publicOnly}</p>
      <a className="btn-primary" href="/dashboard/billing">Billing</a>
    </div>}
    {log && log.limit > 0 && <Usage log={log} />}
    {log && (log.limit > 0 || hasQuestions) && <>
      <h2 style={{ font: 'italic 26px/1.3 "Cormorant Garamond", serif' }}>Reader questions</h2>
      <p style={{ color: "var(--tx2)", marginBlock: 8 }}>Tome keeps questions for 90 days. We don’t store IP addresses or answers.</p>
      <div role="group" aria-label="Filter questions" style={{ borderBottom: "1px solid var(--bd)" }}>
        {[true, false].map(unanswered => <button key={String(unanswered)} className="chat-filter"
          ref={unanswered ? filters : undefined} aria-pressed={query.unanswered === unanswered}
          aria-disabled={busy} onClick={() => {
            if (busy || query.unanswered === unanswered) return;
            nextRow.current = 0;
            setQuery({ unanswered, before: "" });
          }}>
          {unanswered ? "Not answered" : "All"}
        </button>)}
      </div>
      {showRows && (log.questions.length ? <ul ref={list} aria-label="Reader questions" style={{ listStyle: "none" }}>
        {log.questions.map(entry => <QuestionRow key={entry.id} entry={entry} slug={slug} />)}
      </ul> : <p role="status" style={{ marginTop: 16 }}>{emptyMessages[empty]}</p>)}
    </>}
    {busy && <p role="status">{status === "loading" ? "Loading questions…" : "Deleting questions…"}</p>}
    {status === "error" && <div role="alert" style={{ marginTop: 16 }}>
      <p>Couldn’t load questions.</p>
      <button className="btn-ghost" onClick={() => setQuery({ ...query })}>Retry</button>
    </div>}
    {status === "deleteError" && <p role="alert">Couldn’t delete the question log. Please try again.</p>}
    {log && hasQuestions && showRows && status !== "error" && <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginTop: 20 }}>
      {log.next && <button className="btn-ghost" disabled={busy}
        onClick={() => {
          nextRow.current = log.questions.length;
          setQuery({ ...query, before: log.next! });
        }}>Load more</button>}
      <button className="btn-ghost btn-danger" disabled={busy} style={{ marginInlineStart: "auto" }} onClick={deleteLog}>
        Delete question log
      </button>
    </div>}
  </div>;
}
