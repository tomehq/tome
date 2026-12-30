import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AiChatProps } from "./AiChat.js";
import { ErrorBoundary } from "./ErrorBoundary.js";

// A remount after a failed import needs a fresh lazy loader.
function ChatSession(props: AiChatProps) {
  const [Chat] = useState(() => lazy(() => import("./AiChat.js")));
  return <Suspense fallback={null}><Chat {...props} /></Suspense>;
}

type Availability = { available: boolean; saved?: boolean; missingKey?: string };
const ttl = 3 * 60_000;
const cache = new Map<string, Availability & { expires: number }>();

function remember(endpoint: string, status: Availability) {
  if (!import.meta.env.DEV) cache.set(endpoint, { ...status, expires: Date.now() + ttl });
  return status;
}

async function check(endpoint: string): Promise<Availability | null> {
  const response = await fetch(endpoint, { headers: { Accept: "application/json" }, redirect: "error" });
  // A static host answers with its own 404 or HTML page. That is a lasting "no".
  if (response.status === 404) return { available: false };
  if (!response.ok) return null;
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type === "text/html") return { available: false };
  if (type !== "application/json") return null;
  const data = await response.json();
  if (typeof data?.available !== "boolean") return null;
  if (import.meta.env.DEV && !data.available && typeof data.missingKey === "string" && data.missingKey) {
    return { available: true, missingKey: data.missingKey };
  }
  return { available: data.available, saved: data.available && data.saved === true };
}

/** Checks again on each new page, at most once per cache period. */
export function useChat(enabled: boolean, basePath: string, pageId: string) {
  const endpoint = basePath.replace(/\/$/, "") + "/_tome/chat";
  const [status, setStatus] = useState<Availability>({ available: false });
  const [request, setRequest] = useState<{ question?: string } | null>();
  const pending = useRef<{ endpoint: string; result: ReturnType<typeof check> } | null>(null);
  useEffect(() => {
    if (!enabled || pending.current?.endpoint !== endpoint) pending.current = null;
    if (!enabled) return;
    let active = true;
    async function probe() {
      const cached = !import.meta.env.DEV && cache.get(endpoint);
      if (cached && cached.expires > Date.now()) return setStatus(cached);
      pending.current ??= { endpoint, result: check(endpoint).catch(() => null) };
      const current = pending.current;
      const result = await current.result;
      if (!active || current !== pending.current) return;
      pending.current = null;
      setStatus(result ? remember(endpoint, result) : { available: false });
    }
    if (document.readyState === "complete") probe();
    else window.addEventListener("load", probe);
    return () => {
      active = false;
      window.removeEventListener("load", probe);
    };
  }, [enabled, endpoint, pageId]);

  return {
    // Keep an open conversation visible until the reader closes it.
    endpoint, available: enabled && (status.available || !!request), saved: status.saved, missingKey: status.missingKey, request,
    unavailable: () => {
      // A failed question takes precedence over a check already in flight.
      pending.current = null;
      setStatus(remember(endpoint, { available: false }));
    },
    show: (question?: string) => setRequest({ question }),
    close: () => setRequest(null),
  };
}

type LauncherProps = Pick<AiChatProps, "mobile" | "version" | "locale" | "onNavigate" | "onSearch"> & {
  chat: ReturnType<typeof useChat>;
};

export function ChatLauncher({ chat, ...props }: LauncherProps) {
  const button = useRef<HTMLButtonElement>(null);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    if (chat.request) setFailed(false);
    if (chat.request === null) {
      button.current?.focus({ preventScroll: true });
    }
  }, [chat.request]);

  return <>
    <button ref={button} type="button" data-testid="ai-chat-button" aria-haspopup="dialog"
      hidden={!!chat.request} onClick={() => chat.show()}
      style={{ position: "fixed", insetInlineEnd: "calc(20px + var(--tome-safe-edge, 0px))", bottom: "calc(20px + env(safe-area-inset-bottom))",
        zIndex: 190, minHeight: 44, padding: "0 18px", background: "var(--tx)", color: "var(--bg)",
        border: 0, borderRadius: 24, font: "inherit", fontSize: 14, fontWeight: 600,
        boxShadow: "0 4px 16px #0002", cursor: "pointer", touchAction: "manipulation" }}>
      Ask AI
    </button>
    {failed && !chat.request ? (
      <span role="alert" style={{
        position: "fixed", insetInlineEnd: "calc(20px + var(--tome-safe-edge, 0px))", bottom: "calc(72px + env(safe-area-inset-bottom))",
        background: "var(--sf)", padding: 8, zIndex: 190,
      }}>Chat couldn’t open. Try again.</span>
    ) : chat.request !== undefined && (
      <ErrorBoundary fallback={null} onError={() => { setFailed(true); chat.close(); }}>
        <ChatSession {...props} onUnavailable={chat.unavailable} endpoint={chat.endpoint} saved={chat.saved} missingKey={chat.missingKey} request={chat.request} onClose={chat.close} />
      </ErrorBoundary>
    )}
  </>;
}
