// Tome landing page with document and full-page slider layouts.
import React, { useState, useEffect, useRef, useLayoutEffect } from "react";

// ── Icons ───────────────────────────────────────────────

const GitHubIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z" />
  </svg>
);

const CheckIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.5">
    <circle cx="12" cy="12" r="10" fill="var(--accentFaint)" stroke="none" />
    <path d="M8 12.5L11 15.5L16 9.5" />
  </svg>
);

const CheckIconWhite = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.8)" strokeWidth="2.5">
    <circle cx="12" cy="12" r="10" fill="rgba(255,255,255,0.15)" stroke="none" />
    <path d="M8 12.5L11 15.5L16 9.5" />
  </svg>
);

const CiCdIcon = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.5">
    <path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
  </svg>
);

const GlobeIcon = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
    <circle cx="12" cy="12" r="10" />
    <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
  </svg>
);

const SearchIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
    <circle cx="11" cy="11" r="8" />
    <path d="M21 21l-4.35-4.35" />
  </svg>
);

// ── Config code example ─────────────────────────────────

const CONFIG_CODE = `export default {
  name: "My Docs",
  theme: {
    accent: "#8b3a2f",
    preset: "editorial",
  },
  navigation: [
    {
      group: "Overview",
      pages: ["index"],
    },
  ],
  search: { provider: "local" },
};`;

const MoonIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
  </svg>
);

const SunIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
    <circle cx="12" cy="12" r="5" />
    <line x1="12" y1="1" x2="12" y2="3" /><line x1="12" y1="21" x2="12" y2="23" />
    <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" /><line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
    <line x1="1" y1="12" x2="3" y2="12" /><line x1="21" y1="12" x2="23" y2="12" />
    <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" /><line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
  </svg>
);

// ── Liquid border ring component ─────────────────────────
// Wrapper that shows a spinning gradient border on hover

function LiquidRing({ children, bg, radius, onAccent, lift }: {
  children: React.ReactNode;
  bg: string;
  radius: number;
  onAccent?: boolean;
  lift?: boolean;
}) {
  const ring = (
    <div className={onAccent ? "ring ring-accent" : "ring"} style={{ background: bg, borderRadius: radius + 2 }}>
      <div style={{ position: "relative", height: "100%", borderRadius: radius, overflow: "hidden", background: bg }}>
        {children}
      </div>
    </div>
  );
  return lift ? <div className="lift">{ring}</div> : ring;
}

// ── Theme tokens ────────────────────────────────────────

const THEMES = {
  light: {
    "--bgAlt": "#edeae4", "--sf": "#ffffff",
    "--bd": "#ddd9d0", "--bdLight": "#e8e4dc",
    "--tx": "#1a1716", "--tx2": "#4a443e", "--txM": "#696360",
    "--accent": "#8b3a2f", "--accentSurface": "#8b3a2f",
    "--accentFaint": "rgba(139,58,47,0.08)", "--accentGlow": "rgba(139,58,47,0.25)",
    "--hdBg": "rgba(245,242,237,0.92)",
    "--shadowColor": "rgba(0,0,0,0.18)",
    "--shadowFloat": "0 8px 32px rgba(0,0,0,0.14), 0 3px 12px rgba(0,0,0,0.1), 0 0 1px rgba(0,0,0,0.12)",
    "--shadowFloatHover": "0 20px 60px rgba(0,0,0,0.22), 0 8px 28px rgba(0,0,0,0.14), 0 0 1px rgba(0,0,0,0.12)",
  },
  dark: {
    "--bgAlt": "#0e1333", "--sf": "#0e1333",
    "--bd": "#1a2050", "--bdLight": "#252d66",
    "--tx": "#e8e6f0", "--tx2": "#b5b1c8", "--txM": "#9490ae",
    "--accent": "#ff6b4a", "--accentSurface": "#ac351b",
    "--accentFaint": "rgba(255,107,74,0.1)", "--accentGlow": "rgba(255,107,74,0.3)",
    "--hdBg": "rgba(8,12,31,0.92)",
    "--shadowColor": "rgba(0,0,0,0.4)",
    "--shadowFloat": "0 8px 32px rgba(0,0,0,0.5), 0 3px 12px rgba(0,0,0,0.35), 0 0 1px rgba(0,0,0,0.4)",
    "--shadowFloatHover": "0 20px 60px rgba(0,0,0,0.6), 0 8px 28px rgba(0,0,0,0.4), 0 0 1px rgba(0,0,0,0.5)",
  },
} as const;

