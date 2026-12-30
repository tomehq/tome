import React, { useEffect, useRef, useState } from "react";
import { api, DuplicateComment } from "./editor-api";
import type { Quote } from "./quote";

interface Note {
  id: string;
  text: string | null;
  parent: string | null;
  author: string;
  created: string;
  mine: boolean;
  canDelete: boolean;
  quote: Quote | null;
  resolved: string | null;
  resolver: string | null;
}

export interface CommentPage {
  endpoint: string;
  token: string;
  unposted: React.RefObject<boolean>;
  onCount: (count: number) => void;
}
interface Props extends CommentPage {
  selected: React.RefObject<Quote | undefined>;
  jump: (quote: Quote) => Promise<boolean>;
}

export function Comments({ endpoint, token, onCount, unposted, selected, jump }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [status, setStatus] = useState("");
  const sequence = useRef(0);
  const [notes, setNotes] = useState<Note[]>([]);
  const [resolved, setResolved] = useState(false);
  const [changed, setChanged] = useState<string>();
  const [error, setError] = useState<{ message: string; field: boolean }>();
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ id: string; text: string; quote?: Quote; edit?: Note; reply?: Note }>(
    () => ({ id: crypto.randomUUID(), text: "" }),
  );

  async function refresh() {
    const request = ++sequence.current;
    try {
      const rows = await api<Note[]>(endpoint, { token });
      if (request !== sequence.current) return;
      setNotes(rows);
      onCount(rows.filter(row => !row.parent && !row.resolved).length);
      setLoadError("");
    } catch (err) {
      if (request === sequence.current) setLoadError((err as Error).message);
    }
  }

  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      sequence.current++;
      window.removeEventListener("focus", refresh);
    };
  }, [endpoint, token]);

  function open() {
    dialog.current?.showModal();
    closeButton.current?.focus({ preventScroll: true });
  }

  function compose(edit?: Note, reply?: Note) {
    if ((edit || reply) && unposted.current && !window.confirm("Discard your unposted comment?")) return;
    unposted.current = false;
    selected.current = undefined;
    setDraft({ id: crypto.randomUUID(), text: edit?.text ?? "", edit, reply });
    setError(undefined);
    input.current?.focus();
  }

  async function send(method: string, message: string, id?: string, body?: unknown) {
    if (busy) return;
    setBusy(true);
    setStatus("");
    setError(undefined);
    try {
      await api(endpoint + (id ? "/" + encodeURIComponent(id) : ""), { token, method, body });
      if (method === "POST" || draft.edit?.id === id || (method === "DELETE" && draft.reply?.id === id)) {
        compose();
      }
      await refresh();
      setStatus(message);
      closeButton.current?.focus();
    } catch (err) {
      if (err instanceof DuplicateComment) {
        setDraft({ ...draft, id: crypto.randomUUID() });
        await refresh();
      }
      setError({
        field: !!body && typeof body === "object" && "text" in body,
        message: err instanceof DuplicateComment
          ? "Your earlier comment was posted. Check it below before posting this version."
          : (err as Error).message,
      });
      dialog.current?.scrollTo?.(0, 0);
    } finally {
      setBusy(false);
    }
  }

  const roots = notes.filter(note => !note.parent && !!note.resolved === resolved);

  function message(note: Note) {
    return <>
      <strong>{note.author}</strong> <small>{note.created} UTC</small>
      {note.quote && <>
        <button className="passage" onClick={async () => {
          dialog.current?.close();
          if (!await jump(note.quote!)) {
            setChanged(note.id);
            open();
          }
        }}>{note.quote.text}</button>
        {changed === note.id && <p role="status">This text has changed</p>}
      </>}
      <p>{note.text ?? "Comment deleted"}</p>
      {note.resolved && <small>Resolved by {note.resolver} · {note.resolved} UTC</small>}
      <div className="editor-actions">
        {!note.parent && <>
          {!resolved && <button className="btn-ghost" disabled={busy} onClick={() => compose(undefined, note)}>Reply</button>}
          <button className="btn-ghost" disabled={busy}
            onClick={() => send("PATCH", resolved ? "Comment reopened." : "Comment resolved.", note.id, { resolved: !resolved })}>{resolved ? "Reopen" : "Resolve"}</button>
        </>}
        {note.text && note.mine && <button className="btn-ghost" disabled={busy} onClick={() => compose(note)}>Edit</button>}
        {note.text && note.canDelete && <button className="btn-ghost" disabled={busy} onClick={() => {
          if (window.confirm("Delete this comment? Replies will remain.")) void send("DELETE", "Comment deleted.", note.id);
        }}>Delete</button>}
      </div>
    </>;
  }

  return <>
    <button ref={trigger} className="btn-ghost" aria-haspopup="dialog" onClick={() => {
      if (!draft.text && !draft.edit && !draft.reply) setDraft({ ...draft, quote: selected.current });
      setStatus("");
      setChanged(undefined);
      open();
    }}>Comment</button>
    <dialog className="comments" aria-label="Comments" ref={dialog}
      onCancel={event => { event.preventDefault(); dialog.current?.close(); }}
      onClose={() => { if (document.activeElement === document.body) trigger.current?.focus(); }}>
      <div className="editor-actions">
        <strong>Comments</strong>
        <button className="btn-ghost" ref={closeButton} onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <form onSubmit={event => {
        event.preventDefault();
        if (!draft.text.trim()) return;
        if (draft.edit) void send("PATCH", "Comment updated.", draft.edit.id, { text: draft.text });
        else {
          setResolved(false);
          void send("POST", draft.reply ? "Reply posted." : "Comment posted.", undefined, {
            id: draft.id, text: draft.text, parent: draft.reply?.id, quote: draft.quote,
          });
        }
      }}>
        {draft.quote && <blockquote>{draft.quote.text}</blockquote>}
        <label>
          {draft.edit ? "Edit comment" : draft.reply ? "Reply to " + draft.reply.author :
            draft.quote ? "Comment on selection" : "Comment on page"}
          <textarea ref={input} className="input-field" rows={3} required maxLength={5000}
            aria-invalid={!!error?.field} aria-describedby={error?.field ? "comment-error" : undefined}
            value={draft.text} readOnly={busy} onChange={e => {
              const text = e.target.value;
              unposted.current = text !== (draft.edit?.text ?? "");
              setDraft({ ...draft, text });
            }} />
        </label>
        <button className="btn-primary" disabled={busy || !draft.text.trim() ||
          (draft.quote?.text.length ?? 0) > 5000}>{draft.edit ? "Save edit" : draft.reply ? "Post reply" : "Post comment"}</button>
        {(draft.edit || draft.reply || draft.quote) &&
          <button type="button" disabled={busy} className="btn-ghost" onClick={() => compose()}>Cancel</button>}
        {(draft.quote?.text.length ?? 0) > 5000 && <p role="alert">Select up to 5,000 characters.</p>}
      </form>
      <div role="status">{status}</div>
      {error && <p id="comment-error" role="alert">{error.message}</p>}
      {loadError && <p role="alert">{loadError} <button className="btn-ghost" onClick={refresh}>Retry</button></p>}
      <div className="editor-actions">
        <button className="btn-ghost" aria-pressed={!resolved} onClick={() => setResolved(false)}>Open</button>
        <button className="btn-ghost" aria-pressed={resolved} onClick={() => setResolved(true)}>Resolved</button>
      </div>
      {!loadError && !roots.length && <p>{resolved ? "No resolved comments." : "No open comments. Select text in the editor or comment on the whole page."}</p>}
      {roots.map(note => <article key={note.id}>
        {message(note)}
        {notes.filter(row => row.parent === note.id).map(reply =>
          <div className="reply" key={reply.id}>{message(reply)}</div>)}
      </article>)}
    </dialog>
  </>;
}
