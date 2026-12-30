import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { MOBILE_MEDIA } from "./breakpoints.js";

async function readMarkdown(url: string) {
  const response = await fetch(url);
  if (!response.ok || response.headers.get("content-type")?.includes("text/html")) {
    throw new Error("Markdown unavailable");
  }
  return response.text();
}

async function copyMarkdown(url: string) {
  // Safari requires the clipboard operation to start during the click.
  if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
    const text = readMarkdown(url).then(value => new Blob([value], { type: "text/plain" }));
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]);
  } else {
    await navigator.clipboard.writeText(await readMarkdown(url));
  }
}

export function PageMenu({ urlPath, basePath }: { urlPath: string; basePath: string }) {
  const path = basePath.replace(/\/$/, "") + (urlPath === "/" ? "/index" : urlPath) + ".md";
  const [site, setSite] = useState<Location>();
  useEffect(() => setSite(window.location), []);
  const href = site ? new URL(path, site.origin).href : path;
  const local = site && /^(?:.*\.)?localhost$|^127\.|^0\.0\.0\.0$|^\[::1\]$/.test(site.hostname);
  const prompt = encodeURIComponent(`Read ${href} so I can ask questions about it.`);
  const links = [
    ["View as Markdown", href],
    ["Open in ChatGPT", `https://chatgpt.com/?hints=search&q=${prompt}`],
    ["Open in Claude", `https://claude.ai/new?q=${prompt}`],
  ];
  const [status, setStatus] = useState("");
  const [active, setActive] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const open = active !== null;

  useLayoutEffect(() => {
    if (active !== null) root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]')[active].focus();
  }, [active]);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setActive(null);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  useEffect(() => {
    if (!status || status === "Copying…") return;
    const timer = window.setTimeout(() => setStatus(""), 4000);
    return () => window.clearTimeout(timer);
  }, [status]);

  function close() {
    setActive(null);
    trigger.current?.focus();
  }

  async function copy() {
    if (status === "Copying…") return;
    setActive(null);
    setStatus("Copying…");
    try {
      await copyMarkdown(href);
      setStatus("Copied!");
    } catch {
      setStatus("Copy failed");
    }
  }

  return (
    <div data-pagefind-ignore="" className="tome-page-menu" ref={root}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setActive(null); }}
      onKeyDown={event => {
        if (event.target !== trigger.current && !(event.target as Element).closest('[role="menuitem"]')) return;
        const last = links.length - 1;
        switch (event.key) {
          case "ArrowDown": setActive(active === null || active === last ? 0 : active + 1); break;
          case "ArrowUp": setActive(!active ? last : active - 1); break;
          case "Home": if (!open) return; setActive(0); break;
          case "End": if (!open) return; setActive(last); break;
          case "Escape": if (!open) return; close(); break;
          case " ":
            if (!open) return;
            (event.target as HTMLElement).click();
            break;
          default: return;
        }
        event.preventDefault();
      }}>
      <button type="button" onClick={copy} aria-label="Copy page">
        {status || "Copy page"}
      </button>
      <button type="button" ref={trigger} aria-label="Page options" aria-haspopup="menu"
        aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setActive(open ? null : 0)}>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16">
          <path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      <span role="status" aria-atomic="true">{status}</span>
      {open && (
        <div role="menu" id={id} aria-label="Page options">
          {links.map(([label, href], i) => {
            const disabled = local && i > 0;
            return <a key={label} role="menuitem" tabIndex={-1} href={disabled ? undefined : href}
              target="_blank" rel="noopener noreferrer" aria-disabled={disabled || undefined}
              aria-describedby={disabled ? id + "-hint" : undefined}
              onClick={disabled ? undefined : close}>{label}</a>;
          })}
          {local && <small id={id + "-hint"}>ChatGPT and Claude can’t reach localhost. Copy the page and paste it into your chat.</small>}
        </div>
      )}
    </div>
  );
}

export const pageMenuStyles = `
.tome-page-menu { position: relative; margin-inline-start: auto; display: flex; border: 1px solid var(--bd); border-radius: var(--radius, 4px); font-size: 13px; background: var(--sf); }
.tome-page-menu :is(a, button) { font: inherit; color: var(--tx2); display: flex; align-items: center; padding: 0 12px; min-height: 34px; text-decoration: none; background: none; border: 0; cursor: pointer; touch-action: manipulation; }
.tome-page-menu button { justify-content: center; min-width: 106px; }
.tome-page-menu button + button { min-width: 34px; padding: 0; border-inline-start: 1px solid var(--bd); }
.tome-page-menu [role=status] { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.tome-page-menu [role=menu] { position: absolute; z-index: 10; inset-inline-end: 0; top: calc(100% + 4px); width: 204px; padding: 4px; border-radius: var(--radius, 6px); background: var(--sf); border: 1px solid var(--bd); box-shadow: 0 6px 20px rgba(0,0,0,.12); }
.tome-page-menu [aria-disabled] { color: var(--txM); cursor: default; }
.tome-page-menu small { display: block; border-top: 1px solid var(--bd); padding: 10px 12px; color: var(--tx2); font-size: 12px; line-height: 1.5; }
.tome-page-menu :focus-visible { outline: 2px solid var(--tx); outline-offset: -2px; }
@media (hover:hover) and (pointer:fine) { .tome-page-menu :is(button,a[href]):hover { background: var(--sfH); } }
@media ${MOBILE_MEDIA}, (pointer: coarse) {
  .tome-page-menu :is(a, button) { min-height: 44px; }
  .tome-page-menu button + button { min-width: 44px; }
}
`;