// ── Section transition controller ───────────────────────

const DOMAINS = ["ch4p.tome.center", "docs.yourcompany.com", "api.yourcompany.com", "help.yourcompany.com"];
const SECTIONS = ["Overview", "Features", "Configuration", "Get started"];
const FINE_POINTER = "(hover: hover) and (pointer: fine)";
// Below 940px the mock's guide descriptions wrap. Allow room for a scrollbar.
const TWO_COLUMNS = 960;
const SLIDE_PADDING = 16;
const TRANSITION_MS = 650;
const WHEEL_IDLE_MS = 300;

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

function useSectionNav() {
  const main = useRef<HTMLElement>(null);
  const [slider, setSlider] = useState(false);
  const [current, setCurrent] = useState(0);
  // Enable transitions only after a navigation, so slides never crossfade on layout changes.
  const [navigated, setNavigated] = useState(false);
  const wheelBlockedUntil = useRef(0);

  useLayoutEffect(() => {
    // Keep the same wheel pacing when reduced motion skips the slide animation.
    wheelBlockedUntil.current = slider && navigated ? performance.now() + TRANSITION_MS : 0;
  }, [slider, navigated, current]);

  useLayoutEffect(() => {
    if (!slider && current > 0) main.current!.children[current].scrollIntoView?.();
  }, [slider, current]);

  useLayoutEffect(() => {
    const media = window.matchMedia?.(`${FINE_POINTER} and (min-width: ${TWO_COLUMNS}px)`);
    if (!media || !window.ResizeObserver) return;
    const sections = Array.from(main.current!.querySelectorAll("section"));
    const nav = document.querySelector(".landing-nav")!;
    const content = sections.map(section => section.firstElementChild as HTMLElement);

    // Capture the reading position before a resize reflows the document.
    let reading = 0;
    const remember = () => {
      const index = sections.findIndex(el => el.getBoundingClientRect().bottom > window.innerHeight / 2);
      reading = Math.max(0, index);
    };
    if (!slider) {
      remember();
      window.addEventListener("scroll", remember);
    }

    // The natural content boxes keep the same width in both modes.
    const measure = () => {
      const tallest = Math.max(...content.map(el => el.offsetHeight));
      const fits = media.matches && tallest + nav.clientHeight + 2 * SLIDE_PADDING <= window.innerHeight;
      if (fits === slider) return;
      if (fits) {
        window.removeEventListener("scroll", remember);
        setCurrent(reading);
      }
      setNavigated(false);
      setSlider(fits);
    };
    measure();
    const observer = new ResizeObserver(measure);
    [nav, ...content].forEach(el => observer.observe(el));
    media.addEventListener("change", measure);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", measure);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", remember);
    };
  }, [slider]);

  const goTo = (index: number) => {
    if (index < 0 || index >= SECTIONS.length || index === current) return;
    setNavigated(true);
    setCurrent(index);
  };

  useEffect(() => {
    if (!slider) return;
    let accumulated = 0;
    let lastWheel = 0;
    let moved = false;
    let startY: number | undefined;
    const step = (delta: number) => {
      setNavigated(true);
      setCurrent(index => Math.max(0, Math.min(SECTIONS.length - 1, index + delta)));
    };
    // Count even ignored events so slow notches and a fling's tail stay in one gesture.
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || !e.deltaY) return;
      e.preventDefault();
      if (e.timeStamp - lastWheel > WHEEL_IDLE_MS) {
        accumulated = 0;
        moved = false;
      }
      lastWheel = e.timeStamp;
      if (e.timeStamp < wheelBlockedUntil.current) moved = true;
      if (moved) return;
      accumulated += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1);
      if (Math.abs(accumulated) > 80) {
        step(Math.sign(accumulated));
        moved = true;
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.target instanceof Element) {
        if (e.target.closest("input,textarea,select,[contenteditable]")) return;
        if (e.key === " " && e.target.closest("a,button")) return;
      }
      if (["ArrowDown", " ", "PageDown"].includes(e.key)) step(1);
      else if (["ArrowUp", "PageUp"].includes(e.key)) step(-1);
      else return;
      e.preventDefault();
    };
    const onTouchStart = (e: TouchEvent) => {
      startY = e.touches.length === 1 ? e.touches[0].clientY : undefined;
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (startY === undefined) return;
      const distance = startY - e.changedTouches[0].clientY;
      startY = undefined;
      if (Math.abs(distance) > 50) step(Math.sign(distance));
    };

    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, [slider]);

  return { main, slider, current, navigated, goTo };
}

