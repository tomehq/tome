import { MOBILE_BREAKPOINT, MOBILE_MEDIA } from "./breakpoints.js";
import { THEME_PRESETS } from "./presets.js";

const darkColors = [...Object.keys(THEME_PRESETS.amber.dark), "acF"]
  .map(key => `--${key}:var(--dark-${key}) !important;`).join("");

const darkStatus = `
  --tome-red: #f87171; --tome-amber: #fbbf24; --tome-green: #4ade80;
  --tome-blue: #7ab0ff; --tome-violet: #b7a0fb; --tome-orange: #fb923c; --tome-gray: #a1a1aa;
`;

export const readerStyles = `
html {
  color-scheme: light;
  --tome-red: #b01919; --tome-amber: #854d0e; --tome-green: #166534;
  --tome-blue: #1d4ed8; --tome-violet: #6d28d9; --tome-orange: #9a3412; --tome-gray: #4b5563;
}
html.dark { color-scheme: dark; ${darkStatus} }
/* The project's reset determines whether the article width includes its padding. */
:where(.tome-grain, .tome-grain *):not(:where(main)) { box-sizing: border-box; }
:where(.tome-grain) :where(h1,h2,h3,h4,p,ul,ol,blockquote,pre) { margin: 0; }
:where(.tome-grain) :where(button) { padding: 0; }
html.dark .tome-grain { ${darkColors} }
.tome-logo { max-width: 100%; height: 28px; object-fit: contain; }
.tome-logo-dark, html.dark .tome-logo-light { display: none; }
html.dark .tome-logo-dark { display: block; }
.tome-vote {
  display: grid; place-items: center; padding: 4px 10px; cursor: pointer;
  background: none; border: 1px solid var(--bd); border-radius: var(--radius, 2px); color: var(--txM);
}
html.tome-dismissed .tome-banner { display: none !important; }
.tome-grain {
  --tome-safe-edge: max(env(safe-area-inset-left), env(safe-area-inset-right));
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
}
.tome-mobile-menu, .tome-search {
  padding-left: env(safe-area-inset-left) !important;
  padding-right: env(safe-area-inset-right) !important;
}
.tome-mobile-menu { padding-top: env(safe-area-inset-top); }
.tome-search { padding-bottom: env(safe-area-inset-bottom) !important; }
.tome-zoom {
  position: fixed; inset: 0; margin: 0; padding: env(safe-area-inset-top) var(--tome-safe-edge) env(safe-area-inset-bottom);
  width: 100%; height: 100dvh; max-width: none; max-height: none;
  border: 0; background: transparent; cursor: zoom-out;
}
.tome-zoom::backdrop { background: rgba(0,0,0,.7); backdrop-filter: blur(8px); }
.tome-zoom button {
  display: block; margin-inline-start: auto; width: 44px; height: 44px; font-size: 24px;
  color: white; background: transparent; border: 0; cursor: pointer;
}
.tome-zoom > div { display: flex; height: calc(100% - 44px); overflow: auto; overscroll-behavior: contain; }
.tome-zoom img { flex: none; margin: auto; max-width: 90vw; max-height: 100%; object-fit: contain; border-radius: 4px; }
@media (pointer: coarse) {
  .tome-zoom img { max-width: 200vw; max-height: none; }
  .tome-header button { align-items: center; justify-content: center; }
  .tome-banner button, .tome-header button, [data-testid="feedback-widget"] button, [data-testid="edit-page-link"] a {
    min-width: 44px; min-height: 44px; flex-shrink: 0;
  }
  [data-testid="feedback-widget"] form { flex-wrap: wrap; }
  [data-testid="feedback-widget"] input { flex-basis: 160px !important; min-height: 44px; }
}
@media (prefers-reduced-motion: reduce) {
  .tome-grain *, .tome-grain *::before, .tome-grain *::after {
    transition: none !important; animation: none !important; scroll-behavior: auto !important;
  }
}
.tome-nav-item {
  display: flex; align-items: center; gap: 10px; padding: 7px 14px;
  color: var(--tx2); font-size: 13px; text-decoration: none;
  border-inline-start: 2px solid transparent;
}
.tome-nav-item[aria-current] { color: var(--ac); font-weight: 500; border-color: currentColor; }
@media (hover: hover) and (pointer: fine) {
  .tome-top-link:hover, [data-testid="edit-page-link"] a:hover { color: var(--ac) !important; }
  .tome-social-link:hover { color: var(--tx) !important; }
  .tome-pagination a:hover { border-color: var(--ac) !important; box-shadow: 0 4px 16px rgba(0,0,0,.1) !important; }
  .tome-nav-item:hover { background: var(--sfH); }
}
.tome-layout main { overflow-wrap: anywhere; }
.tome-layout :is(pre,table) { overflow-wrap: normal; }
.tome-nav-jump, .tome-static { display: none; }
@media (min-width: ${MOBILE_BREAKPOINT}px) {
  .tome-mobile-title, .tome-mobile-theme { display: none !important; }
}
@media (max-width: 1100px) {
  [data-testid="toc-sidebar"] { display: none !important; }
}
@media ${MOBILE_MEDIA} {
  .tome-layout > aside, .tome-header > div { display: none !important; }
  .tome-header { gap: 8px !important; padding: 8px 12px !important; }
  .tome-header button { min-width: 44px; min-height: 44px; align-items: center; justify-content: center; }
  .tome-layout main { padding: 24px 16px 60px !important; max-width: 100% !important; }
  .tome-layout main h1 { font-size: 26px !important; }
  .tome-pagination { grid-template-columns: 1fr !important; }
}
@media (scripting: none) and (prefers-color-scheme: dark) {
  .tome-logo-light { display: none; }
  .tome-logo-dark { display: block; }
  html:has(.tome-grain[data-mode="auto"]) { color-scheme: dark; ${darkStatus} }
  .tome-grain[data-mode="auto"] { ${darkColors} }
  .tome-grain[data-mode="auto"] .shiki span { color: var(--shiki-dark) !important; }
}
@media (scripting: none) {
  html:has(.tome-grain[data-mode="dark"]) { color-scheme: dark; ${darkStatus} }
  .tome-grain[data-mode="dark"] { ${darkColors} }
  html, body, #tome-root, .tome-grain { height: auto !important; overflow: visible !important; }
  .tome-grain { min-height: 100dvh; }
  .tome-grain[data-mode="dark"] .shiki span { color: var(--shiki-dark) !important; }
  .tome-layout > div, .tome-scroller { overflow: visible !important; min-width: 0; }
  .tome-layout > aside { align-self: flex-start; position: sticky; top: 0; max-height: 100dvh; }
  .tome-grain button, .tome-js, .tome-page-menu, [data-testid="feedback-widget"] { display: none !important; }
  .tome-grain button.tome-label, .tome-grain aside nav button { display: flex !important; cursor: auto !important; pointer-events: none; }
  .tome-label span, .tome-grain aside nav button svg { display: none; }
  .tome-static { display: block !important; }
  .tome-static pre { overflow-x: auto; }
  .tome-static p { margin-block: 8px; }
  .tome-static p + pre { padding: 16px; background: var(--cdBg); }
  .tome-variants a { display: inline-block; padding: 12px; color: var(--ac); }
  [data-testid="tag-section"] > div > button { display: flex !important; cursor: auto !important; flex-wrap: wrap; pointer-events: none; }
  [data-testid="api-toc"], [data-testid="asyncapi-toc"] { display: none !important; }
  .tome-header { flex-wrap: wrap; }
  .tome-header > div { display: flex !important; flex-wrap: wrap; }
  .tome-content img { cursor: auto; }
}
@media (scripting: none) and ${MOBILE_MEDIA} {
  .tome-layout { flex-direction: column !important; }
  .tome-layout > aside {
    display: flex !important; width: 100% !important; order: 1; max-height: none; position: static;
  }
  .tome-nav-jump { display: block; padding: 12px; color: var(--ac); }
  .tome-nav-item { min-height: 44px; }
  .tome-header > div:first-of-type { display: none !important; }
}
`;
