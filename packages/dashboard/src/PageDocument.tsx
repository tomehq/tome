import React, { useEffect, useRef, useState } from "react";
import { Comments, type CommentPage } from "./Comments";
import { highlight, selection, type Quote } from "./quote";
import { TomeEditor, applyTextEdit, prepareVisual, filterSlashCommands, splitSource } from "@tomehq/editor";

const templates: Record<string, string> = {
  heading1: "# ", heading2: "## ", heading3: "### ", bulletList: "- ", orderedList: "1. ",
  codeBlock: "```js\n\n```", blockquote: "> ", horizontalRule: "---",
};

function SourceEditor({ source, onChange }: { source: string; onChange: (value: string) => void }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [slash, setSlash] = useState<string>();
  const commands = slash ? filterSlashCommands(slash.slice(1)) : [];
  function insert(text: string) {
    const field = input.current!;
    const end = field.selectionStart;
    if (!slash || !field.value.slice(0, end).endsWith(slash)) return;
    field.setRangeText(text, end - slash.length, end, "end");
    onChange(applyTextEdit(source, field.value));
    setSlash(undefined);
    field.focus();
  }
  return <>
    {commands.length > 0 && <div className="editor-actions source-commands" role="group" aria-label="Insert block">
      {commands.map(command => <button key={command.name} className="btn-ghost"
        onClick={() => insert(command.insertContent ?? templates[command.name])}>{command.label}</button>)}
    </div>}
    <textarea spellCheck={false} aria-label="Page source" className="page-source" ref={input}
      value={source.replace(/\r\n?/g, "\n")}
      onClick={() => setSlash(undefined)}
      onKeyDown={event => {
        if (event.key === "Escape" || event.key.startsWith("Arrow")) setSlash(undefined);
      }}
      onChange={({ currentTarget: field }) => {
        setSlash(field.value.slice(0, field.selectionStart).match(/(?:^|\n)(\/\w*)$/)?.[1]);
        onChange(applyTextEdit(source, field.value));
      }} />
  </>;
}

interface Props {
  comments: CommentPage;
  source: string;
  onChange: (value: string) => void;
  onPendingChange: (read: (source: string) => string | undefined) => void;
  sync: () => boolean;
  invalid: boolean;
  onInvalidChange: (invalid: boolean) => void;
}
export function PageDocument({ comments, source, onChange, onPendingChange, sync, invalid, onInvalidChange }: Props) {
  const [session, setSession] = useState(() => prepareVisual(source));
  const visual = !!session;
  const [supported, setSupported] = useState(visual);
  // Keep line endings and YAML outside the visual editor for this entire session.
  const doc = session ? splitSource(source, session.suffix) : null;
  const root = useRef<HTMLDivElement>(null);
  const selected = useRef<Quote | undefined>(undefined);

  async function jump(quote: Quote) {
    const needsVisual = quote.mode !== "source";
    if (needsVisual !== visual) {
      if (visual && !sync()) return false;
      const next = needsVisual ? prepareVisual(source) : undefined;
      if (needsVisual && !next) return false;
      setSession(next);
      setSupported(true);
      // Tiptap mounts its editable surface after React commits the mode switch.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
    return !!root.current && highlight(root.current, quote);
  }

  function capture(target: Element | null) {
    if (!target?.closest(".page-source, .ProseMirror")) return;
    // A touch browser can collapse the range before the toolbar gets focus.
    const quote = selection(root.current!, target);
    if (quote) selected.current = quote;
  }

  useEffect(() => {
    function rememberSelection() {
      const focus = document.activeElement;
      if (root.current?.contains(focus)) capture(focus);
    }
    document.addEventListener("selectionchange", rememberSelection);
    return () => document.removeEventListener("selectionchange", rememberSelection);
  }, []);

  return <div ref={root}
    onKeyDownCapture={event => {
      if (event.key === "Tab") capture(event.target as Element);
      else if ((event.target as Element).closest(".page-source, .ProseMirror")) selected.current = undefined;
    }} onPointerDownCapture={event => {
      const target = event.target as Element;
      if (target.closest(".page-source, .ProseMirror")) selected.current = undefined;
      if (target.closest('[aria-haspopup="dialog"]')) capture(document.activeElement);
    }} onBlurCapture={event => capture(event.target)}>
    <div className="editor-actions">
      <button className="btn-ghost" aria-pressed={visual} onClick={() => {
        if (visual) return;
        selected.current = undefined;
        const next = prepareVisual(source);
        setSupported(!!next);
        setSession(next);
      }}>Visual</button>
      <button className="btn-ghost" aria-pressed={!visual} disabled={invalid} onClick={() => {
        selected.current = undefined;
        if (sync()) setSession(undefined);
      }}>Source</button>
      <Comments {...comments} selected={selected} jump={jump} />
      {!supported && <span>Source mode preserves syntax or formatting the visual editor could change.</span>}
    </div>
    {doc ? <div role="document" aria-label="Page draft">
      <input className="input-field" aria-label="Page title" placeholder="Page title" value={doc.fields.title}
        onChange={e => onChange(doc.change("title", e.target.value))} />
      <textarea className="input-field" aria-label="Page description" placeholder="Page description (optional)"
        value={doc.fields.description} onChange={e => onChange(doc.change("description", e.target.value))} />
      <TomeEditor content={doc.rawBody} prepared={session?.prepared} eol={doc.eol} onInvalidChange={onInvalidChange}
        onPendingChange={read => onPendingChange(latest => {
          const body = read();
          // Metadata may have changed while the body was waiting to be serialized.
          return body === undefined ? undefined : splitSource(latest, doc.suffix).joinRaw(body);
        })}
        onChange={markdown => onChange(doc.joinRaw(markdown))} />
    </div> : <SourceEditor source={source} onChange={onChange} />}
  </div>;
}

export function Difference({ mine, theirs }: { mine: string; theirs: string | null }) {
  const draft = mine.split("\n");
  const remote = theirs?.split("\n") ?? [];
  function lines(values: string[], other: string[]) {
    return values.map((line, i) => <div key={i}>{line === other[i] ? line || " " : <mark>{line || " "}</mark>}</div>);
  }
  return <div className="file-diff">
    <div>My draft<pre>{lines(draft, remote)}</pre></div>
    <div>GitHub<pre>{theirs === null ? "File deleted" : lines(remote, draft)}</pre></div>
  </div>;
}