// ── CSS ─────────────────────────────────────────────────

const CSS = `
*,*::before,*::after { box-sizing:border-box; margin:0; padding:0 }
html {
  --sans:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;
  --serif:"Cormorant Garamond",Georgia,"Times New Roman",serif;
  --mono:"Fira Code",ui-monospace,Menlo,Consolas,monospace;
  --label:.6875rem; --small:.75rem; --caption:.8125rem; --dense:.875rem; --body:1rem;
  --title:1.25rem; --logo:1.5rem;
  --display:clamp(2.5rem,5vw,4rem); --heading:clamp(2rem,4vw,2.625rem); --cta-title:clamp(2rem,5vw,3rem);
  --gutter:clamp(16px,5vw,56px);
  --header:calc(68px + env(safe-area-inset-top));
  font:var(--body)/1.55 var(--sans);
  font-synthesis:none;
  -webkit-font-smoothing:antialiased; -moz-osx-font-smoothing:grayscale;
  -webkit-text-size-adjust:100%; text-size-adjust:100%;
  scroll-padding-top:var(--header);
}
h1,h2,h3 { text-wrap:balance }
h1,h2 { font:italic 400 var(--heading)/1.15 var(--serif); letter-spacing:-.01em }
h1 { font-size:var(--display); line-height:1.08; font-style:normal }
h3 { font:600 var(--title)/1.35 var(--sans); letter-spacing:-.01em; margin-bottom:6px }
p { text-wrap:pretty; max-width:65ch }
svg { flex:none; display:block }
code { font:inherit }
.sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%) }
a,button {
  display:inline-flex; align-items:center; justify-content:center;
  min-height:44px; min-width:44px; font:inherit; text-decoration:none;
  background:none; border:none; cursor:pointer;
  -webkit-tap-highlight-color:transparent; touch-action:manipulation;
  -webkit-user-select:none; user-select:none;
  transition:transform 150ms ease-out,box-shadow 150ms ease-out,border-color 150ms ease-out;
}
:focus-visible { outline:2px solid var(--accent); outline-offset:3px }
.ring-accent :focus-visible { outline-color:white }
a:active,button:active { transform:scale(.96) }

.landing-nav {
  position:fixed; inset:0 0 auto; z-index:10;
  background:var(--hdBg); padding-top:env(safe-area-inset-top);
  height:var(--header); font-size:var(--dense);
}
.nav-inner,section {
  padding-left:max(var(--gutter),env(safe-area-inset-left));
  padding-right:max(var(--gutter),env(safe-area-inset-right));
}
.nav-inner {
  display:flex; align-items:center; gap:clamp(8px,2.5vw,28px);
  margin:auto; max-width:1200px; height:100%;
}
.nav-inner a { color:var(--tx2) }
.nav-inner .logo { color:var(--accent); font:italic 600 var(--logo)/1 var(--serif) }
.nav-inner .guide { color:var(--accent); text-decoration:underline; text-underline-offset:.25em }
.theme-toggle { margin-left:auto; color:var(--txM) }

section { padding-block:40px; display:grid; justify-items:center; grid-template-columns:minmax(0,1fr) }
section:first-child { min-height:100svh; padding-top:calc(var(--header) + 40px); align-items:center }
section:last-child { padding-bottom:calc(40px + env(safe-area-inset-bottom)) }
section > div { width:100%; max-width:1088px }
.slider { position:fixed; inset:0; overflow:hidden }
.slider .landing-nav { background:transparent }
.slider section {
  position:absolute; inset:var(--header) 0 0; align-items:center;
  min-height:0; padding-block:${SLIDE_PADDING}px;
}
.slider section[inert] { opacity:0; pointer-events:none }
.section-dots { position:fixed; right:6px; top:50%; transform:translateY(-50%); z-index:5 }
.dot { display:flex }
.dot::before {
  content:""; width:9px; height:9px; border:1.5px solid var(--txM); border-radius:50%;
}
.dot[aria-current]::before {
  background:var(--accent); border-color:var(--accent); box-shadow:0 0 8px var(--accentGlow);
}

.landing-hero-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:min(4vw,60px); align-items:center }
.buttons,.badges,footer div { display:flex; align-items:center; flex-wrap:wrap; gap:12px }
.buttons a {
  border-radius:6px; padding:12px clamp(16px,2vw,28px); font-weight:500;
  box-shadow:var(--shadowFloat); border:1px solid transparent;
}
.buttons a:first-child { font-weight:600 }
.btn-primary-landing { background:var(--accentSurface); color:white }
.buttons .btn-ghost-landing { background:var(--bg); color:var(--tx); border-color:var(--bd); gap:8px }
.btn-cta-white { background:white; color:var(--accentSurface) }
.buttons .btn-cta-outline { color:white; border-color:rgba(255,255,255,.6) }
.badges { gap:8px 20px; font-size:var(--caption); color:var(--tx2) }
.badges span { display:flex; align-items:center; gap:6px }
.mock { padding:clamp(14px,1.7vw,24px); font-size:var(--small); color:#4a443e; line-height:1.5 }
.mock-sidebar { flex:0 0 130px; border-right:1px solid #e8e4dc; padding-right:10px }
.features-grid { display:grid; grid-template-columns:minmax(0,1.2fr) minmax(0,.8fr); gap:16px }
.feature-card { padding:clamp(20px,2vw,28px); font-size:var(--dense) }
.feature-card > svg { margin-bottom:12px }
.feature-card p { color:var(--tx2) }
.ring-accent .feature-card { color:white }
.ring-accent p { color:rgba(255,255,255,.9) }
.chat { display:grid; grid-template-columns:1fr auto; align-items:center; column-gap:12px }
.chat-question {
  grid-column:2; grid-row:1/3; padding:7px 12px; border-radius:12px 12px 3px 12px;
  background:white; color:var(--accentSurface); font-weight:500;
}
.chat-answer,.chat-sources { grid-column:1/-1 }
.chat-answer { margin-top:12px; text-wrap:balance }
.chat-answer code { font:var(--caption)/1.5 var(--mono) }
.chat-answer code span { white-space:nowrap }
.chat-sources { display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; font-size:var(--caption) }
.chat-sources a {
  flex-grow:1; justify-content:flex-start; padding:4px 10px;
  border-radius:8px; background:rgba(0,0,0,.15); color:white;
  text-decoration:underline rgba(255,255,255,.5); text-underline-offset:.2em;
}
.domain {
  padding:10px; background:rgba(255,255,255,.12); border-radius:8px;
  font:var(--caption)/1.5 var(--mono); overflow-wrap:anywhere; display:grid;
}
.domain::before { content:"https://${DOMAINS[1]}|"; visibility:hidden; grid-area:1/1 }
.domain > span { grid-area:1/1; min-width:0 }
pre { white-space:pre-wrap; overflow-wrap:anywhere; padding:20px clamp(12px,3vw,24px); font:var(--caption)/1.6 var(--mono); color:var(--tx2) }
.copy { font:var(--small)/1.5 var(--mono); letter-spacing:.03em; color:var(--txM); min-width:7ch }
.cta { padding:clamp(40px,6vw,80px) clamp(18px,4vw,48px); text-align:center; color:white }
.cta h2 { font-size:var(--cta-title); margin-bottom:32px }
.cta .buttons,.cta .badges,footer div { justify-content:center }
.cta .badges { margin-top:24px; color:rgba(255,255,255,.85) }
footer { margin-top:24px; text-align:center; font-size:var(--caption); color:var(--txM) }
footer div { gap:clamp(12px,3vw,24px); margin-bottom:4px }
footer a { color:inherit }

@media (max-width:${TWO_COLUMNS - .02}px) {
  section > div { max-width:620px }
  .landing-hero-grid,.features-grid { grid-template-columns:minmax(0,1fr); gap:16px }
  .landing-hero-grid { gap:40px }
}
@media (max-width:600px) {
  .mock-sidebar { display:none }
  .chat { display:block }
  .chat-answer br { display:none }
  .chat-question { width:fit-content; margin:16px 0 0 auto }
  .cta .buttons,.cta .badges { flex-direction:column }
  .cta .buttons { align-items:stretch }
  .cta .badges { align-items:center }
  .badges { flex-direction:column; align-items:flex-start }
}
@media (max-width:400px) {
  .buttons { flex-direction:column; align-items:stretch }
  .domain { font-size:var(--small) }
}

/* The wrapper keeps a stable hover target and carries the scroll animation. */
.lift { min-width:0 }
.lift > .ring { height:100% }
.ring { min-width:0; position:relative; overflow:hidden; padding:2px; box-shadow:var(--shadowFloat) }
.ring::before {
  content:""; position:absolute; left:50%; top:50%; width:200%; aspect-ratio:1;
  transform:translate(-50%,-50%); opacity:0; pointer-events:none;
  background:conic-gradient(transparent 35%,#1a1a1a 42%,#777 50%,#1a1a1a 58%,transparent 65%);
}
.ring-accent::before { background:conic-gradient(transparent 35%,black 42%,white 50%,black 58%,transparent 65%) }
@keyframes liquidSpin { to { transform:translate(-50%,-50%) rotate(360deg) } }
@keyframes blink { 50% { opacity:0 } }
@keyframes arrive { from { opacity:0; transform:translateY(40px) scale(.96); filter:blur(6px) } }

@media ${FINE_POINTER} {
  :is(.lift:hover > .ring,.ring:hover)::before { opacity:1 }
  @media not (any-pointer:coarse) {
    .chat-sources a { min-height:30px }
  }
  .chat-sources a:hover { text-decoration-color:currentColor }
  .nav-inner a:hover,.theme-toggle:hover,footer a:hover,.copy:hover { color:var(--accent); text-decoration:underline; text-underline-offset:.25em }
  .dot:hover:not([aria-current])::before { border-color:var(--accent); background:var(--accentFaint) }
  .buttons a:hover { box-shadow:var(--shadowFloatHover) }
  .buttons .btn-ghost-landing:hover { border-color:var(--accent) }
  .buttons .btn-cta-outline:hover { border-color:white }
  @media (prefers-reduced-motion:no-preference) {
    .lift > .ring { transition:transform .5s cubic-bezier(.34,1.56,.64,1),box-shadow .4s ease }
    .lift:hover > .ring { transform:translateY(-4px); box-shadow:var(--shadowFloatHover) }
    .ring::before { transition:opacity 200ms ease-out }
    section:not([inert]) :is(.lift:hover > .ring,.ring:hover)::before { animation:liquidSpin 6s linear infinite }
    @supports (transition-behavior:allow-discrete) {
      section:not([inert]) .ring::before {
        display:none; animation:liquidSpin 6s linear infinite;
        transition:opacity 200ms ease-out,display 200ms allow-discrete;
      }
      section:not([inert]) :is(.lift:hover > .ring,.ring:hover)::before { display:block }
      @starting-style { :is(.lift:hover > .ring,.ring:hover)::before { opacity:0 } }
    }
    .buttons a:hover:not(:active) { transform:translateY(-2px) }
    .theme-toggle:hover:not(:active) { transform:rotate(15deg) }
  }
}
.buttons a:active { box-shadow:0 2px 8px var(--shadowColor) }
@media screen and (prefers-reduced-motion:no-preference) {
  .domain-cursor { animation:blink 1s step-end infinite }
  .slider section[inert] { transform:translateY(40px) scale(.96); filter:blur(6px) }
  .slider section.previous { transform:translateY(-40px) scale(.96) }
  .transitioning section { transition:opacity 450ms ease,transform ${TRANSITION_MS}ms cubic-bezier(.34,1.56,.64,1),filter 350ms ease }
  .transitioning section[inert] { transition-duration:250ms; transition-timing-function:ease }
  /* In document mode, scrolling drives the slider's motion. Without support, nothing moves. */
  @supports (animation-timeline:view()) {
    main:not(.slider main) :is(section:not(:first-child) > div > :not(.features-grid,footer),.features-grid > *):not(:focus-within) {
      animation:arrive linear both; animation-timeline:view(); animation-range:cover 0 cover min(28vh,320px);
    }
  }
}
@media (prefers-reduced-motion:reduce) {
  a,button { transition:none }
  a:active,button:active { transform:none; outline:2px solid currentColor; outline-offset:2px }
}
`;

