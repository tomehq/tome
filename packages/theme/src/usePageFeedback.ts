import { useCallback, useLayoutEffect, useRef, useState } from "react";

type Rating = "up" | "down";
type Status = "loading" | "ready" | "comment" | "sent";

export function usePageFeedback(pageId: string, config?: { enabled?: boolean; textInput?: boolean }) {
  const { enabled = true, textInput = false } = config ?? {};
  const [status, setStatus] = useState<Status>("loading");
  const pending = useRef<Rating | null>(null);
  const rated = useRef(new Set<string>());
  const commentInput = useRef<HTMLInputElement>(null);
  const key = `tome-feedback-${pageId}`;

  const send = useCallback((comment?: string) => {
    const rating = pending.current;
    if (!rating) return;
    // Visibility, pagehide and navigation can all fire for the same departure.
    pending.current = null;
    rated.current.add(pageId);
    setStatus("sent");
    try {
      localStorage.setItem(key, rating);
    } catch {
      // The in-memory set still remembers ratings while storage is blocked.
    }
    const tracker = (window as Window & {
      __tome?: { trackFeedback(pageId: string, rating: Rating, comment?: string): void };
    }).__tome;
    if (comment) tracker?.trackFeedback(pageId, rating, comment);
    else tracker?.trackFeedback(pageId, rating);
  }, [key, pageId]);

  useLayoutEffect(() => {
    if (!enabled) return;
    // Match the server's empty widget until hydration, then choose before paint.
    try {
      const stored = localStorage.getItem(key);
      if (stored === "up" || stored === "down") rated.current.add(pageId);
    } catch {
      // Storage may be blocked.
    }
    setStatus(rated.current.has(pageId) ? "sent" : "ready");

    if (!textInput) return;
    const leave = () => send();
    function visibilityChanged() {
      // Keep the form open for a reader who switches tabs while writing a comment.
      if (document.visibilityState === "hidden" && !commentInput.current?.value) leave();
    }
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", visibilityChanged);
      leave();
    };
  }, [enabled, key, pageId, send, textInput]);

  function rate(rating: Rating) {
    if (pending.current || rated.current.has(pageId)) return;
    pending.current = rating;
    if (textInput) setStatus("comment");
    else send();
  }

  return { status, rate, send, commentInput };
}
