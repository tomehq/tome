import React from "react";
import type { Source } from "./chat-client.js";

type AnswerProps = {
  answer: string;
  sources: Source[];
  onNavigate: (href: string) => void;
};

function sourceUrl(href: string) {
  try {
    const url = new URL(href, location.href);
    if (url.protocol === "https:" || url.protocol === "http:") return url;
  } catch { /* Keep malformed citations as text. */ }
}

export function ChatAnswer({ answer, sources, onNavigate }: AnswerProps) {
  const cited = new Map<number, Source>();

  function link(source: Source, label: string, key: number) {
    const url = sourceUrl(source.url);
    if (!url) return label;
    cited.set(source.number, source);
    return <a key={key} href={source.url} onClick={event => {
      if (url.origin !== location.origin || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onNavigate(url.pathname + url.search + url.hash);
    }}>{label}</a>;
  }

  function inline(text: string, bold = true): React.ReactNode {
    const parts = text.split(/(\x60[^\x60]*\x60?|\*\*[^*]+(?:\*\*|$)|\[\d+\](?!\())/g);
    return parts.map((part, i) => {
      if (i % 2 === 0) return part;
      if (part.startsWith("`")) return <code key={i}>{part.slice(1).replace(/`$/, "")}</code>;
      if (bold && part.startsWith("**")) {
        return <strong key={i}>{inline(part.slice(2).replace(/\*\*$/, ""), false)}</strong>;
      }
      const source = sources.find(s => part === "[" + s.number + "]");
      return source ? link(source, part, i) : part;
    });
  }

  const lines = answer.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  const list = /^\s*([-+*]|\d+\.)\s+/;
  const fence = /^\s*```/;
  let i = 0;
  while (i < lines.length) {
    const start = i;
    const line = lines[i++];
    if (!line.trim()) continue;
    if (fence.test(line)) {
      while (i < lines.length && !fence.test(lines[i])) i++;
      blocks.push(<pre key={start} dir="ltr"><code>{lines.slice(start + 1, i).join("\n")}</code></pre>);
      i++;
    } else if (list.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const List = ordered ? "ol" : "ul";
      while (list.test(lines[i]) && /^\s*\d/.test(lines[i]) === ordered) i++;
      blocks.push(<List key={start}>{lines.slice(start, i).map((item, j) =>
        <li key={j}>{inline(item.replace(list, ""))}</li>)}</List>);
    } else {
      while (lines[i]?.trim() && !fence.test(lines[i]) && !list.test(lines[i])) i++;
      blocks.push(<p key={start}>{inline(lines.slice(start, i).join("\n"))}</p>);
    }
  }

  return <div className="chat-answer">
    {blocks}
    {cited.size > 0 && <div className="chat-sources">
      <strong>Sources</strong>
      {Array.from(cited.values()).sort((a, b) => a.number - b.number).map(source => link(source,
        `[${source.number}] ${source.title}${source.heading ? " › " + source.heading : ""}`, source.number))}
    </div>}
  </div>;
}