// ── Nav ─────────────────────────────────────────────────

function Nav({ isDark, toggle }: { isDark: boolean; toggle: () => void }) {
  return (
    <nav className="landing-nav">
      <div className="nav-inner">
        <a className="logo" href="/">Tome.</a>
        <a className="guide" href="/docs">Guide</a>
        <a href="https://github.com/tomehq/tome">GitHub</a>
        <button className="theme-toggle" onClick={toggle} aria-label={isDark ? "Light mode" : "Dark mode"}>
          {isDark ? <SunIcon /> : <MoonIcon />}
        </button>
        <a href="/dashboard">Sign In</a>
      </div>
    </nav>
  );
}

function SectionDots({ current, goTo }: { current: number; goTo: (i: number) => void }) {
  return (
    <nav className="section-dots" aria-label="Sections">
      {SECTIONS.map((name, i) => (
        <button key={name} className="dot" onClick={() => goTo(i)}
          aria-label={name} aria-current={i === current ? "step" : undefined} />
      ))}
    </nav>
  );
}

// ── Hero ────────────────────────────────────────────────

function HeroContent() {
  return (
    <div className="landing-hero-grid">
      <div>
        <div
          style={{ fontSize: "var(--small)", fontWeight: 500, color: "var(--accent)", letterSpacing: ".06em", textTransform: "uppercase", marginBottom: 24 }}
        >
          Open-source docs platform
        </div>
        <h1 style={{ marginBottom: 18 }}>
          Beautiful docs,<br />
          <em style={{ color: "var(--accent)", fontWeight: 500 }}>zero friction.</em>
        </h1>
        <p style={{ fontSize: "var(--body)", color: "var(--tx2)", lineHeight: 1.6, maxWidth: 440, marginBottom: 32, fontWeight: 400 }}>
          Write in Markdown. Add React components when a page needs them. Search, theming, API references, and AI chat. All included, all open source.
        </p>
        <div className="buttons" style={{ marginBottom: 20 }}>
          <a className="btn-primary-landing" href="/dashboard">Get Started</a>
          <a className="btn-ghost-landing" href="https://github.com/tomehq/tome"><GitHubIcon /> Star on GitHub</a>
        </div>
        <div className="badges">
          <span><CheckIcon /> Optimized for Agents</span>
          <span><CheckIcon /> 10 theme presets included</span>
        </div>
      </div>
      <div role="img" aria-label="Tome documentation preview with an introduction and four guides">
        <LiquidRing radius={8} bg="#ffffff" lift>
          <div style={{ padding: "8px 14px", background: "#edeae4", display: "flex", alignItems: "center", gap: 6, borderBottom: "1px solid #ddd9d0" }}>
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#e74c3c" }} />
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#f39c12" }} />
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#27ae60" }} />
          </div>
          <div className="mock">
            <div style={{ display: "flex", gap: 16 }}>
              <div className="mock-sidebar">
                <div style={{ fontSize: "var(--label)", fontWeight: 600, color: "#696360", textTransform: "uppercase", letterSpacing: ".08em", marginBottom: 8 }}>Getting Started</div>
                <div style={{ fontSize: "var(--small)", marginBottom: 4, color: "#8b3a2f", fontWeight: 500 }}>Introduction</div>
                <div style={{ marginBottom: 4 }}>Quickstart</div>
                <div style={{ marginBottom: 4 }}>Installation</div>
                <div style={{ fontSize: "var(--label)", fontWeight: 600, color: "#696360", textTransform: "uppercase", letterSpacing: ".08em", marginTop: 14, marginBottom: 8 }}>Guides</div>
                <div style={{ marginBottom: 4 }}>Configuration</div>
                <div style={{ marginBottom: 4 }}>Components</div>
                <div>Theming</div>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: "var(--title)", fontWeight: 600, color: "#1a1716", marginBottom: 8, fontFamily: "var(--serif)", fontStyle: "italic" }}>Introduction</div>
                <p style={{ fontSize: "var(--small)", lineHeight: 1.6, color: "#4a443e", marginBottom: 14 }}>
                  Tome is an open-source documentation platform for Markdown and MDX. Beautiful docs without the $450/month price tag.
                </p>
                {/* Diataxis link cards */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 14 }}>
                  {[
                    { icon: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z", title: "Tutorials", desc: "Get started" },
                    { icon: "M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5", title: "Guides", desc: "How-to recipes" },
                    { icon: "M8 6l-6 6 6 6M16 6l6 6-6 6M14 3l-4 18", title: "Reference", desc: "CLI & config" },
                    { icon: "M9 18h6M10 22h4M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14", title: "Concepts", desc: "Architecture" },
                  ].map((c) => (
                    <div key={c.title} style={{ border: "1px solid #e8e4dc", borderRadius: 6, padding: "10px 8px", background: "#ffffff" }}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8b3a2f" strokeWidth="1.5" style={{ marginBottom: 4, display: "block" }}>
                        <path d={c.icon} />
                      </svg>
                      <div style={{ fontSize: "var(--small)", fontWeight: 600, color: "#1a1716", marginBottom: 2 }}>{c.title}</div>
                      <div style={{ fontSize: "var(--small)", color: "#696360" }}>{c.desc}</div>
                    </div>
                  ))}
                </div>
                <div style={{ fontSize: "var(--small)", fontWeight: 600, color: "#1a1716", marginBottom: 4 }}>What is Tome?</div>
                <p style={{ fontSize: "var(--small)", lineHeight: 1.6, color: "#4a443e", margin: 0 }}>
                  Tome transforms your Markdown and MDX files into stunning, fully-searchable documentation sites.
                </p>
              </div>
            </div>
          </div>
        </LiquidRing>
      </div>
    </div>
  );
}

