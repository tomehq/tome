import React, { useState, useEffect, useCallback, useLayoutEffect, useRef } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { Shell } from "./Shell.js";
import { ensureMathStyles, renderBlock } from "./render-block.js";
import "./content.css";
import { MOBILE_MEDIA } from "./breakpoints.js";
import {
  isSiteRoot,
  pathnameToPageId as _pathnameToPageId,
  pageIdToPath as _pageIdToPath,
  type NavigationOptions,
} from "./routing.js";
import {
  loadPage,
  PageLoadError,
  computeEditUrl,
  resolveInitialPageId,
  detectCurrentVersion,
  type LoadedPage,
} from "./entry-helpers.js";

// @ts-ignore — resolved by vite-plugin-tome
import config from "virtual:tome/config";
// @ts-ignore — resolved by vite-plugin-tome
import { routes, navigation, versions, i18n } from "virtual:tome/routes";
// @ts-ignore — resolved by vite-plugin-tome
import loadPageModule from "virtual:tome/page-loader";
// @ts-ignore — resolved by vite-plugin-tome
import overrides from "virtual:tome/overrides";

// TOM-8: Built-in MDX components from @tomehq/components
// These are injected into every MDX page automatically
import {
  Callout,
  Tabs,
  Tab,
  CodeGroup,
  Card,
  CardGroup,
  Steps,
  Step,
  Accordion,
  ChangelogTimeline,
  PackageManager,
  TypeTable,
  FileTree,
  CodeSamples,
  LinkCard,
  CardGrid,
  ApiReference,
  AsyncApiReference,
} from "@tomehq/components";

function addCopyButton(pre: Element) {
  if (!pre.querySelector("code") || pre.closest(".tome-code-samples, .twoslash-popup-container") || pre.querySelector(".tome-copy-btn")) return;
  pre.querySelectorAll<HTMLElement>(".twoslash-hover").forEach(token => {
    token.tabIndex = 0;
    token.onkeydown = event => { if (event.key === "Escape") token.blur(); };
    token.onclick = () => token.focus();
  });
  const button = document.createElement("button");
  button.setAttribute("aria-live", "polite");
  button.type = "button";
  button.className = "tome-copy-btn";
  button.textContent = "Copy";
  let reset: ReturnType<typeof setTimeout>;
  button.addEventListener("click", async () => {
    const code = pre.querySelector("code")?.cloneNode(true) as HTMLElement | undefined;
    if (!code) return;
    code.querySelectorAll(".twoslash-popup-container").forEach(popup => popup.remove());
    try {
      await navigator.clipboard.writeText(code.textContent || "");
      button.textContent = "Copied!";
    } catch {
      button.textContent = "Failed";
    }
    clearTimeout(reset);
    reset = setTimeout(() => { button.textContent = "Copy"; }, 2000);
  });
  pre.prepend(button);
  return () => { clearTimeout(reset); button.remove(); };
}

// Tabs and accordions can mount new blocks after the page effect has run.
function MdxPre(props: React.ComponentPropsWithoutRef<"pre">) {
  const ref = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    if (ref.current) return addCopyButton(ref.current);
  }, []);
  return <pre {...props} ref={ref} />;
}

function MdxDiv(props: React.ComponentPropsWithoutRef<"div"> & {
  "data-mermaid"?: string;
  "data-math"?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) return renderBlock(ref.current);
  }, [props["data-mermaid"], props["data-math"]]);
  return <div {...props} ref={ref} />;
}

const MDX_COMPONENTS: Record<string, React.ComponentType<any>> = {
  div: MdxDiv,
  pre: MdxPre,
  Callout,
  Tabs,
  Tab,
  CodeGroup,
  Card,
  CardGroup,
  Steps,
  Step,
  Accordion,
  ChangelogTimeline,
  PackageManager,
  TypeTable,
  FileTree, // Sub-components accessible as <FileTree.File /> and <FileTree.Folder /> in MDX
  CodeSamples,
  LinkCard,
  CardGrid,
};

// ── CONTENT STYLES ───────────────────────────────────────
const contentStyles = `
  html, body { margin: 0; padding: 0; height: 100%; overflow: clip; }
  #tome-root { height: 100%; overflow: clip; }

  /* Mobile responsive content */
  @media ${MOBILE_MEDIA} {
    .tome-content h2 { font-size: 1.2em; margin-top: 1.5em; }
    .tome-content h3 { font-size: 1.05em; }
    .tome-content pre code { font-size: 12px; padding: 0.8em 1em; }
    .tome-content table { display: block; overflow-x: auto; -webkit-overflow-scrolling: touch; }
    .tome-content blockquote { margin: 0.8em 0; }
  }
`;

