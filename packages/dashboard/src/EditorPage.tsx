import React, { useState, useEffect, useRef } from "react";
import { Difference, PageDocument } from "./PageDocument";
import "@tomehq/editor/editor.css";
import "./EditorPage.css";

interface Entry { id?: string; path: string; status: "draft" | "published" }
interface Page extends Entry { id: string; source: string; revision: number }
type ReadSource = (source: string) => string | undefined;
interface Listing { branch: string | null; folders: string[]; pages: Entry[] }
interface Version { id: string; created_at: string }
interface Published { revision: number; unchanged?: boolean; commitSha?: string; pullRequest?: string }
class Conflict extends Error {
  constructor(message: string, readonly file: { source: string; sha: string } | null) { super(message); }
}

const API_URL = import.meta.env.VITE_API_URL ?? "https://api.tome.center";

async function api<T>(path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: opts.method ?? "GET",
    headers: { ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({ error: res.statusText }));
    if ("conflict" in data) throw new Conflict(data.error, data.conflict);
    throw new Error(data.error || "Request failed");
  }
  return res.json() as Promise<T>;
}


function NewPageModal({ onClose, onSubmit }: { onClose: () => void; onSubmit: (path: string, title: string) => void }) {
  const [path, setPath] = useState("");
  const [title, setTitle] = useState("");
  const handleSubmit = (e: React.FormEvent) => { e.preventDefault(); if (path.trim() && title.trim()) onSubmit(path.trim(), title.trim()); };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: "var(--sf, #fff)", border: "1px solid var(--bd, #ddd9d0)", borderRadius: 12, padding: 32, width: 420, maxWidth: "90vw", boxShadow: "0 20px 60px rgba(0,0,0,0.2)" }}>
        <h3 style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 500, fontSize: 24, color: "var(--tx)", margin: "0 0 20px" }}>New Page</h3>
        <form onSubmit={handleSubmit}>
          <label style={{ display: "block", marginBottom: 16 }}>
            <span style={{ display: "block", fontFamily: "Inter, sans-serif", fontSize: 12, color: "var(--txM)", marginBottom: 6, fontWeight: 500 }}>Path inside the pages folder</span>
            <input className="input-field" value={path} onChange={(e) => setPath(e.target.value)} placeholder="guides/getting-started.md" autoFocus />
          </label>
          <label style={{ display: "block", marginBottom: 24 }}>
            <span style={{ display: "block", fontFamily: "Inter, sans-serif", fontSize: 12, color: "var(--txM)", marginBottom: 6, fontWeight: 500 }}>Title</span>
            <input className="input-field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Getting Started" />
          </label>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <button type="button" className="btn-ghost" style={{ padding: "8px 18px", fontSize: 13 }} onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary" style={{ padding: "8px 18px", fontSize: 13 }}>Create Page</button>
          </div>
        </form>
      </div>
    </div>
  );
}


function download(page: Page) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([page.source], { type: "text/plain;charset=utf-8" }));
  a.download = page.path.split("/").pop()!;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const endpoint = "/api/editor/pages";
interface Props { slug: string; token: string; user: { id: string; email: string; name: string | null; avatarUrl: string | null; plan: string; createdAt: string } }