// ── Domain typing animation ─────────────────────────────

function DomainAnimation({ active }: { active: boolean }) {
  const reducedMotion = useMedia("(prefers-reduced-motion: reduce)");
  const [text, setText] = useState(DOMAINS[0]);
  const animate = active && !reducedMotion;

  useEffect(() => {
    if (!animate) return;
    let index = 0;
    let length = DOMAINS[0].length;
    let typing = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const domain = DOMAINS[index];
      length += typing ? 1 : -1;
      setText(domain.slice(0, length));
      if (length === 0) {
        index = (index + 1) % DOMAINS.length;
        typing = true;
      } else if (length === domain.length) {
        typing = false;
      }
      timer = setTimeout(tick, length === domain.length ? 2000 : typing ? 100 : 40);
    };
    const restart = () => {
      clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(tick, 2000);
    };
    setText(DOMAINS[0]);
    restart();
    document.addEventListener("visibilitychange", restart);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", restart);
    };
  }, [animate]);

  return (
    <div className="domain" role="img" aria-label={DOMAINS.join(", ")}>
      <span aria-hidden="true">
        https://{animate ? text : DOMAINS[0]}{animate && <span className="domain-cursor">|</span>}
      </span>
    </div>
  );
}

// ── Features ────────────────────────────────────────────