// ── ROUTING HELPERS ──────────────────────────────────────
const basePath = (config.basePath || "/").replace(/\/$/, "");

const allPages = routes.filter(r => !r.frontmatter.hidden && !r.frontmatter.draft).map(r => ({
  id: r.id,
  title: r.frontmatter.title,
  description: r.frontmatter.description,
}));

const homeId = routes.find(route => route.urlPath === "/")?.id ?? allPages[0]?.id;

function pathnameToPageId(pathname: string): string | null {
  return _pathnameToPageId(pathname, basePath, routes);
}

function pageIdToPath(id: string): string {
  return _pageIdToPath(id, basePath, routes);
}

export async function loadInitialPage(id: string) {
  return { initialPageId: id, initialPage: id ? await loadPage(id, routes, loadPageModule) : null };
}

function App({ initialPageId, initialPage }: Awaited<ReturnType<typeof loadInitialPage>>) {
  const [currentPageId, setCurrentPageId] = useState(initialPageId);
  const [pageData, setPageData] = useState<LoadedPage | null>(initialPage);
  const [scrollTarget, setScrollTarget] = useState<{ hash: string }>();

  const [homeTitle] = useState(() =>
    typeof document !== "undefined" && isSiteRoot(window.location.pathname, basePath) ? document.title : ""
  );
  useEffect(() => {
    document.title = homeTitle && currentPageId === homeId
      ? homeTitle
      : `${pageData?.frontmatter.title || "Page not found"} | ${config.name}`;
  }, [currentPageId, homeId, homeTitle, pageData]);

  // Navigation counter for race condition protection — only the latest navigation wins
  const navCounterRef = useRef(0);

  const navigateTo = useCallback(async (id: string, opts: NavigationOptions & { replace?: boolean } = {}) => {
    // Increment counter — this navigation's ID
    const navId = ++navCounterRef.current;
    const { search = "", hash = "" } = opts;
    const fullPath = pageIdToPath(id) + search + hash;
    let data: LoadedPage | null;
    try {
      data = await loadPage(id, routes, loadPageModule);
    } catch (err) {
      // If a newer navigation started while we were loading, bail silently
      if (navCounterRef.current !== navId) return;
      // An open tab may still request code from the previous build. Only
      // client navigation retries, so a failed initial load cannot loop.
      if (err instanceof PageLoadError) {
        if (opts.replace) window.location.reload();
        else window.location.assign(fullPath);
        return;
      }
      console.error(`[tome] Navigation failed for page: ${id}`, err);
      data = null;
    }

    // If a newer navigation started while we were loading, bail silently
    if (navCounterRef.current !== navId) return;

    // Only update state and push history after successful page load
    if (opts.replace) {
      window.history.replaceState(null, "", fullPath);
    } else {
      window.history.pushState(null, "", fullPath);
    }

    setCurrentPageId(id);
    setPageData(data);
    setScrollTarget({ hash });
  }, []);

  useEffect(() => {
    const { pathname, search, hash } = window.location;
    if (!initialPageId) return;
    const legacy = hash && isSiteRoot(pathname, basePath) && hash.slice(1) === initialPageId;
    const heading = legacy ? "" : hash;
    window.history.replaceState(null, "", pageIdToPath(initialPageId) + search + heading);
    if (heading && !document.querySelector(".tome-scroller")?.scrollTop) setScrollTarget({ hash: heading });
  }, [initialPageId]);

  useEffect(() => {
    const onPopState = () => {
      const { pathname, search, hash } = window.location;
      const id = pathnameToPageId(pathname);
      if (!id) {
        ++navCounterRef.current;
        setCurrentPageId("");
        setPageData(null);
        setScrollTarget({ hash: "" });
        return;
      }
      if (id === currentPageId) {
        ++navCounterRef.current;
        setScrollTarget({ hash });
      } else {
        navigateTo(id, { replace: true, search, hash });
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [currentPageId, navigateTo]);

  useEffect(() => {
    if (pageData?.isMdx) return;
    if (config.math && document.querySelector(".katex")) ensureMathStyles();
    const blocks = document.querySelectorAll<HTMLElement>(".tome-mermaid[data-mermaid], .tome-math[data-math]");
    const cleanups = Array.from(blocks, renderBlock);
    return () => cleanups.forEach(remove => remove?.());
  }, [pageData]);

  // Add copy buttons to all pre blocks (expressive code blocks)
  useLayoutEffect(() => {
    const cleanups = Array.from(document.querySelectorAll(".tome-content pre"), addCopyButton);
    // Prerendered pages hold room for the buttons until now.
    document.documentElement.classList.add("tome-ready");
    return () => cleanups.forEach(remove => remove?.());
  }, [pageData]);

  // Compute current version from route metadata
  const currentRoute = routes.find((r: any) => r.id === currentPageId);
  const currentVersion = detectCurrentVersion(currentRoute, versions);
  const reference = pageData?.isApiReference ? pageData : undefined;
  const editPath = reference
    ? (reference.apiManifest ? config.api?.spec : config.api?.asyncSpec)?.replace(/^\.\//, "")
    : currentRoute?.filePath;
  const editUrl = computeEditUrl(config.editLink, editPath);

  // RTL: detect current locale and compute text direction
  const currentLocale = currentRoute?.locale || i18n?.defaultLocale || "en";
  const dir: "ltr" | "rtl" = i18n?.localeDirs?.[currentLocale] || "ltr";

  useEffect(() => {
    if (!i18n) return;
    document.documentElement.lang = currentLocale;
    document.documentElement.dir = dir;
  }, [currentLocale, dir]);

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: contentStyles }} />
      <Shell
        config={config}
        navigation={navigation}
        routes={routes}
        currentPageId={currentPageId}
        scrollTarget={scrollTarget}
        pageHtml={!pageData?.isMdx ? (pageData?.html ?? (currentPageId ? "<p>Page not found</p>" : "")) : undefined}
        pageComponent={pageData?.isMdx ? pageData.component : undefined}
        mdxComponents={MDX_COMPONENTS}
        pageTitle={pageData?.frontmatter.title || (currentPageId ? "Not Found" : "Page not found")}
        pageDescription={pageData?.frontmatter.description}
        headings={pageData?.headings || []}
        tocEnabled={pageData?.frontmatter.toc !== false}
        editUrl={editUrl}
        lastUpdated={currentRoute?.lastUpdated}
        changelogEntries={!pageData?.isMdx ? pageData?.changelogEntries : undefined}
        apiManifest={reference?.apiManifest}
        asyncApiManifest={reference?.asyncApiManifest}
        apiBaseUrl={config.api?.baseUrl}
        apiPlayground={config.api?.playground}
        apiAuth={config.api?.auth}
        ApiReferenceComponent={ApiReference}
        AsyncApiReferenceComponent={AsyncApiReference}
        onNavigate={navigateTo}
        allPages={allPages}
        versioning={versions || undefined}
        currentVersion={currentVersion}
        basePath={basePath}
        isDraft={currentRoute?.frontmatter?.draft === true}
        dir={dir}
        i18n={i18n || undefined}
        currentLocale={currentLocale}
        overrides={overrides}
      />
    </>
  );
}

// ── MOUNT ────────────────────────────────────────────────
export function loadCurrentPage(container?: HTMLElement) {
  const { pathname, hash } = window.location;
  const requested = resolveInitialPageId(pathname, hash, routes, basePath, _pathnameToPageId);
  const id = isSiteRoot(pathname, basePath) || pathnameToPageId(pathname) ? requested : "";
  return loadInitialPage(id).catch(error => {
    if (container?.hasAttribute("data-tome-page")) throw error;
    console.error("[tome] Initial page load failed", error);
    return { initialPageId: "", initialPage: null };
  });
}

export async function mount(container: HTMLElement) {
  const props = await loadCurrentPage(container);
  const app = <App {...props} />;
  if (container.dataset.tomePage === props.initialPageId) {
    return hydrateRoot(container, app);
  }
  const root = createRoot(container);
  root.render(app);
  return root;
}

if (typeof document !== "undefined") {
  // A site's script policy can block the inline stylesheet load handler.
  for (const font of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][media="print"][href^="https://fonts.googleapis.com/"]')) {
    font.media = "all";
  }
  const container = document.getElementById("tome-root");
  if (container) mount(container).catch(error => {
    // No copy buttons will come, so give back the room held for them.
    document.documentElement.classList.add("tome-ready");
    console.error("[tome] Page load failed", error);
  });
}

export default App;