export default function EditorPage({ slug, token }: Props) {
  const [listing, setListing] = useState<Listing>({ pages: [], folders: ["pages"], branch: null });
  const [folder, setFolder] = useState("pages");
  const [page, setPage] = useState<Page>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [creating, setCreating] = useState(false);
  const [conflict, setConflict] = useState<Conflict>();
  const [versions, setVersions] = useState<Version[]>();
  const [snapshot, setSnapshot] = useState<string>();
  const [pr, setPr] = useState("");
  const [session, setSession] = useState(0);
  const revision = useRef(0);
  const editingSession = useRef("");
  const blocked = useRef(false);
  const [invalid, setInvalid] = useState(false);

  const pending = useRef<Page | undefined>(undefined);
  const readSource = useRef<ReadSource | undefined>(undefined);
  const conversion = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const running = useRef<Promise<boolean> | undefined>(undefined);

  const project = `/dashboard/project/${slug}`;

  function validationChanged(value: boolean) {
    blocked.current = value;
    setInvalid(value);
    if (value) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
  }

  // Read synchronously, including from navigation handlers installed on mount.
  // A failed conversion leaves the document and its pending edit intact.
  function sync() {
    clearTimeout(conversion.current);
    if (blocked.current) return false;
    if (pending.current && readSource.current) {
      const source = readSource.current(pending.current.source);
      if (source === undefined) return false;
      readSource.current = undefined;
      pending.current = { ...pending.current, source };
      setPage(pending.current);
    }
    return true;
  }

  function select(next?: Page) {
    revision.current = next?.revision ?? 0;
    editingSession.current = crypto.randomUUID();
    setPage(next);
    setStatus("");
    setPr("");
    setConflict(undefined);
    setVersions(undefined);
    setSnapshot(undefined);
    setSession(n => n + 1);
  }

  function updateStatus(path: string, status: Entry["status"]) {
    setListing(prev => ({ ...prev, pages: prev.pages.map(item => item.path === path
      ? { path, status, id: status === "draft" ? page?.id : undefined } : item) }));
  }

  async function save(draft: Page) {
    setStatus("Saving…");
    try {
      const result = await api<{ revision: number }>(`${endpoint}/${draft.id}?session=${editingSession.current}`, {
        method: "PUT", token, body: { source: draft.source, revision: revision.current },
      });
      revision.current = result.revision;
      if (pending.current === draft) {
        pending.current = undefined;
        setStatus("Saved");
        setError("");
      }
      return true;
    } catch (err) {
      setStatus("Unsaved changes");
      setError(`Could not save your changes. ${(err as Error).message}`);
      return false;
    }
  }

  async function flush(force = true) {
    while (pending.current) {
      if (!sync()) return false;
      clearTimeout(timer.current);
      timer.current = undefined;
      running.current ??= save(pending.current).finally(() => { running.current = undefined; });
      if (!(await running.current)) return false;
      if (!force && timer.current) break;
    }
    return !blocked.current;
  }

  function edit(change: string | ReadSource, current = pending.current ?? page) {
    if (!current || change === current.source) return;
    const source = typeof change === "string" ? change : current.source;
    // A new object prevents an older PUT from clearing a newer edit.
    pending.current = { ...current, source, status: "draft" };
    if (typeof change === "string" || !readSource.current) {
      setPage(pending.current);
      setPr("");
      updateStatus(current.path, "draft");
      setStatus("Unsaved changes");
    }
    if (typeof change === "function") readSource.current = change;
    clearTimeout(conversion.current);
    clearTimeout(timer.current);
    if (blocked.current) return;
    if (readSource.current) conversion.current = setTimeout(sync, 400);
    timer.current = setTimeout(() => flush(false), 2000);
  }

  async function action(work: () => Promise<void>) {
    if (busy || blocked.current) return;
    setBusy(true);
    setError("");
    try {
      if (await flush()) await work();
    } catch (err) {
      if (err instanceof Conflict) setConflict(err);
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function read(entry: Entry, folders: string[]) {
    if (entry.id) return api<Page>(`${endpoint}/${entry.id}`, { token });
    const root = folders.find(f => entry.path.startsWith(f + "/"))!;
    return api<Page>(endpoint, { token, method: "POST", body: {
      projectSlug: slug, folder: root, path: entry.path.slice(root.length + 1), open: true,
    } });
  }

  async function load(prefer?: string, cancelled = () => false) {
    const data = await api<Listing>(`${endpoint}?projectSlug=${encodeURIComponent(slug)}`, { token });
    if (cancelled()) return;
    data.pages.sort((a, b) => a.path.localeCompare(b.path));
    setListing(data);
    setFolder(data.folders[0]);
    const entry = data.pages.find(p => p.path === prefer) ?? data.pages[0];
    const next = entry && await read(entry, data.folders);
    if (!cancelled()) select(next);
  }

  useEffect(() => {
    let cancelled = false;
    load(undefined, () => cancelled).catch(err => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setBusy(false); });
    function warn(event: BeforeUnloadEvent) {
      if (pending.current || blocked.current) {
        event.preventDefault();
        event.returnValue = "";
        void flush();
      }
    }
    function back(event: PopStateEvent) {
      if (!pending.current && !blocked.current) return;
      event.stopImmediatePropagation();
      const target = location.href;
      history.pushState(null, "", project + "/editor");
      setBusy(true);
      flush().then(ok => { if (ok) location.assign(target); else setBusy(false); });
    }
    window.addEventListener("beforeunload", warn);
    window.addEventListener("popstate", back, true);
    return () => {
      cancelled = true;
      clearTimeout(conversion.current);
      clearTimeout(timer.current);
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("popstate", back, true);
    };
  }, [slug, token]);

  function publish(pull: boolean) {
    if (!page) return;
    action(async () => {
      const result = await api<Published>(`${endpoint}/${page.id}/publish`, {
        method: "POST", token, body: { revision: revision.current, pull,
          reviewed: pull && conflict ? conflict.file?.sha ?? null : undefined },
      });
      setConflict(undefined);
      if (result.pullRequest) {
        setPr(result.pullRequest);
        setStatus("Pull request opened. Draft kept in the editor.");
        return;
      }
      revision.current = result.revision;
      setPage(current => current && { ...current, status: "published" });
      updateStatus(page.path, "published");
      setStatus(result.unchanged ? "No changes to commit" :
        "Committed to GitHub" + (result.commitSha ? ` (${result.commitSha.slice(0, 7)})` : ""));
    });
  }

  function discard() {
    if (!page || !window.confirm(`Discard the draft and its history for ${page.path}? The GitHub file stays unchanged.`)) return;
    action(async () => {
      await api(`${endpoint}/${page.id}?revision=${revision.current}`, { token, method: "DELETE" });
      select();
      await load(page.path);
    });
  }

  function restore(source: string) {
    if (!sync()) return;
    const current = pending.current ?? page;
    function replaceDraft() {
      edit(source, current);
      setSession(n => n + 1);
      setVersions(undefined);
      setSnapshot(undefined);
    }
    // Edits made with history open must reach the server before replacement.
    if (pending.current) void action(async () => replaceDraft());
    else replaceDraft();
  }

  function create(path: string, title: string) {
    setCreating(false);
    action(async () => {
      const filename = path.split("/").pop()!.includes(".") ? path : path + ".md";
      const created = await api<Page>(endpoint, { method: "POST", token,
        body: { path: filename, title, folder, projectSlug: slug } });
      setListing(prev => ({ ...prev, pages: [...prev.pages, created] }));
      select(created);
    });
  }

  const leave = () => action(async () => location.assign(project));
  return <div className="page-editor">
    <div className="editor-actions">
      <button className="btn-ghost" onClick={leave} disabled={busy || invalid}>‹ Back to {slug}</button>
      <h1>Editor</h1>
      <span role="status">{invalid ? "Unsaved changes" : busy ? "Working…" : status}</span>
      {!invalid && status === "Unsaved changes" && <button className="btn-ghost" onClick={() => action(async () => {})}>Save now</button>}
      {pr && <a href={pr} target="_blank" rel="noreferrer">View pull request</a>}
    </div>
    {error && <div role="alert">{error}</div>}
    <div className="editor-layout" inert={busy}>
      <aside inert={invalid}>
        <div className="editor-actions">
          <strong>Pages</strong>
          <button className="btn-ghost" onClick={() => action(async () => setCreating(true))}>+ New</button>
          {listing.folders.length > 1 && <select aria-label="New page folder" value={folder} onChange={e => setFolder(e.target.value)}>
            {listing.folders.map(root => <option key={root}>{root}</option>)}
          </select>}
        </div>
        {listing.pages.map(entry => <button className="file" key={entry.path} aria-current={page?.path === entry.path}
          onClick={() => action(async () => select(await read(entry, listing.folders)))}>
          {entry.path}<small>{entry.status}</small>
        </button>)}
      </aside>
      <section>
        {!busy && !listing.branch && !error && <p>Publishing requires GitHub. <button className="btn-ghost" onClick={leave}>Connect GitHub in project settings</button> or download your file.</p>}
        {page && <>
          <strong>{page.path}</strong>
          <div inert={invalid}>
            <div className="editor-actions">
              {listing.branch && !conflict && <>
                <button className="btn-primary" disabled={busy || page.status === "published"} onClick={() => publish(false)}>Publish</button>
                to {listing.branch}
                <button className="btn-ghost" disabled={busy || page.status === "published"} onClick={() => publish(true)}>Open pull request</button>
              </>}
              <button className="btn-ghost" onClick={() => {
                if (sync()) download(pending.current ?? page);
              }}>Download</button>
              <button className="btn-ghost" onClick={() => action(async () => {
                setSnapshot(undefined);
                setVersions(versions ? undefined : await api<Version[]>(`${endpoint}/${page.id}/versions`, { token }));
              })}>{versions ? "Close history" : "History"}</button>
              {page.status === "draft" && !conflict && <button className="btn-ghost" onClick={discard}>Discard draft</button>}
            </div>
            {versions && <>
              <div className="editor-actions">
                {!versions.length && "No saved versions yet."}
                {versions.map(v => <button key={v.id} className="btn-ghost" onClick={() => action(async () => {
                  const data = await api<{ source: string }>(`${endpoint}/${page.id}/versions/${v.id}`, { token });
                  setSnapshot(data.source);
                })}>{v.created_at} UTC</button>)}
              </div>
              {snapshot !== undefined && <>
                <pre>{snapshot}</pre>
                <button className="btn-ghost" onClick={() => restore(snapshot)}>Restore as draft</button>
              </>}
            </>}
            {conflict && <>
              <Difference mine={page.source} theirs={conflict.file?.source ?? null} />
              <div className="editor-actions">
                <button className="btn-primary" onClick={() => publish(true)}>Keep mine as a pull request</button>
                <button className="btn-ghost" onClick={discard}>{conflict.file ? "Load theirs" : "Discard draft"}</button>
              </div>
            </>}
          </div>
          <PageDocument key={session} source={page.source} onChange={edit} invalid={invalid}
            sync={sync} onPendingChange={edit} onInvalidChange={validationChanged} />
        </>}
      </section>
    </div>
    {creating && <NewPageModal onClose={() => setCreating(false)} onSubmit={create} />}
  </div>;
}