function FeaturesContent({ active }: { active: boolean }) {
  return (
    <div>
      <h2 style={{ marginBottom: 28 }}>
        What’s inside
      </h2>
      <div className="features-grid">
        <LiquidRing lift radius={12} bg="var(--sf)">
          <div className="feature-card">
            <CiCdIcon />
            <h3>CI/CD Integration</h3>
            <p style={{ marginBottom: 16 }}>
              Deploy your docs with every commit. New projects include a GitHub Actions workflow with pull request previews. Other CI systems can run the CLI.
            </p>
            <div style={{ background: "var(--bgAlt)", borderRadius: 8, padding: 12, border: "1px solid var(--bdLight)", fontFamily: "var(--mono)", fontSize: "var(--small)", lineHeight: 1.6 }}>
              <div style={{ color: "var(--accent)", marginBottom: 2 }}><span style={{ color: "var(--txM)" }}># </span>deploy.yml</div>
              <div style={{ color: "var(--accent)" }}>- name: Deploy</div>
              <div style={{ color: "var(--tx2)", paddingLeft: 16 }}>run: npx tome deploy</div>
            </div>
          </div>
        </LiquidRing>
        <LiquidRing lift radius={12} bg="var(--accentSurface)" onAccent>
          <div className="feature-card">
            <GlobeIcon />
            <h3>Custom Domains</h3>
            <p style={{ marginBottom: 16 }}>Your brand, your identity. Fully managed SSL certificates on the Cloud and Team plans.</p>
            <DomainAnimation active={active} />
          </div>
        </LiquidRing>
        <LiquidRing lift radius={12} bg="var(--accentSurface)" onAccent>
          <div className="feature-card chat">
            <h3>AI Chat</h3>
            <p>Your docs answer. On the Cloud and Team plans.</p>
            <div className="chat-question">How do I add a channel?</div>
            <div className="chat-answer">
              Implement the <code>IChannel</code> interface for the new messaging surface&nbsp;[1].<br />
              {" "}… Test it with <code>ch4p doctor <span>--channel</span> <span>my-channel</span></code>&nbsp;[5].
            </div>
            <div className="chat-sources">
              <a href="https://ch4p.tome.center/add-channel#how-to-add-a-new-messaging-channel">[1] How to Add a New Messaging Channel</a>
              <a href="https://ch4p.tome.center/add-channel#step-8-test-the-channel">[5] Step 8: Test the Channel</a>
            </div>
          </div>
        </LiquidRing>
        <LiquidRing lift radius={12} bg="var(--sf)">
          <div className="feature-card">
            <h3>Full-Text Search</h3>
            <p style={{ marginBottom: 16 }}>Instant results from a search index built with your docs. It runs in the browser, so there is no server to manage.</p>
            <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 14px", background: "var(--bgAlt)", borderRadius: 8, border: "1px solid var(--bdLight)" }}>
              <SearchIcon />
              <span style={{ fontSize: "var(--caption)", color: "var(--txM)" }}>How to authenticate via JWT?</span>
            </div>
          </div>
        </LiquidRing>
      </div>
    </div>
  );
}

