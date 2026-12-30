import { useState } from "react";

export function useApiNav(smooth = false) {
  const [menuOpen, setMenuOpen] = useState(false);
  function visitSection(event: React.MouseEvent<HTMLAnchorElement>, id: string) {
    event.preventDefault();
    setMenuOpen(false);
    // Wait for the collapsed menu to leave the document flow.
    requestAnimationFrame(() => {
      const target = document.getElementById(id);
      target?.querySelector<HTMLElement>("button, h2")?.focus({ preventScroll: true });
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      target?.scrollIntoView?.({ block: "start", behavior: reduce ? "instant" : smooth ? "smooth" : "auto" });
    });
  }
  return { menuOpen, setMenuOpen, visitSection };
}

export const apiNavStyles = `
  .tome-channel-nav { --nav-width: 200px; }
  .tome-api-nav {
    width: var(--nav-width, 184px);
    position: sticky;
    top: 16px;
    align-self: flex-start;
    max-height: calc(100dvh - 100px);
    overflow-y: auto;
  }
  .tome-api-nav > button { display: none }
  .tome-api-nav::before {
    content: attr(aria-label);
    display: block;
    margin-bottom: 12px;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    color: var(--txM);
  }
  @container (max-width: 667px) {
    .tome-api-nav { width: 100%; position: static; max-height: none }
    .tome-api-nav::before { display: none }
    .tome-api-nav > button {
      display: block;
      width: 100%;
      min-height: 44px;
      background: var(--sf);
      border: 1px solid var(--bd);
      border-radius: 4px;
      font: inherit;
      color: inherit;
    }
    .tome-api-nav > button::after { content: " ▾" }
    .tome-api-nav > button[aria-expanded=true]::after { content: " ▴" }
    .tome-api-nav > button[aria-expanded=false] + div { display: none }
    .tome-api-nav > div { max-height: 50dvh; overflow-y: auto }
    .tome-api-nav a { min-height: 44px }
  }
`;
