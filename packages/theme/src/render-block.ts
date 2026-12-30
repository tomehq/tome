const MERMAID_CDN = "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";
const KATEX_CDN = "https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.mjs";

interface Mermaid {
  initialize(options: Record<string, unknown>): void;
  render(id: string, source: string): Promise<{ svg: string }>;
}

interface KaTeX {
  render(source: string, el: HTMLElement, options: { displayMode: boolean; throwOnError: boolean }): void;
}

let mermaidModule: Promise<{ default: Mermaid }> | undefined;
let katexModule: Promise<{ default: KaTeX }> | undefined;
let diagramId = 0;

export function ensureMathStyles() {
  if (document.getElementById("tome-katex-css")) return;
  const link = document.createElement("link");
  link.id = "tome-katex-css";
  link.rel = "stylesheet";
  link.href = "https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css";
  link.crossOrigin = "anonymous";
  document.head.appendChild(link);
}

function drawDiagram(mermaid: Mermaid, source: string) {
  const dark = document.documentElement.classList.contains("dark");
  mermaid.initialize({
    startOnLoad: false,
    suppressErrorRendering: true,
    theme: dark ? "dark" : "default",
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-body").trim() || "sans-serif",
    flowchart: { padding: 15, nodeSpacing: 30, rankSpacing: 40 },
  });
  return mermaid.render(`tome-mermaid-${++diagramId}`, source);
}

export function renderBlock(el: HTMLElement) {
  const encoded = el.dataset.mermaid ?? el.dataset.math;
  if (!encoded) return;

  let source: string;
  try {
    source = new TextDecoder().decode(Uint8Array.from(atob(encoded), char => char.charCodeAt(0)));
  } catch (error) {
    console.warn("[tome] Invalid block encoding", error);
    return;
  }

  // A theme change or unmount can supersede a pending import or render.
  let revision = 0;
  async function draw() {
    const current = ++revision;
    try {
      if (el.dataset.mermaid) {
        mermaidModule ??= import(/* @vite-ignore */ MERMAID_CDN);
        const { default: mermaid } = await mermaidModule;
        if (revision !== current) return;
        const { svg } = await drawDiagram(mermaid, source);
        if (revision !== current) return;
        el.innerHTML = svg;
        const diagram = el.querySelector("svg");
        const width = diagram?.viewBox?.baseVal.width;
        // Below about 60% the labels are too small to read. Scroll instead.
        if (diagram && width) diagram.style.minWidth = `${width * 0.6}px`;
      } else {
        ensureMathStyles();
        katexModule ??= import(/* @vite-ignore */ KATEX_CDN);
        const { default: katex } = await katexModule;
        if (revision !== current) return;
        katex.render(source, el, {
          displayMode: el.classList.contains("tome-math-block"),
          throwOnError: false,
        });
      }
    } catch (error) {
      if (revision !== current) return;
      const renderer = el.dataset.mermaid ? "Mermaid" : "KaTeX";
      console.warn(`[tome] ${renderer} rendering failed`, error);
      el.textContent = source;
      el.style.whiteSpace = "pre-wrap";
    }
  }

  void draw();
  const observer = el.dataset.mermaid ? new MutationObserver(draw) : undefined;
  observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => {
    revision++;
    observer?.disconnect();
  };
}