// ── Code Example ────────────────────────────────────────

function CodeExampleContent() {
  const [result, setResult] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(CONFIG_CODE);
      setResult("COPIED");
    } catch {
      setResult("Copy failed");
    }
  };

  useEffect(() => {
    if (!result) return;
    const timeout = setTimeout(() => setResult(""), 3000);
    return () => clearTimeout(timeout);
  }, [result]);

  return (
    <div style={{ maxWidth: 604 }}>
      <div style={{ textAlign: "center", marginBottom: 32 }}>
        <div style={{ fontSize: "var(--label)", fontWeight: 500, color: "var(--accent)", letterSpacing: ".08em", textTransform: "uppercase", marginBottom: 8 }}>
          Configuration
        </div>
        <h2>
          Up and running in minutes<span style={{ color: "var(--accent)" }}>.</span>
        </h2>
      </div>

      <LiquidRing radius={8} bg="var(--bgAlt)">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", padding: "4px 14px", borderBottom: "1px solid var(--bd)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--accent)" }} />
            <span style={{ fontFamily: "var(--mono)", fontSize: "var(--label)", fontWeight: 600, color: "var(--accent)", letterSpacing: ".08em" }}>JS</span>
            <span style={{ fontSize: "var(--caption)", color: "var(--txM)" }}>tome.config.js</span>
          </div>
          <button className="copy" onClick={copy} aria-label="Copy configuration">
            {result || "COPY"}
          </button>
          <span role="status" className="sr-only">{result}</span>
        </div>
        <pre><code>{CONFIG_CODE}</code></pre>
      </LiquidRing>
    </div>
  );
}

