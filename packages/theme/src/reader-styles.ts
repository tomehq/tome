import { MOBILE_BREAKPOINT, MOBILE_MEDIA } from "./breakpoints.js";
import { THEME_PRESETS } from "./presets.js";

const darkColors = Object.keys(THEME_PRESETS.amber.dark)
  .map(key => `--${key}:var(--dark-${key}) !important;`).join("");

export const readerStyles = `
/* The project's reset determines whether the article width includes its padding. */
:where(.tome-grain, .tome-grain *):not(:where(main)) { box-sizing: border-box; }
:where(.tome-grain) :where(h1,h2,h3,h4,p,ul,ol,blockquote,pre) { margin: 0; }
:where(.tome-grain) :where(button) { padding: 0; }
html.dark .tome-grain { ${darkColors} }
html.tome-dismissed .tome-banner { display: none !important; }
.tome-nav-item {
  display: flex; align-items: center; gap: 10px; padding: 7px 14px;
  color: var(--tx2); font-size: 13px; text-decoration: none;
  border-inline-start: 2px solid transparent;
}
.tome-nav-item[aria-current] { color: var(--ac); font-weight: 500; border-color: currentColor; }
@media (hover: hover) and (pointer: fine) {
  .tome-nav-item:hover { background: var(--sfH); }
}
.tome-layout main { overflow-wrap: anywhere; }
.tome-layout :is(pre,code,table) { overflow-wrap: normal; }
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
  .tome-grain[data-mode="auto"] { ${darkColors} }
  .tome-grain[data-mode="auto"] .shiki span { color: var(--shiki-dark) !important; }
}
@media (scripting: none) {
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
