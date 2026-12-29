import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { AiChatProps } from "./AiChat.js";

const Chat = lazy(() => import("./AiChat.js"));
type Availability = { available: boolean; missingKey?: string };
const ttl = 3 * 60_000;
const pending = new Map<string, Promise<Availability>>();

function remember(endpoint: string, status: Availability) {
  if (!import.meta.env.DEV) {
    const entry = JSON.stringify({ ...status, expires: Date.now() + ttl });
    try { sessionStorage.setItem("tome:chat:" + endpoint, entry); } catch { /* Private mode */ }
  }
  return status;
}

async function check(endpoint: string): Promise<Availability> {
  if (!import.meta.env.DEV) {
    try {
      const cached = JSON.parse(sessionStorage.getItem("tome:chat:" + endpoint) ?? "null");
      if (typeof cached?.available === "boolean" && cached.expires > Date.now() && cached.expires <= Date.now() + ttl) {
        return { available: cached.available };
      }
    } catch { /* Storage may be disabled or contain an older cache entry. */ }
  }

  const response = await fetch(endpoint, { headers: { Accept: "application/json" }, redirect: "error" });
  if (response.status >= 500) throw new Error("Chat check failed");
  // A static host answers with its own 404 or HTML page. That is a lasting "no".
  const json = response.ok && response.headers.get("content-type")?.split(";")[0] === "application/json";
  const data = json ? await response.json() : null;
  const available = data?.available === true;
  if (import.meta.env.DEV && !available && typeof data?.missingKey === "string" && data.missingKey) {
    return { available: true, missingKey: data.missingKey };
  }
  return remember(endpoint, { available });
}

/** Checks again on each new page, at most once per cache period. */
export function useChat(enabled: boolean, basePath: string, pageId: string) {
  const endpoint = basePath.replace(/\/$/, "") + "/_tome/chat";
  const [status, setStatus] = useState<Availability>({ available: false });
  const [request, setRequest] = useState<{ question?: string } | null>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    function probe() {
      if (!pending.has(endpoint)) {
        pending.set(endpoint, check(endpoint).catch(() => ({ available: false }))
          .finally(() => pending.delete(endpoint)));
      }
      void pending.get(endpoint)!.then(result => { if (active) setStatus(result); });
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
    endpoint, available: enabled && (status.available || !!request), missingKey: status.missingKey, request,
    unavailable: () => setStatus(remember(endpoint, { available: false })),
    show: (question?: string) => setRequest({ question }),
    close: () => setRequest(null),
  };
}

type LauncherProps = Pick<AiChatProps, "mobile" | "version" | "locale" | "onNavigate" | "onSearch"> & {
  chat: ReturnType<typeof useChat>;
};

export function ChatLauncher({ chat, ...props }: LauncherProps) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (chat.request === null) button.current?.focus({ preventScroll: true });
  }, [chat.request]);

  return <>
    <button ref={button} type="button" data-testid="ai-chat-button" aria-haspopup="dialog"
      hidden={!!chat.request} onClick={() => chat.show()}
      style={{ position: "fixed", insetInlineEnd: 20, bottom: "calc(20px + env(safe-area-inset-bottom))",
        zIndex: 190, minHeight: 44, padding: "0 18px", background: "var(--tx)", color: "var(--bg)",
        border: 0, borderRadius: 24, font: "inherit", fontSize: 14, fontWeight: 600,
        boxShadow: "0 4px 16px #0002", cursor: "pointer", touchAction: "manipulation" }}>
      Ask AI
    </button>
    {chat.request !== undefined && <Suspense fallback={null}>
      <Chat {...props} onUnavailable={chat.unavailable} endpoint={chat.endpoint} missingKey={chat.missingKey} request={chat.request} onClose={chat.close} />
    </Suspense>}
  </>;
}