// ── CTA ─────────────────────────────────────────────────

function CTAContent() {
  return (
    <div style={{ maxWidth: 804 }}>
      <LiquidRing radius={16} bg="var(--accentSurface)" onAccent>
        <div className="cta">
          <h2>Write page one.</h2>
          <div className="buttons">
            <a className="btn-cta-white" href="/dashboard">Get Started for Free</a>
            <a className="btn-cta-outline" href="/docs">View the Docs</a>
          </div>
          <div className="badges">
            <span><CheckIconWhite /> Open source core</span>
            <span><CheckIconWhite /> Built-in AI chat</span>
            <span><CheckIconWhite /> Deploy in seconds</span>
          </div>
        </div>
      </LiquidRing>
      <footer role="contentinfo">
        <div>
          <a href="/docs">Documentation</a>
          <a href="https://github.com/tomehq/tome">GitHub</a>
          <a href="https://x.com/tomedocs">Twitter</a>
        </div>
        &copy; {new Date().getFullYear()} Tome. Curating technical wisdom.
      </footer>
    </div>
  );
}

export function App() {
  const [isDark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");
  const { main, slider, current, navigated, goTo } = useSectionNav();

  useLayoutEffect(() => {
    const theme = isDark ? "dark" : "light";
    const root = document.documentElement;
    root.dataset.theme = theme;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = getComputedStyle(root).getPropertyValue("--bg").trim();
    try {
      localStorage.setItem("tome-theme", theme);
    } catch { /* Storage may be disabled. */ }
  }, [isDark]);

  const content = [
    <HeroContent />,
    <FeaturesContent active={!slider || current === 1} />,
    <CodeExampleContent />,
    <CTAContent />,
  ];
  return (
    <div className={slider ? "slider" : undefined} style={{ ...THEMES[isDark ? "dark" : "light"], color: "var(--tx)" }}>
      <style>{CSS}</style>
      <Nav isDark={isDark} toggle={() => setDark(value => !value)} />
      {slider && <SectionDots current={current} goTo={goTo} />}
      <main ref={main} className={navigated ? "transitioning" : undefined}>
        {content.map((child, index) => (
          <section
            key={SECTIONS[index]}
            aria-label={SECTIONS[index]}
            className={index < current ? "previous" : undefined}
            inert={slider && current !== index}
          >
            {child}
          </section>
        ))}
      </main>
    </div>
  );
}
