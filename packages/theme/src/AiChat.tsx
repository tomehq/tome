import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { limit, streamChat, type ChatScope, type Exchange } from "./chat-client.js";
import { ChatAnswer } from "./ChatAnswer.js";
import { chatStyles } from "./chat-styles.js";

export interface AiChatProps extends ChatScope {
  request: { question?: string } | null;
  missingKey?: string;
  saved?: boolean;
  mobile: boolean;
  onNavigate: (href: string) => void;
  onSearch: (question: string) => void;
  onClose: () => void;
}

function CopyAnswer({ text }: { text: string }) {
  const [label, setLabel] = useState("Copy answer");
  useEffect(() => {
    if (label === "Copy answer") return;
    const timer = setTimeout(() => setLabel("Copy answer"), 2000);
    return () => clearTimeout(timer);
  }, [label]);
  return <button type="button" aria-live="polite" onClick={async () => {
    try {
      await navigator.clipboard.writeText(text);
      setLabel("Copied");
    } catch {
      setLabel("Couldn’t copy");
    }
  }}>{label}</button>;
}

function ChatTurn({ turn, retry, onNavigate, onSearch }: {
  turn: Exchange;
  retry?: () => void;
  onNavigate: AiChatProps["onNavigate"];
  onSearch: AiChatProps["onSearch"];
}) {
  const { question, answer, state, sources } = turn;
  return <article>
    <p className="chat-question" dir="auto">{question}</p>
    {answer && <ChatAnswer answer={answer} sources={sources} onNavigate={onNavigate} />}
    {state === "waiting" && <p>Looking through the docs…</p>}
    {state === "stopped" && <p>Stopped</p>}
    {state === "no_answer" && <>
      <p>I couldn't find that in these docs.</p>
      <button onClick={() => onSearch(question)}>Search docs</button>
    </>}
    {state === "error" && <>
      <p>{turn.error}</p>
      {retry && <button onClick={retry}>Try again</button>}
    </>}
    {answer && state !== "streaming" && <CopyAnswer text={answer} />}
  </article>;
}

function announcement(turn?: Exchange) {
  switch (turn?.state) {
    case "waiting": return "Looking through the docs…";
    case "streaming": return "Answer in progress";
    case "stopped": return "Stopped";
    case "no_answer": return "I couldn't find that in these docs.";
    case "error": return turn.error;
    case "done": return turn.answer;
  }
}

export function AiChat(props: AiChatProps) {
  const { mobile, request, missingKey, onClose } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const followedTop = useRef<number | null>(0);
  const active = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState("");
  const [turns, setTurns] = useState<Exchange[]>([]);
  const last = turns.at(-1);
  const busy = last?.state === "waiting" || last?.state === "streaming";
  const count = Array.from(draft).length;

  useLayoutEffect(() => {
    if (!request) return;
    const panel = dialog.current!;
    if (mobile) panel.showModal();
    else panel.show();
    input.current?.focus({ preventScroll: true });
    const viewport = mobile && window.visualViewport;
    function fit() {
      if (!viewport) return;
      panel.style.height = viewport.height + "px";
      panel.style.top = viewport.offsetTop + "px";
    }
    if (viewport) {
      fit();
      viewport.addEventListener("resize", fit);
      viewport.addEventListener("scroll", fit);
    }
    return () => {
      panel.close();
      if (viewport) {
        viewport.removeEventListener("resize", fit);
        viewport.removeEventListener("scroll", fit);
        panel.style.height = panel.style.top = "";
      }
    };
  }, [request, mobile]);

  useLayoutEffect(() => {
    const list = log.current;
    if (!request || !list || followedTop.current === null) return;
    // A chunk can arrive after the reader moves but before the scroll event.
    if (list.scrollTop < followedTop.current - 1) return;
    list.scrollTop = list.scrollHeight;
    followedTop.current = list.scrollTop;
  }, [request, turns]);

  useEffect(() => () => active.current?.abort(), []);

  function send(value: string, retry = false) {
    const question = value.trim();
    if (!question || missingKey) return;
    if (Array.from(value).length > limit || active.current) {
      setDraft(value);
      return;
    }
    const history = retry ? turns.slice(0, -1) : turns;
    const controller = new AbortController();
    active.current = controller;
    followedTop.current = 0;
    setDraft("");
    input.current?.focus();
    void streamChat(props, question, history.at(-1), controller.signal, turn => {
      if (controller.signal.aborted) return;
      setTurns([...history, turn]);
      if (turn.state !== "waiting" && turn.state !== "streaming") active.current = null;
    });
  }

  // Search supplies a one-shot question. Opening the launcher alone never sends.
  useEffect(() => {
    let cancelled = false;
    if (request?.question) {
      queueMicrotask(() => { if (!cancelled) send(request.question!); });
    }
    return () => { cancelled = true; };
  }, [request]);

  function stop() {
    active.current?.abort();
    active.current = null;
    if (busy) setTurns(turns => [...turns.slice(0, -1), { ...turns.at(-1)!, state: "stopped" }]);
    input.current?.focus();
  }

  return <dialog ref={dialog} className="tome-chat" aria-label="Ask AI"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.preventDefault();
        onClose();
      }
    }}>
    <style dangerouslySetInnerHTML={{ __html: chatStyles }} />
    <header>
      <strong>Ask AI</strong>
      {!!turns.length && <button onClick={() => { stop(); setTurns([]); setDraft(""); }}>New chat</button>}
      <button onClick={onClose} aria-label="Close chat" className="chat-close">×</button>
    </header>
    <div className="chat-log" ref={log} tabIndex={0} aria-label="Conversation" role="region"
      onScroll={event => {
        const list = event.currentTarget;
        const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 2;
        followedTop.current = atBottom ? list.scrollTop : null;
      }}>
      {missingKey ? <div className="chat-welcome">
        <strong>Set up chat</strong>
        <p>Set <code>{missingKey}</code> to your provider key in the server environment, then restart <code>tome dev</code>.</p>
      </div> : !turns.length && <div className="chat-welcome">
        <strong>What would you like to know?</strong>
        <p>Ask a question about these docs.</p>
      </div>}
      {turns.map((turn, i) => <ChatTurn key={i} turn={turn}
        retry={turn === last ? () => send(turn.question, true) : undefined}
        onNavigate={href => { if (mobile) onClose(); props.onNavigate(href); }}
        onSearch={question => { onClose(); props.onSearch(question); }}
      />)}
    </div>
    <div role="status" className="chat-status" aria-atomic="true">{announcement(last)}</div>
    {!missingKey && <footer>
      <form onSubmit={event => {
        event.preventDefault();
        if (!busy) send(draft);
      }}>
        <textarea ref={input} rows={2} aria-label="Ask a question" placeholder="Ask a question…"
          dir="auto" value={draft} onChange={event => setDraft(event.target.value)}
          aria-invalid={count > limit} aria-describedby={count >= 1800 ? "chat-limit" : undefined}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            event.preventDefault();
            if (!busy && !event.repeat) send(draft);
          }} />
        {busy ? <button key="stop" type="button" onClick={stop}>Stop</button> :
          <button key="send" type="submit" disabled={!draft.trim() || count > limit}>Send</button>}
      </form>
      {count >= 1800 && <div id="chat-limit" role="status">
        {count > limit && "Question too long. "}{count.toLocaleString()} / 2,000
      </div>}
      <small>AI answers can be wrong. Check the sources.{props.saved && " Questions are saved for the site owner."}</small>
    </footer>}
  </dialog>;
}

export default AiChat;
