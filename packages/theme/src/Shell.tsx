import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from "react";
import { ChangelogTimeline } from "@tomehq/components";
import { usePageFeedback } from "./usePageFeedback.js";
import { THEME_PRESETS, type PresetName } from "./presets.js";
import { ChatLauncher, useChat } from "./ChatLauncher.js";
import { pageHref, matchRoute, parseInternalHref, siteRelativePath, switchPageId, type MinimalRoute, type NavigationOptions } from "./routing.js";
import { PageMenu, pageMenuStyles } from "./PageMenu.js";
import { Sidebar, mobileMenuStyles } from "./MobileMenu.js";
import { ErrorBoundary } from "./ErrorBoundary.js";
import { fitMobileDialog } from "./fitMobileDialog.js";
import { SidebarIcon } from "./SidebarIcon.js";
import { readerStyles } from "./reader-styles.js";
import { MOBILE_BREAKPOINT } from "./breakpoints.js";

// ── ACCENT PALETTE GENERATION (TOM-12) ───────────────────
function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map(value => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function accentForeground(hex: string) {
  const value = luminance(hexToRgb(hex)!) + 0.05;
  return 1.05 / value > value / (luminance([3, 3, 3]) + 0.05) ? "#fff" : "#030303";
}

function buildAccentOverride(hex: string, isDark: boolean, surfaces: string[]) {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const alpha = isDark ? 0.12 : 0.08;
  const acD = `rgba(${rgb.join(",")},${alpha})`;

  // Keep the existing tint unless it fails on the callout or path label.
  const backgrounds = surfaces.map(surface => luminance(hexToRgb(surface)!.map(
    (channel, i) => channel * (1 - alpha) + rgb[i] * alpha,
  )) + 0.05);
  const limit = isDark ? Math.max(...backgrounds) * 4.5 : Math.min(...backgrounds) / 4.5;
  const tint = rgb.map(c => Math.min(255, Math.round(c * (isDark ? 1.15 : 0.85))));
  let text = tint;
  for (let step = 1; step <= 10; step++) {
    const value = luminance(text) + 0.05;
    if (isDark ? value >= limit : value <= limit) break;
    text = tint.map(c => Math.round(c + ((isDark ? 255 : 0) - c) * step / 10));
  }
  return { ac: hex, acD, acT: `rgb(${text.join(",")})` };
}

// ── ICONS ────────────────────────────────────────────────
const Icon = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

const SearchIcon = () => <Icon d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.3-4.3" />;
const ChevRight = () => <Icon d="M9 18l6-6-6-6" size={14} />;
const ChevDown = () => <Icon d="M6 9l6 6 6-6" size={14} />;
const MenuIcon = () => <Icon d="M3 12h18M3 6h18M3 18h18" size={20} />;
const XIcon = () => <Icon d="M18 6L6 18M6 6l12 12" size={18} />;
const MoonIcon = () => <Icon d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />;
const SunIcon = () => <Icon d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0-4a1 1 0 0 1 1-1v-1a1 1 0 0 1-2 0v1a1 1 0 0 1 1 1Zm0 16a1 1 0 0 1 1 1v1a1 1 0 0 1-2 0v-1a1 1 0 0 1 1-1ZM4 12a1 1 0 0 1-1 1H2a1 1 0 0 1 0-2h1a1 1 0 0 1 1 1Zm18-1h-1a1 1 0 0 1 0 2h1a1 1 0 0 1 0-2ZM6.34 6.34a1 1 0 0 1-1.41 0l-.71-.71a1 1 0 0 1 1.41-1.41l.71.71a1 1 0 0 1 0 1.41Zm12.73-2.12-.71.71a1 1 0 0 1-1.41-1.41l.71-.71a1 1 0 1 1 1.41 1.41ZM6.34 17.66l-.71.71a1 1 0 0 1-1.41-1.41l.71-.71a1 1 0 0 1 1.41 1.41Zm12.73 2.12-.71-.71a1 1 0 0 1 1.41-1.41l.71.71a1 1 0 0 1-1.41 1.41Z" />;
const ArrowLeft = () => <Icon d="M19 12H5M12 19l-7-7 7-7" size={14} />;
const ArrowRight = () => <Icon d="M5 12h14M12 5l7 7-7 7" size={14} />;
const PencilIcon = () => <Icon d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" size={13} />;

// ── RELATIVE DATE FORMATTER (TOM-54) ─────────────────────
function formatRelativeDate(isoDate: string): string {
  const date = new Date(isoDate);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  if (isNaN(diffMs)) return "";
  const seconds = Math.floor(diffMs / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const months = Math.floor(days / 30);
  const years = Math.floor(days / 365);
  if (seconds < 60) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
  if (years >= 1) return `${years} year${years === 1 ? "" : "s"} ago`;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

// ── PAGEFIND CLIENT (TOM-15) ─────────────────────────────
interface PagefindClient {
  search(query: string): Promise<{
    results: Array<{ data(): Promise<{ url: string; meta?: { title?: string }; excerpt?: string }> }>;
  }>;
}

async function initPagefind(basePath: string): Promise<PagefindClient | null> {
  const baseUrl = basePath.replace(/\/$/, "") + "/";
  const path = baseUrl + "_pagefind/pagefind.js";
  try {
    const pagefind = await import(/* @vite-ignore */ path);
    await pagefind.options({ baseUrl });
    await pagefind.init();
    return pagefind;
  } catch {
    // Development and sites without an index still support title search.
    return null;
  }
}

// ── ALGOLIA DOCSEARCH (TOM-16) ──────────────────────────
let docSearchLoaded: Promise<any> | null = null;
function loadDocSearch(): Promise<any> {
  if (docSearchLoaded) return docSearchLoaded;
  docSearchLoaded = Promise.all([import("@docsearch/react"), import("@docsearch/css/dist/style.css")])
    .then(([mod]) => mod.DocSearchModal).catch(() => {
      console.warn("Algolia DocSearch is not available. Install @docsearch/react to enable it.");
      return null;
    });
  return docSearchLoaded;
}

function AlgoliaSearchModal({
  initialQuery,
  appId,
  apiKey,
  indexName,
  onSelect,
  onClose,
}: {
  initialQuery: string;
  appId: string;
  apiKey: string;
  indexName: string;
  onSelect: (href: string) => void;
  onClose: () => void;
}) {
  const [DocSearchComponent, setDocSearchComponent] = useState<React.ComponentType<any> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    loadDocSearch().then((modal) => {
      if (modal) {
        setDocSearchComponent(() => modal);
      } else {
        setLoadFailed(true);
      }
    });
  }, []);

  if (loadFailed) {
    return (
      <div onClick={onClose} style={{
        position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.55)",
        backdropFilter: "blur(6px)", display: "flex", alignItems: "flex-start",
        justifyContent: "center", paddingTop: "12vh",
      }}>
        <div onClick={e => e.stopPropagation()} style={{
          background: "var(--sf)", border: "1px solid var(--bd)", borderRadius: "var(--radius, 12px)",
          width: "100%", maxWidth: 520, boxShadow: "0 24px 80px rgba(0,0,0,0.4)",
          padding: "32px 18px", textAlign: "center", color: "var(--txM)", fontSize: 14,
        }}>
          Search is unavailable. Browse the sidebar instead.
        </div>
      </div>
    );
  }

  if (!DocSearchComponent) {
    // Loading state
    return (
      <div onClick={onClose} style={{
        position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.55)",
        backdropFilter: "blur(6px)", display: "flex", alignItems: "flex-start",
        justifyContent: "center", paddingTop: "12vh",
      }}>
        <div style={{
          background: "var(--sf)", border: "1px solid var(--bd)", borderRadius: "var(--radius, 12px)",
          width: "100%", maxWidth: 520, boxShadow: "0 24px 80px rgba(0,0,0,0.4)",
          padding: "32px 18px", textAlign: "center", color: "var(--txM)", fontSize: 14,
        }}>
          Loading search...
        </div>
      </div>
    );
  }

  return (
    <div data-testid="algolia-search-modal">
      <DocSearchComponent
        initialQuery={initialQuery}
        initialScrollY={window.scrollY}
        onClose={onClose}
        appId={appId}
        apiKey={apiKey}
        indexName={indexName}
        navigator={{
          navigate({ itemUrl }: { itemUrl: string }) {
            onSelect(itemUrl);
          },
        }}
        hitComponent={({ hit, children }: { hit: { url: string }; children: React.ReactNode }) => (
          <a href={hit.url} onClick={(e: React.MouseEvent) => {
            e.preventDefault();
            onSelect(hit.url);
          }}>
            {children}
          </a>
        )}
      />
    </div>
  );
}

// ── VERSION SWITCHER ICON (TOM-30) ───────────────────────
const VersionIcon = () => <Icon d="M12 8v4l3 3m6-3a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" size={14} />;

// ── LANGUAGE SWITCHER ICON (TOM-34) ──────────────────────
const GlobeIcon = () => <Icon d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3.6 9h16.8M3.6 15h16.8M12 3a15 15 0 0 1 4 9 15 15 0 0 1-4 9 15 15 0 0 1-4-9 15 15 0 0 1 4-9Z" size={14} />;

// ── TOP NAV EXTERNAL LINK ICON ────────────────────────────
const ExtLinkIcon = () => <Icon d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3" size={11} />;

// ── SOCIAL LINK ICONS ──────────────────────────────────
const SOCIAL_ICON_PATHS: Record<string, string> = {
  github: "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z",
  twitter: "M12.6.75h2.454l-5.36 6.142L16 15.25h-4.937l-3.867-5.07-4.425 5.07H.316l5.733-6.57L0 .75h5.063l3.495 4.633L12.601.75Zm-.86 13.028h1.36L4.323 2.145H2.865l8.875 11.633Z",
  discord: "M13.545 2.907a13.227 13.227 0 00-3.257-1.011.05.05 0 00-.052.025c-.141.25-.297.577-.406.833a12.19 12.19 0 00-3.658 0 8.258 8.258 0 00-.412-.833.051.051 0 00-.052-.025c-1.125.194-2.22.534-3.257 1.011a.041.041 0 00-.021.018C.356 6.024-.213 9.047.066 12.032c.001.014.01.028.021.037a13.276 13.276 0 003.995 2.02.05.05 0 00.056-.019c.308-.42.582-.863.818-1.329a.05.05 0 00-.028-.07 8.735 8.735 0 01-1.248-.595.05.05 0 01-.005-.083c.084-.063.168-.129.248-.195a.05.05 0 01.051-.007c2.619 1.196 5.454 1.196 8.041 0a.052.052 0 01.053.007c.08.066.164.132.248.195a.051.051 0 01-.004.085c-.399.232-.813.431-1.249.594a.05.05 0 00-.03.07c.24.465.515.909.817 1.329a.05.05 0 00.056.019 13.235 13.235 0 004.001-2.02.049.049 0 00.021-.037c.334-3.451-.559-6.449-2.366-9.106a.034.034 0 00-.02-.019z",
  linkedin: "M0 1.146C0 .513.526 0 1.175 0h13.65C15.474 0 16 .513 16 1.146v13.708c0 .633-.526 1.146-1.175 1.146H1.175C.526 16 0 15.487 0 14.854V1.146zm4.943 12.248V6.169H2.542v7.225h2.401zm-1.2-8.212c.837 0 1.358-.554 1.358-1.248-.015-.709-.52-1.248-1.342-1.248-.822 0-1.359.54-1.359 1.248 0 .694.521 1.248 1.327 1.248h.016zm4.908 8.212V9.359c0-.216.016-.432.08-.586.173-.431.568-.878 1.232-.878.869 0 1.216.662 1.216 1.634v3.865h2.401V9.25c0-2.22-1.184-3.252-2.764-3.252-1.274 0-1.845.7-2.165 1.193v.025h-.016a5.54 5.54 0 01.016-.025V6.169h-2.4c.03.678 0 7.225 0 7.225h2.4z",
  youtube: "M8.051 1.999h.089c.822.003 4.987.033 6.11.335a2.01 2.01 0 011.415 1.42c.101.38.172.883.22 1.402l.01.104.022.26.008.104c.065.914.073 1.77.074 1.957v.075c-.001.194-.01 1.108-.082 2.06l-.008.105-.009.104c-.05.572-.124 1.14-.235 1.558a2.007 2.007 0 01-1.415 1.42c-1.16.312-5.569.334-6.18.335h-.142c-.309 0-1.587-.006-2.927-.052l-.17-.006-.087-.004-.171-.007-.171-.007c-1.11-.049-2.167-.128-2.654-.26a2.007 2.007 0 01-1.415-1.419c-.111-.417-.185-.986-.235-1.558L.09 9.82l-.008-.104A31.4 31.4 0 010 7.68v-.123c.002-.215.01-.958.064-1.778l.007-.103.003-.052.008-.104.022-.26.01-.104c.048-.519.119-1.023.22-1.402a2.007 2.007 0 011.415-1.42c.487-.13 1.544-.21 2.654-.26l.17-.007.172-.006.086-.003.171-.007A99.788 99.788 0 017.858 2h.193zM6.4 5.209v4.818l4.157-2.408L6.4 5.209z",
  mastodon: "M11.19 12.195c2.016-.24 3.77-1.475 3.99-2.603.348-1.778.32-4.339.32-4.339 0-3.47-2.286-4.488-2.286-4.488C12.062.238 10.083.017 8.027 0h-.05C5.92.017 3.942.238 2.79.765 2.79.765.504 1.783.504 5.253c-.005.995-.01 2.19.013 3.44.075 4.21.56 8.354 3.383 9.386 1.302.476 2.418.576 3.317.507 1.628-.125 2.541-.8 2.541-.8l-.054-1.182s-1.163.366-2.47.322c-1.293-.044-2.658-.138-2.867-1.716a3.23 3.23 0 01-.028-.465s1.27.31 2.879.384c.984.045 1.905-.058 2.842-.17zM13 8.59V5.319c0-.67-.17-1.2-.507-1.592-.348-.4-.806-.605-1.373-.605-.656 0-1.154.252-1.486.756L9.2 4.595l-.434-.717c-.332-.504-.83-.756-1.486-.756-.567 0-1.025.204-1.373.605-.338.392-.507.923-.507 1.592V8.59h1.69V5.468c0-.67.285-1.012.855-1.012.63 0 .946.404.946 1.204V7.11h1.682V5.66c0-.8.316-1.204.946-1.204.57 0 .855.342.855 1.012V8.59H13z",
  bluesky: "M3.468 1.948C5.303 3.325 7.276 6.118 8 7.616c.724-1.498 2.697-4.29 4.532-5.668C13.855 1.013 16 .638 16 3.14c0 .5-.286 4.2-.454 4.8-.585 2.093-2.716 2.628-4.544 2.305 3.195.564 4.007 2.433 2.25 4.302-3.337 3.548-4.8-1.244-5.252-2.547 0 0-.116-.334-.166-.334h.332C8.166 11.666 8.05 12 8.05 12c-.452 1.303-1.916 6.095-5.252 2.547-1.756-1.869-.946-3.738 2.25-4.302-1.829.323-3.96-.212-4.544-2.305C.336 7.34.05 3.64.05 3.14.05.638 2.195 1.013 3.468 1.948z",
};

const SocialIcon = ({ platform, customIcon }: { platform: string; customIcon?: string }) => {
  const d = platform === "custom" && customIcon ? customIcon : SOCIAL_ICON_PATHS[platform];
  if (!d) return null;
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" fill="currentColor">
      <path d={d} />
    </svg>
  );
};

// ── SHELL COMPONENT ──────────────────────────────────────
export interface VersioningInfo {
  current: string;
  versions: string[];
}

export interface I18nInfo {
  defaultLocale: string;
  locales: string[];
  localeNames?: Record<string, string>;
  localeDirs?: Record<string, "ltr" | "rtl">;
}

function isFileLink(href: string): boolean {
  let path = href.split(/[?#]/, 1)[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    // Match the routing fallback for malformed escapes.
  }
  const extension = /\.([^./]+)$/.exec(path)?.[1];
  return !!extension && !/^(mdx?|html)$/i.test(extension);
}

function isExternalHref(href: string): boolean {
  return /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href);
}

// ── NAVIGATION TYPES ────────────────────────────────────
type NavItem = { title: string; id: string; urlPath: string; icon?: string; badge?: { text: string; variant: string } };
type NavGroup = { section: string; pages: (NavItem | NavGroup)[] };

function isNavGroup(entry: NavItem | NavGroup): entry is NavGroup {
  return "section" in entry;
}

type BreadcrumbItem = { label: string; href: string | null };

function navigationForPage(navigation: NavGroup[], currentPageId: string, pageTitle: string) {
  const pages: NavItem[] = [];
  const groups = new Map<NavGroup, { key: string; first?: NavItem }>();
  const active = new Set<string>();
  const breadcrumbs: BreadcrumbItem[] = [];

  function visit(group: NavGroup, key: string, parents: BreadcrumbItem[]) {
    const start = pages.length;
    const crumb: BreadcrumbItem = { label: group.section, href: null };
    const trail = [...parents, crumb];
    let containsPage = false;
    group.pages.forEach((entry, index) => {
      if (isNavGroup(entry)) {
        if (visit(entry, key + "." + index, trail)) containsPage = true;
      } else {
        pages.push(entry);
        if (entry.id === currentPageId) {
          containsPage = true;
          if (!breadcrumbs.length && currentPageId !== "index") {
            breadcrumbs.push(...trail, { label: pageTitle, href: null });
          }
        }
      }
    });
    const first = pages[start];
    crumb.href = first?.urlPath ?? null;
    groups.set(group, { key, first });
    if (containsPage) active.add(key);
    return containsPage;
  }

  // Labels can repeat, even within the same menu.
  navigation.forEach((group, index) => visit(group, String(index), []));
  return { pages, groups, active, breadcrumbs };
}

interface ShellProps {
  config: {
    name: string;
    logo?: string | { light?: string; dark?: string };
    pageMenu?: boolean;
    theme?: { preset?: string; mode?: string; accent?: string; radius?: string | number; fonts?: { heading?: string; body?: string; code?: string } };
    search?: { provider?: string; ai?: boolean; appId?: string; apiKey?: string; indexName?: string };
    ai?: { enabled?: boolean; provider?: "openai" | "anthropic" | "custom"; model?: string; apiKeyEnv?: string };
    toc?: { enabled?: boolean; depth?: number };
    topNav?: Array<{ label: string; href: string }>;
    banner?: { text: string; link?: string; dismissible?: boolean };
    branding?: { powered?: boolean };
    feedback?: { enabled?: boolean; textInput?: boolean };
    socialLinks?: Array<{ platform: string; url: string; label?: string; icon?: string }>;
    [key: string]: unknown;
  };
  navigation: Array<NavGroup>;
  routes?: (MinimalRoute & { version?: string; locale?: string })[];
  currentPageId: string;
  scrollTarget?: { hash: string };
  pageHtml?: string;
  pageComponent?: React.ComponentType<{ components?: Record<string, React.ComponentType> }>;
  mdxComponents?: Record<string, React.ComponentType>;
  pageTitle: string;
  pageDescription?: string;
  headings: Array<{ depth: number; text: string; id: string }>;
  tocEnabled?: boolean;
  editUrl?: string;
  lastUpdated?: string;
  changelogEntries?: Array<{ version: string; date?: string; url?: string; sections: Array<{ type: string; items: string[] }> }>;
  apiManifest?: any;
  asyncApiManifest?: any;
  apiBaseUrl?: string;
  apiPlayground?: boolean;
  apiAuth?: { type?: "bearer" | "apiKey" | "oauth2"; header?: string };
  ApiReferenceComponent?: React.ComponentType<{
    manifest: any;
    embedded?: boolean;
    baseUrl?: string;
    showPlayground?: boolean;
    playgroundAuth?: { type?: "bearer" | "apiKey" | "oauth2"; header?: string };
  }>;
  AsyncApiReferenceComponent?: React.ComponentType<{ manifest: any; embedded?: boolean }>;
  onNavigate: (id: string, options?: NavigationOptions) => void;
  allPages: Array<{ id: string; title: string; description?: string }>;
  versioning?: VersioningInfo;
  currentVersion?: string;
  i18n?: I18nInfo;
  currentLocale?: string;
  basePath?: string;
  isDraft?: boolean;
  dir?: "ltr" | "rtl";
  overrides?: {
    Header?: React.ComponentType<any>;
    Footer?: React.ComponentType<any>;
    Sidebar?: React.ComponentType<any>;
    Toc?: React.ComponentType<any>;
    PageFooter?: React.ComponentType<any>;
  };
}

function SiteLogo({ name, logo, mode }: { name: string; logo: ShellProps["config"]["logo"]; mode: string }) {
  const { light, dark } = typeof logo === "string" ? { light: logo } : logo ?? {};
  if (mode === "auto" && light && dark && light !== dark) {
    return <>
      <img className="tome-logo tome-logo-light" src={light} alt={name} />
      <img className="tome-logo tome-logo-dark" src={dark} alt={name} />
    </>;
  }
  const src = mode === "dark" ? dark || light : light || dark;
  if (src) return <img className="tome-logo" src={src} alt={name} />;
  return <>
    <span style={{ fontFamily: "var(--font-heading)", fontSize: 22, fontWeight: 700, fontStyle: "italic" }}>
      {name}
    </span>
    <span style={{ width: 5, height: 5, borderRadius: "50%", background: "var(--ac)", display: "inline-block" }} />
  </>;
}

export function Shell({
  config, navigation, routes, currentPageId, scrollTarget, pageHtml, pageComponent, mdxComponents,
  pageTitle, pageDescription, headings, tocEnabled = true, editUrl, lastUpdated, changelogEntries,
  apiManifest, asyncApiManifest, apiBaseUrl, apiPlayground, apiAuth, ApiReferenceComponent, AsyncApiReferenceComponent, onNavigate, allPages,
  versioning, currentVersion, i18n, currentLocale, basePath = "", isDraft, dir: dirProp, overrides,
}: ShellProps) {
  // RTL support: resolve text direction from prop, i18n.localeDirs, or default to "ltr"
  const resolvedLocale = currentLocale || i18n?.defaultLocale || "en";
  const dir: "ltr" | "rtl" = dirProp || i18n?.localeDirs?.[resolvedLocale] || "ltr";
  const isRtl = dir === "rtl";

  const themeMode = config.theme?.mode || "auto";

  // Use the same initial layout on the server and during hydration.
  const [preference, setPreference] = useState<boolean | null>(null);
  const [systemDark, setSystemDark] = useState(false);
  const defaultDark = themeMode === "auto" ? systemDark : themeMode === "dark";
  const isDark = preference ?? defaultDark;
  const [mobile, setMobile] = useState(false);
  const [desktopOpen, setDesktopOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const sbOpen = mobile ? mobileOpen : desktopOpen;
  const setSb = mobile ? setMobileOpen : setDesktopOpen;
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  const route = routes?.find(r => r.id === currentPageId);
  const showPageMenu = config.pageMenu !== false && !route?.frontmatter?.hidden &&
    !route?.frontmatter?.draft && !isDraft && route?.filePath !== "__api-reference__" && !apiManifest && !asyncApiManifest;
  const [searchOpen, setSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const chat = useChat(config.ai?.enabled === true && config.ai.provider !== "custom", basePath, currentPageId);
  function closeSearch() {
    setSearch(false);
    setSearchQuery("");
  }
  const [versionDropdownOpen, setVersionDropdown] = useState(false);
  const [localeDropdownOpen, setLocaleDropdown] = useState(false);
  const [zoom, setZoom] = useState<HTMLImageElement | null>(null);
  const zoomDialog = useRef<HTMLDialogElement>(null);
  const feedback = usePageFeedback(currentPageId, config.feedback);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const bannerText = config.banner?.text;
  useLayoutEffect(() => {
    if (!bannerText) return;
    try {
      const hash = Array.from(bannerText).reduce((h, c) => ((h << 5) - h + c.charCodeAt(0)) | 0, 0).toString(36);
      setBannerDismissed(localStorage.getItem("tome-banner-dismissed") === hash);
    } catch { setBannerDismissed(false); }
  }, [bannerText]);

  // TOM-30: Determine if viewing an old version
  const isOldVersion = versioning && currentVersion && currentVersion !== versioning.current;

  const { pages: allNavPages, groups, active, breadcrumbs } = React.useMemo(
    () => navigationForPage(navigation, currentPageId, pageTitle),
    [navigation, currentPageId, pageTitle],
  );
  const [menu, setMenu] = useState(() => ({
    page: currentPageId,
    expanded: allNavPages.length > 200 ? active : new Set(Array.from(groups.values(), group => group.key)),
  }));
  if (menu.page !== currentPageId) {
    setMenu({ page: currentPageId, expanded: new Set([...menu.expanded, ...active]) });
  }

  const menuRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = menuRef.current;
    const current = nav?.querySelector('[aria-current="page"]');
    if (!sbOpen || !nav || !current) return;
    // On phones the dialog scrolls. Leave the article and its fragment alone.
    const scroller = nav.closest("dialog") ?? nav;
    const reveal = () => {
      const bounds = scroller.getBoundingClientRect();
      const link = current.getBoundingClientRect();
      if (link.top < bounds.top) scroller.scrollTop += link.top - bounds.top;
      else if (link.bottom > bounds.bottom) scroller.scrollTop += link.bottom - bounds.bottom;
    };
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(scroller);
    observer.observe(current);
    return () => observer.disconnect();
  }, [currentPageId, mobile, sbOpen]);

  const contentRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  const [mounted, setMounted] = useState(false);

  const preset = (config.theme?.preset || "amber") as PresetName;
  const palette = THEME_PRESETS[preset] ?? THEME_PRESETS.amber;
  const accent = config.theme?.accent;

  // TOM-12: Custom font override
  const presetFonts = palette.fonts;
  const fonts = {
    heading: config.theme?.fonts?.heading || presetFonts.heading,
    body: config.theme?.fonts?.body || presetFonts.body,
    code: config.theme?.fonts?.code || presetFonts.code,
  };

  useLayoutEffect(() => {
    // Fixed modes have no switch, so a saved choice only counts in "auto".
    if (themeMode !== "auto") return;
    try {
      const saved = localStorage.getItem("tome-theme");
      if (saved === "dark" || saved === "light") setPreference(saved === "dark");
    } catch {}
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [themeMode]);

  function setDark(value: React.SetStateAction<boolean>) {
    const dark = typeof value === "function" ? value(isDark) : value;
    setPreference(dark === defaultDark ? null : dark);
    if (themeMode !== "auto") return;
    try {
      if (dark === defaultDark) localStorage.removeItem("tome-theme");
      else localStorage.setItem("tome-theme", dark ? "dark" : "light");
    } catch {}
  }

  useLayoutEffect(() => {
    if (mounted) document.documentElement.classList.toggle("dark", isDark);
  }, [mounted, isDark]);

  useLayoutEffect(() => {
    setMounted(true);
    const handleResize = () => {
      const w = window.innerWidth;
      setWide(w > 1100);
      setMobile(w < MOBILE_BREAKPOINT);
      if (w >= MOBILE_BREAKPOINT) setMobileOpen(false);
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  function closeMobileMenu() {
    setMobileOpen(false);
  }

  function variantId(version = currentVersion ?? versioning?.current, locale = resolvedLocale) {
    // Locale sites keep the current version in the URL when it has a directory.
    function prefix(v: string | undefined, lang: string) {
      const language = i18n && lang !== i18n.defaultLocale ? "/" + lang : "";
      const versioned = v && versioning && (v !== versioning.current ||
        (i18n && routes?.some(r => r.urlPath === language + "/" + v || r.urlPath.startsWith(language + "/" + v + "/"))));
      return language + (versioned ? "/" + v : "");
    }
    const from = prefix(currentVersion ?? versioning?.current, resolvedLocale);
    const to = prefix(version, locale);
    const path = route?.urlPath ?? "/" + currentPageId;
    return switchPageId(routes, path, from, to, {
      version, locale: i18n && i18n.locales.length > 1 ? locale : undefined,
    });
  }

  function switchPage(version?: string, locale?: string) {
    if (mobile) closeMobileMenu();
    onNavigate(variantId(version, locale));
  }

  function variantLink(id: string, label: string) {
    const target = routes?.find(r => r.id === id);
    return target && <a key={label} href={basePath.replace(/\/$/, "") + target.urlPath}>{label}</a>;
  }

  const navigateToHref = useCallback((href: string, knownId?: string) => {
    const { id, hash, search } = parseInternalHref(href, basePath, routes);
    if (hash || search) onNavigate(knownId ?? id, { hash, search });
    else onNavigate(knownId ?? id);
  }, [basePath, onNavigate, routes]);

  // Markdown HTML and MDX (including newly opened tabs) share the same controls.
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    function prepareImages() {
      root?.querySelectorAll<HTMLImageElement>(".tome-content img:not([role])").forEach(img => {
        if (img.closest("a, button")) return;
        img.tabIndex = 0;
        img.setAttribute("role", "button");
        img.setAttribute("aria-label", img.alt ? `Zoom image: ${img.alt}` : "Zoom image");
        img.setAttribute("aria-haspopup", "dialog");
      });
    }
    prepareImages();
    const observer = new MutationObserver(prepareImages);
    observer.observe(root, { childList: true, subtree: true });
    const open = (event: MouseEvent | KeyboardEvent) => {
      const img = event.target;
      if (!(img instanceof HTMLImageElement) || !img.matches('.tome-content img[aria-haspopup="dialog"]')) return;
      if ("key" in event && event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      setZoom(img);
    };
    root.addEventListener("click", open);
    root.addEventListener("keydown", open);
    return () => {
      observer.disconnect();
      root.removeEventListener("click", open);
      root.removeEventListener("keydown", open);
    };
  }, []);

  // ── Content link interception: delegate click on .tome-content a ──
  // Intercepts internal links in rendered markdown so they navigate via pushState
  // instead of triggering a full page reload.
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const handler = (e: MouseEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const anchor = (e.target as HTMLElement).closest(".tome-content a");
      const target = anchor?.getAttribute("target");
      if (anchor?.hasAttribute("download") || (target && target.toLowerCase() !== "_self")) return;
      const href = anchor?.getAttribute("href");
      if (!href || href.startsWith("#") || isExternalHref(href)) return;
      if (isFileLink(href) && !matchRoute(parseInternalHref(href, basePath).id, routes ?? [])) return;
      e.preventDefault();
      navigateToHref(href);
    };
    el.addEventListener("click", handler);
    return () => el.removeEventListener("click", handler);
  }, [basePath, navigateToHref, routes]);

  useLayoutEffect(() => {
    const dialog = zoomDialog.current;
    if (!zoom || !dialog) return;
    dialog.showModal();
    return () => {
      dialog.close();
      zoom.focus({ preventScroll: true });
    };
  }, [zoom]);

  // ── TOC: Config-based depth filtering + frontmatter opt-out ──
  const tocConfig = config.toc;
  const tocDepth = tocConfig?.depth ?? 3;
  const tocGlobalEnabled = tocConfig?.enabled !== false;
  const showToc = tocGlobalEnabled && tocEnabled;
  const filteredHeadings = headings.filter(h => h.depth <= tocDepth);

  // ── TOC: Scroll-spy with IntersectionObserver ──
  const [activeHeadingId, setActiveHeadingId] = useState<string>("");

  useEffect(() => {
    if (!showToc || filteredHeadings.length < 2) return;

    const scrollRoot = contentRef.current;
    if (!scrollRoot) return;

    // Small delay to ensure DOM headings are rendered (especially after page load)
    const timerId = setTimeout(() => {
      const headingElements: Element[] = [];
      for (const h of filteredHeadings) {
        const el = scrollRoot.querySelector(`#${CSS.escape(h.id)}`);
        if (el) headingElements.push(el);
      }
      if (headingElements.length === 0) return;

      const observer = new IntersectionObserver(
        (entries) => {
          // Find the topmost visible heading
          const visible = entries
            .filter(e => e.isIntersecting)
            .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
          if (visible.length > 0) {
            setActiveHeadingId(visible[0].target.id);
          }
        },
        {
          root: scrollRoot,
          // Trigger when heading enters the top 20% of the scroll container
          rootMargin: "0px 0px -80% 0px",
          threshold: 0,
        }
      );

      for (const el of headingElements) observer.observe(el);
      observerRef.current = observer;
    }, 100);

    return () => {
      clearTimeout(timerId);
      observerRef.current?.disconnect();
      observerRef.current = null;
    };
  }, [currentPageId, showToc, filteredHeadings.map(h => h.id).join(",")]);

  const observerRef = useRef<IntersectionObserver | null>(null);

  // Reset active heading when page changes
  useEffect(() => { setActiveHeadingId(""); }, [currentPageId]);

  // Keep the innerHTML prop stable across scroll-spy updates and diagram rendering.
  const content = React.useMemo(() => {
    const href = (value: string) => pageHref(value, basePath, routes ?? [], route);
    let titleId: string | undefined;
    const html = (pageHtml ?? "")
      .replace(/<h1\b[^>]*>(?:[^<]|<(?!\/h1>))*<\/h1>\s*/, heading => {
        // Chat citations point to the first Markdown heading, now the page title.
        titleId = heading.match(/^<h1\b[^>]*\sid="([^"]+)"/)?.[1];
        return "";
      })
      .replace(/<(\/?)h1\b/gi, "<$1h2")
      .replace(/(<a\b[^>]*?\shref=")([^"]+)"/gi, (_, start, value) => start + href(value) + '"');
    const components = { ...mdxComponents };
    // The shell renders the title. Preserve MDX fragment targets without a second h1.
    components.h1 ??= ({ id }: { id?: string }) => id ? <span id={id} /> : null;
    for (const name of ["a", "Card", "LinkCard"]) {
      const Link: React.ElementType<{ href?: string }> | null = components[name] || (name === "a" ? "a" : null);
      if (Link) components[name] = (props: React.ComponentProps<"a">) =>
        <Link {...props} href={props.href && href(props.href)} />;
    }
    return { titleId, html: { __html: html }, components };
  }, [pageHtml, mdxComponents, basePath, route, routes]);

  // Run after the HTML is in place. Scrolling to a heading replaces the page reset.
  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!root || !scrollTarget) return;
    const fragment = scrollTarget?.hash.slice(1);
    if (fragment) {
      let id = fragment;
      try {
        id = decodeURIComponent(fragment);
      } catch {
        // A literal percent sign can be part of an ID.
      }
      const heading = document.getElementById(id);
      if (heading && root.contains(heading)) {
        heading.scrollIntoView({ block: "start" });
        return;
      }
    }
    root.scrollTo(0, 0);
  }, [currentPageId, scrollTarget]);

  // Smooth scroll handler for TOC links
  const scrollToHeading = useCallback((e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    e.preventDefault();
    const scrollRoot = contentRef.current;
    if (!scrollRoot) return;
    const target = scrollRoot.querySelector(`#${CSS.escape(id)}`);
    if (target) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({ behavior: reduce ? "instant" : "smooth", block: "start" });
      setActiveHeadingId(id);
    }
  }, []);

  function openSearch() {
    setMobileOpen(false);
    setZoom(null);
    if (chat.request) chat.close();
    setSearch(true);
  }

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") { e.preventDefault(); openSearch(); }
      if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) closeSearch();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  // Prev / Next
  const idx = allNavPages.findIndex(p => p.id === currentPageId);
  const prev = idx > 0 ? allNavPages[idx - 1] : allNavPages[allNavPages.length - 1] ?? null;
  const next = idx < allNavPages.length - 1 ? allNavPages[idx + 1] : allNavPages[0] ?? null;

  function toggleGroup(key: string) {
    const expanded = new Set(menu.expanded);
    if (expanded.has(key)) expanded.delete(key);
    else expanded.add(key);
    setMenu({ ...menu, expanded });
  }

  function renderNavEntry(entry: NavItem | NavGroup): React.ReactNode {
    if (isNavGroup(entry)) {
      const { key, first } = groups.get(entry)!;
      const open = menu.expanded.has(key);
      return (
        <div key={key} className="tome-nav-group">
          {mounted ? (
            <button type="button" aria-expanded={open} onClick={() => toggleGroup(key)}>{entry.section}</button>
          ) : !open && first ? (
            <a href={pageLink(first).href}>{entry.section}</a>
          ) : (
            <span>{entry.section}</span>
          )}
          {open && <div>{entry.pages.map(renderNavEntry)}</div>}
        </div>
      );
    }
    return (
      <a key={entry.id} {...pageLink(entry)} className="tome-nav-item" aria-current={currentPageId === entry.id ? "page" : undefined}>
        {entry.icon && <SidebarIcon name={entry.icon} />}
        {entry.title}
        {entry.badge && <span className="tome-nav-badge" data-variant={entry.badge.variant}>{entry.badge.text}</span>}
      </a>
    );
  }

  function pageLink(page: NavItem) {
    return {
      href: basePath.replace(/\/$/, "") + page.urlPath,
      onClick(event: React.MouseEvent<HTMLAnchorElement>) {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onNavigate(page.id);
        if (mobile) closeMobileMenu();
      },
    };
  }

  const cssVars: Record<string, string> = {
    "--font-heading": `"${fonts.heading}", serif`,
    "--font-body": `"${fonts.body}", sans-serif`,
    "--font-code": `"${fonts.code}", monospace`,
  };

  const radius = config.theme?.radius;
  if (radius !== undefined) cssVars["--radius"] = typeof radius === "number" ? `${radius}px` : radius;

  // Both palettes must be available before React hydrates, even on fixed-mode sites.
  for (const mode of ["light", "dark"] as const) {
    const base = palette[mode];
    const tokens = { ...base, ...(accent && buildAccentOverride(accent, mode === "dark", [base.bg, base.sf])) };
    const prefix = mode === "dark" ? "--dark-" : "--";
    for (const [key, value] of Object.entries(tokens)) cssVars[prefix + key] = value;
    cssVars[prefix + "acF"] = accentForeground(tokens.ac);
  }

  const PageComponent = pageComponent;
  function navigationLinkProps(href: string): React.AnchorHTMLAttributes<HTMLAnchorElement> {
    const external = { href, target: "_blank", rel: "noopener noreferrer" };
    const path = href.split(/[?#]/, 1)[0];
    const outsideBase = path.startsWith("/") && siteRelativePath(path, basePath) === null;
    if (isExternalHref(href) || outsideBase) return external;

    // Banner and top nav config also accept legacy #page-id links.
    let url = href;
    if (href.startsWith("#")) {
      url = pageHref(basePath.replace(/\/$/, "") + "/" + href.slice(1), basePath, routes ?? []);
    } else {
      const { id } = parseInternalHref(href, basePath);
      if (matchRoute(id, routes ?? []) === null) return external;
    }
    return {
      href: url.startsWith("/") ? url : pageHref(url, basePath, routes ?? []),
      onClick(e: React.MouseEvent) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigateToHref(url);
      },
    };
  }

  function selectSearchResult(result: SearchTarget) {
    if ("href" in result) navigateToHref(result.href);
    else onNavigate(result.id);
    closeSearch();
  }

  const customSidebar = overrides?.Sidebar && (
    <overrides.Sidebar
      config={config}
      navigation={navigation}
      currentPageId={currentPageId}
      onNavigate={onNavigate}
      mobile={mobile}
      sbOpen={sbOpen}
      setSbOpen={setSb}
      versioning={versioning}
      currentVersion={currentVersion}
    />
  );

  return (
    <div dir={dir} data-mode={themeMode} className="tome-grain" style={{ display: "flex", flexDirection: "column", ...cssVars as React.CSSProperties, color: "var(--tx)", background: "var(--bg)", fontFamily: "var(--font-body)", height: "100dvh", overflow: "clip" }}>
      <style dangerouslySetInnerHTML={{ __html: mobileMenuStyles + pageMenuStyles + readerStyles }} />
      {/* Banner */}
      {config.banner?.text && !bannerDismissed && (
        <div className="tome-banner" style={{
          display: "flex", alignItems: "center", justifyContent: "center", gap: 12,
          background: "var(--ac)", color: "var(--acF, #fff)", padding: "8px 16px",
          fontSize: 13, fontFamily: "var(--font-body)", fontWeight: 500, textAlign: "center",
          width: "100%", boxSizing: "border-box",
        }}>
          {config.banner.link ? (
            <a
              {...navigationLinkProps(config.banner.link)}
              style={{ color: "var(--acF, #fff)", textDecoration: "underline" }}
            >
              {config.banner.text}
            </a>
          ) : (
            <span>{config.banner.text}</span>
          )}
          {config.banner.dismissible !== false && (
            <button
              onClick={() => {
                setBannerDismissed(true);
                try {
                  const hash = Array.from(config.banner!.text).reduce((h, c) => ((h << 5) - h + c.charCodeAt(0)) | 0, 0).toString(36);
                  localStorage.setItem("tome-banner-dismissed", hash);
                } catch {}
              }}
              aria-label="Dismiss banner"
              style={{ background: "none", border: "none", color: "var(--acF, #fff)", cursor: "pointer", fontSize: 16, lineHeight: 1, padding: 0 }}
            >
              &times;
            </button>
          )}
        </div>
      )}

      <div className="tome-layout" style={{ display: "flex", flexDirection: isRtl ? "row-reverse" : "row", flex: 1, minHeight: 0 }}>
        {/* Sidebar */}
        {customSidebar && !mobile ? customSidebar : (
        <Sidebar trigger={sidebarToggle} mobile={mobile} rtl={isRtl} open={sbOpen} onClose={closeMobileMenu}>
        {customSidebar ?? <>
          <a href={basePath.replace(/\/$/, "") + "/"} style={{ padding: "18px 20px", paddingInlineEnd: mobile ? 56 : 20, display: "flex", alignItems: "baseline", gap: 6, borderBottom: "1px solid var(--bd)", textDecoration: "none", color: "inherit" }}>
            <SiteLogo name={config.name} logo={config.logo} mode={themeMode} />
          </a>

          <div className="tome-js" style={{ padding: "12px 14px" }}>
            <button onClick={openSearch} style={{
              display: "flex", alignItems: "center", gap: 8, width: "100%",
              background: "var(--cdBg)", border: "1px solid var(--bd)", borderRadius: "var(--radius, 2px)",
              padding: "8px 12px", cursor: "pointer", color: "var(--txM)", fontSize: 12.5,
              fontFamily: "var(--font-body)",
            }}>
              <SearchIcon /><span style={{ flex: 1, textAlign: isRtl ? "right" : "left" }}>Search...</span>
              <kbd style={{ fontFamily: "var(--font-code)", fontSize: 9, background: "var(--sf)", border: "1px solid var(--bd)", borderRadius: 2, padding: "2px 6px" }}>{"\u2318K"}</kbd>
            </button>
          </div>

          {mobile && (
            <nav className="tome-mobile-links" aria-label="Site links">
              {versioning && (
                <label>Version
                  <select value={currentVersion ?? versioning.current} onChange={e => switchPage(e.target.value)}>
                    {versioning.versions.map(v => (
                      <option value={v} key={v}>{v}{v === versioning.current ? " (latest)" : ""}</option>
                    ))}
                  </select>
                </label>
              )}
              {i18n && i18n.locales.length > 1 && (
                <label>Language
                  <select value={resolvedLocale} onChange={e => switchPage(undefined, e.target.value)}>
                    {i18n.locales.map(locale => (
                      <option value={locale} key={locale} lang={locale} dir={i18n.localeDirs?.[locale]}>
                        {i18n.localeNames?.[locale] || locale}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {config.topNav?.map(link => {
                const props = navigationLinkProps(link.href);
                return <a key={link.href} {...props}>{link.label}{props.target && <ExtLinkIcon />}</a>;
              })}
              {config.socialLinks?.map(link => (
                <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer">
                  {link.label || link.platform}<SocialIcon platform={link.platform} customIcon={link.icon} />
                </a>
              ))}
            </nav>
          )}

          {!mounted && (versioning || (i18n && i18n.locales.length > 1)) && (
            <div className="tome-static tome-variants">
              {versioning?.versions.map(v => variantLink(variantId(v), v))}
              {i18n && i18n.locales.length > 1 && i18n.locales.map(lang => variantLink(variantId(undefined, lang), i18n.localeNames?.[lang] ?? lang))}
            </div>
          )}
          <nav ref={menuRef} id="tome-navigation" style={{ flex: 1, overflow: "auto", padding: "4px 10px 20px" }}>
            {navigation.map(renderNavEntry)}
          </nav>

          <div style={{ padding: "12px 16px", borderTop: "1px solid var(--bd)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            {/* TOM-12: Only show toggle when mode is "auto" */}
            {themeMode === "auto" ? (
              <button aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"} onClick={() => setDark(d => !d)} style={{ background: "none", border: "none", color: "var(--txM)", cursor: "pointer", display: "flex" }}>
                {isDark ? <SunIcon /> : <MoonIcon />}
              </button>
            ) : <div />}
            {config.branding?.powered !== false && <>
              <span style={{ fontSize: 11, color: "var(--txM)", letterSpacing: 0.2 }}>Built with {"\u2661"} by Tome</span>
              <span style={{ fontFamily: "var(--font-code)", fontSize: 10, color: "var(--txM)" }}>{typeof __TOME_VERSION__ !== "undefined" && __TOME_VERSION__ ? `v${__TOME_VERSION__}` : "v0.1.0"}</span>
            </>}
          </div>
        </>}
        </Sidebar>
        )}

        {/* Main area */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
          {/* Header */}
          {overrides?.Header ? (
            <overrides.Header
              config={config}
              navigation={navigation}
              currentPageId={currentPageId}
              onNavigate={onNavigate}
              mobile={mobile}
              sbOpen={sbOpen}
              setSbOpen={setSb}
              isDark={isDark}
              setDark={setDark}
              versioning={versioning}
              currentVersion={currentVersion}
              i18n={i18n}
              currentLocale={currentLocale}
              onSearchOpen={openSearch}
              basePath={basePath}
            />
          ) : (
          <header className={mobile ? "tome-header tome-header-mobile" : "tome-header"} style={{
            display: "flex", alignItems: "center", gap: mobile ? 8 : 12, padding: mobile ? "8px 12px" : "10px 24px",
            borderBottom: "1px solid var(--bd)", background: "var(--hdBg)", backdropFilter: "blur(12px)",
            maxWidth: "100vw", overflow: "visible", position: "relative", zIndex: 200,
          }}>
            <a className="tome-nav-jump" href="#tome-navigation">Navigation</a>
            <button ref={sidebarToggle} aria-expanded={sbOpen} aria-label={sbOpen ? "Close sidebar" : "Open sidebar"} onClick={() => setSb(!sbOpen)} style={{ background: "none", border: "none", color: "var(--txM)", cursor: "pointer", display: "flex" }}>
              {sbOpen ? <XIcon /> : <MenuIcon />}
            </button>
            <span className="tome-mobile-title" style={{ fontSize: 13, color: "var(--ac)", fontFamily: "var(--font-code)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {allNavPages.find(p => p.id === currentPageId)?.title || ""}
            </span>
            {!mobile && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontFamily: "var(--font-code)", fontSize: 11, color: "var(--txM)", letterSpacing: ".03em", flex: 1 }}>
                {breadcrumbs.length > 0 && breadcrumbs.map((crumb, i) => (
                  <span key={i} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    {i > 0 && <ChevRight />}
                    <span style={i === breadcrumbs.length - 1 ? { color: "var(--ac)" } : undefined}>{crumb.label}</span>
                  </span>
                ))}
              </div>
            )}

            {/* Top Nav Links */}
            {config.topNav && config.topNav.length > 0 && !mobile && (
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                {config.topNav.map((link) => {
                  const linkProps = navigationLinkProps(link.href);
                  return (
                    <a
                      key={link.label}
                      {...linkProps}
                      style={{
                        display: "flex", alignItems: "center", gap: 4,
                        color: "var(--txM)", textDecoration: "none", fontSize: 12,
                        fontFamily: "var(--font-body)", fontWeight: 500,
                        transition: "color .15s",
                      }}
                      className="tome-top-link"
                    >
                      {link.label}
                      {linkProps.target && <ExtLinkIcon />}
                    </a>
                  );
                })}
                <span style={{ width: 1, height: 16, background: "var(--bd)" }} />
              </div>
            )}

            {/* Social Links */}
            {config.socialLinks && config.socialLinks.length > 0 && !mobile && (
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {config.socialLinks.map((link) => (
                  <a
                    key={link.url}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={link.label || link.platform}
                    data-testid={`social-link-${link.platform}`}
                    style={{
                      display: "flex", alignItems: "center", justifyContent: "center",
                      color: "var(--tx2)", cursor: "pointer", transition: "color .15s",
                    }}
                    className="tome-social-link"
                  >
                    <SocialIcon platform={link.platform} customIcon={link.icon} />
                  </a>
                ))}
              </div>
            )}

            {/* Theme toggle in header on mobile */}
            {(!mounted || mobile) && themeMode === "auto" && (
              <button className="tome-mobile-theme" aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"} onClick={() => setDark(d => !d)} style={{ background: "none", border: "none", color: "var(--txM)", cursor: "pointer", display: "flex", flexShrink: 0 }}>
                {isDark ? <SunIcon /> : <MoonIcon />}
              </button>
            )}

            {/* TOM-30: Version Switcher — hidden on mobile */}
            {versioning && !mobile && (
              <div style={{ position: "relative" }}>
                <button
                  data-testid="version-switcher"
                  onClick={() => setVersionDropdown(o => !o)}
                  style={{
                    display: "flex", alignItems: "center", gap: 6,
                    background: "var(--sf)", border: "1px solid var(--bd)", borderRadius: "var(--radius, 2px)",
                    padding: "5px 10px", cursor: "pointer", color: "var(--tx2)", fontSize: 12,
                    fontFamily: "var(--font-code)",
                  }}
                >
                  <VersionIcon />
                  {currentVersion || versioning.current}
                  <ChevDown />
                </button>
                {versionDropdownOpen && (
                  <div
                    data-testid="version-dropdown"
                    style={{
                      position: "absolute", top: "100%", insetInlineEnd: 0, marginTop: 4,
                      background: "var(--sf)", border: "1px solid var(--bd)", borderRadius: "var(--radius, 2px)",
                      boxShadow: "0 8px 32px rgba(0,0,0,0.2)", overflow: "hidden", zIndex: 100,
                      minWidth: 120,
                    }}
                  >
                    {versioning.versions.map(v => (
                      <button
                        key={v}
                        onClick={() => {
                          setVersionDropdown(false);
                          switchPage(v);
                        }}
                        style={{
                          display: "block", width: "100%", textAlign: "left",
                          background: v === (currentVersion || versioning.current) ? "var(--acD)" : "none",
                          border: "none", padding: "8px 14px", cursor: "pointer",
                          color: v === (currentVersion || versioning.current) ? "var(--ac)" : "var(--tx2)",
                          fontSize: 12, fontFamily: "var(--font-code)",
                          fontWeight: v === versioning.current ? 600 : 400,
                        }}
                      >
                        {v}{v === versioning.current ? " (latest)" : ""}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TOM-34: Language Switcher — hidden on mobile */}
            {i18n && i18n.locales.length > 1 && !mobile && (
              <div style={{ position: "relative" }}>
                <button
                  data-testid="language-switcher"
                  onClick={() => setLocaleDropdown(o => !o)}
                  style={{
                    display: "flex", alignItems: "center", gap: 6,
                    background: "var(--sf)", border: "1px solid var(--bd)", borderRadius: "var(--radius, 2px)",
                    padding: "5px 10px", cursor: "pointer", color: "var(--tx2)", fontSize: 12,
                    fontFamily: "var(--font-body)",
                  }}
                >
                  <GlobeIcon />
                  {i18n.localeNames?.[currentLocale || i18n.defaultLocale] || currentLocale || i18n.defaultLocale}
                  <ChevDown />
                </button>
                {localeDropdownOpen && (
                  <div
                    data-testid="language-dropdown"
                    style={{
                      position: "absolute", top: "100%", insetInlineEnd: 0, marginTop: 4,
                      background: "var(--sf)", border: "1px solid var(--bd)", borderRadius: "var(--radius, 2px)",
                      boxShadow: "0 8px 32px rgba(0,0,0,0.2)", overflow: "hidden", zIndex: 100,
                      minWidth: 120,
                    }}
                  >
                    {i18n.locales.map(locale => {
                      const isActive = locale === (currentLocale || i18n.defaultLocale);
                      const displayName = i18n.localeNames?.[locale] || locale;

                      return (
                        <button
                          key={locale}
                          onClick={() => {
                            setLocaleDropdown(false);
                            switchPage(undefined, locale);
                          }}
                          style={{
                            display: "block", width: "100%", textAlign: "start",
                            background: isActive ? "var(--acD)" : "none",
                            border: "none", padding: "8px 14px", cursor: "pointer",
                            color: isActive ? "var(--ac)" : "var(--tx2)",
                            fontSize: 12, fontFamily: "var(--font-body)",
                            fontWeight: isActive ? 600 : 400,
                          }}
                        >
                          {displayName}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </header>
          )}

          {/* TOM-30: Old version banner */}
          {isOldVersion && (
            <div
              data-testid="old-version-banner"
              style={{
                display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                background: "var(--acD)", borderBottom: "1px solid var(--bd)",
                padding: "8px 24px", fontSize: 13, color: "var(--tx2)",
              }}
            >
              <span>You're viewing docs for {currentVersion}.</span>
              <button
                onClick={() => switchPage(versioning.current)}
                style={{
                  background: "none", border: "none", color: "var(--ac)",
                  cursor: "pointer", fontWeight: 600, fontSize: 13,
                  fontFamily: "var(--font-body)", textDecoration: "underline",
                }}
              >
                Switch to latest.
              </button>
            </div>
          )}

          {/* Content + TOC */}
          <div className="tome-scroller" ref={contentRef} style={{ flex: 1, overflow: mobileOpen || searchOpen ? "hidden" : "auto", display: "flex" }}>
            <main style={{ flex: 1, maxWidth: mobile ? "100%" : (apiManifest || asyncApiManifest) ? 1100 : 760, padding: mobile ? "24px 16px 60px" : "40px 48px 80px", margin: "0 auto", minWidth: 0 }}>
              {breadcrumbs.length > 0 && (
                <nav aria-label="Breadcrumbs" data-testid="breadcrumbs" style={{
                  display: "flex", flexWrap: "wrap", overflowWrap: "anywhere", alignItems: "center", gap: 6,
                  fontSize: 13, color: "var(--tx2)", marginBottom: 8,
                }}>
                  {breadcrumbs.map((crumb, i) => (
                    <React.Fragment key={i}>
                      {i > 0 && <span style={{ color: "var(--tx2)", opacity: 0.5 }}>{"\u203A"}</span>}
                      {i < breadcrumbs.length - 1 && crumb.href !== null ? (
                        <a
                          href={basePath.replace(/\/$/, "") + crumb.href}
                          onClick={(e: React.MouseEvent) => {
                            e.preventDefault();
                            const href = e.currentTarget.getAttribute("href")!;
                            navigateToHref(href, allNavPages.find(p => p.urlPath === crumb.href)?.id);
                          }}
                          style={{ color: "var(--tx2)", textDecoration: "none", cursor: "pointer" }}
                        >
                          {crumb.label}
                        </a>
                      ) : (
                        <span style={i === breadcrumbs.length - 1 ? { color: "var(--tx)" } : undefined}>{crumb.label}</span>
                      )}
                    </React.Fragment>
                  ))}
                </nav>
              )}
              <div data-pagefind-body={currentPageId && !route?.frontmatter?.hidden ? "" : undefined}>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, marginBottom: 8 }}>
                  <h1 id={content.titleId} style={{ flex: "1 1 auto", overflowWrap: "anywhere", fontFamily: "var(--font-heading)", fontSize: mobile ? 26 : 38, fontWeight: 400, fontStyle: "italic", lineHeight: 1.15, margin: 0 }}>
                    {pageTitle}
                  </h1>
                  {showPageMenu && route && (
                    <PageMenu key={currentPageId} urlPath={route.urlPath} basePath={basePath} />
                  )}
                </div>
                {isDraft && (
                  <div data-testid="draft-banner" style={{ background: "color-mix(in srgb, var(--tome-amber) 10%, transparent)", color: "var(--tome-amber)", padding: "8px 16px", borderRadius: "var(--radius, 6px)", fontSize: 13, marginBottom: 16 }}>
                    Draft — This page is only visible in development
                  </div>
                )}
                {pageDescription && <p style={{ fontSize: 16, color: "var(--tx2)", lineHeight: 1.6, marginBottom: 32 }}>{pageDescription}</p>}
                <ErrorBoundary key={currentPageId} fallback={<p role="alert">This page couldn’t be displayed. Try another page.</p>}>
                  <div style={{ borderTop: "1px solid var(--bd)", paddingTop: 28 }}>
                    {/* TOM-19 + TOM-66: API Reference page (OpenAPI + AsyncAPI) */}
                    {(apiManifest || asyncApiManifest) && (ApiReferenceComponent || AsyncApiReferenceComponent) ? (
                      <>
                        {apiManifest && ApiReferenceComponent && (
                          <ApiReferenceComponent embedded manifest={apiManifest} baseUrl={apiBaseUrl} showPlayground={apiPlayground} playgroundAuth={apiAuth} />
                        )}
                        {asyncApiManifest && AsyncApiReferenceComponent && (
                          <>
                            {apiManifest && <div style={{ borderTop: "1px solid var(--bd)", margin: "40px 0" }} />}
                            <AsyncApiReferenceComponent embedded manifest={asyncApiManifest} />
                          </>
                        )}
                      </>
                    ) : /* TOM-49: Changelog page type */
                    changelogEntries && changelogEntries.length > 0 ? (
                      <ChangelogTimeline entries={changelogEntries} initialLimit={5} />
                    ) : PageComponent ? (
                      <div className="tome-content">
                        <PageComponent components={content.components} />
                      </div>
                    ) : (
                      <div
                        className="tome-content"
                        dangerouslySetInnerHTML={content.html}
                      />
                    )}
                  </div>
                </ErrorBoundary>
              </div>
              {/* TOM-48: Edit this page link + TOM-54: Last updated + Feedback + Prev/Next */}
              {!pageHtml && !pageComponent && !apiManifest && !asyncApiManifest ? null : overrides?.PageFooter ? (
                <overrides.PageFooter
                  editUrl={editUrl}
                  lastUpdated={lastUpdated}
                  currentPageId={currentPageId}
                  prev={prev}
                  next={next}
                  onNavigate={onNavigate}
                  mobile={mobile}
                />
              ) : (
              <>
              {(editUrl || lastUpdated) && (
                <div style={{ marginTop: 40, display: "flex", flexDirection: mobile ? "column" : "row", alignItems: mobile ? "flex-start" : "center", justifyContent: "space-between", gap: mobile ? 8 : 16 }}>
                  {editUrl && (
                    <div data-testid="edit-page-link">
                      <a
                        href={editUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          display: "inline-flex", alignItems: "center", gap: 6,
                          color: "var(--txM)", textDecoration: "none", fontSize: 13,
                          fontFamily: "var(--font-body)", transition: "color .15s",
                        }}
                      >
                        <PencilIcon /> Edit this page on GitHub
                      </a>
                    </div>
                  )}
                  {lastUpdated && (
                    <div data-testid="last-updated" style={{ fontSize: 12, color: "var(--txM)", fontFamily: "var(--font-body)" }}>
                      Last updated {mounted ? formatRelativeDate(lastUpdated) : lastUpdated.slice(0, 10)}
                    </div>
                  )}
                </div>
              )}

              {/* Feedback widget */}
              {config.feedback?.enabled !== false && (
              <div data-testid="feedback-widget" style={{ minHeight: 56, marginTop: 24, padding: "12px 0" }}>
                {feedback.status === "loading" ? null : feedback.status === "sent" ? (
                  <span style={{ fontSize: 13, color: "var(--txM)", fontFamily: "var(--font-body)" }}>Thanks for your feedback!</span>
                ) : feedback.status === "comment" ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <label htmlFor="tome-comment" style={{ fontSize: 13, color: "var(--txM)", fontFamily: "var(--font-body)" }}>Any additional feedback? (optional)</label>
                    <form key={currentPageId} style={{ display: "flex", gap: 8 }} onSubmit={event => {
                      event.preventDefault();
                      const comment = new FormData(event.currentTarget).get("comment");
                      feedback.send(typeof comment === "string" ? comment : undefined);
                    }}>
                      <input
                        id="tome-comment"
                        ref={feedback.commentInput}
                        name="comment"
                        maxLength={2000}
                        data-testid="feedback-text-input"
                        type="text"
                        placeholder="Tell us more..."
                        style={{
                          minWidth: 0, flex: 1, padding: "6px 10px", fontSize: 16, fontFamily: "var(--font-body)",
                          background: "var(--sf)", border: "1px solid var(--bd)", borderRadius: "var(--radius, 2px)",
                          color: "var(--tx)",
                        }}
                      />
                      <button
                        type="submit"
                        data-testid="feedback-submit"
                        style={{
                          background: "none", border: "1px solid var(--bd)", borderRadius: "var(--radius, 2px)",
                          padding: "6px 14px", cursor: "pointer", fontSize: 13, color: "var(--txM)",
                        }}
                      >Send feedback</button>
                      <button
                        type="button"
                        onClick={() => feedback.send()}
                        style={{
                          background: "none", border: "none", cursor: "pointer", fontSize: 13, color: "var(--txM)",
                        }}
                      >Skip</button>
                    </form>
                  </div>
                ) : (
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <span style={{ fontSize: 13, color: "var(--txM)", fontFamily: "var(--font-body)" }}>Was this helpful?</span>
                    <button className="tome-vote" type="button" aria-label="Yes, helpful" data-testid="feedback-up" onClick={() => feedback.rate("up")}>
                      <Icon d="M7 10H2v11h5zM7 10l4-8q4 0 2 7h7q3 0 2 3l-2 7q-.5 2-3 2H7" />
                    </button>
                    <button className="tome-vote" type="button" aria-label="No, not helpful" data-testid="feedback-down" onClick={() => feedback.rate("down")}>
                      <Icon d="M17 14h5V3h-5zM17 14l-4 8q-4 0-2-7H4q-3 0-2-3l2-7q.5-2 3-2h10" />
                    </button>
                  </div>
                )}
              </div>
              )}

              {/* Prev / Next link cards */}
              <div className="tome-pagination" style={{ display: "grid", gridTemplateColumns: mobile ? "1fr" : "1fr 1fr", marginTop: 24, paddingTop: 32, paddingBottom: 40, borderTop: "1px solid var(--bd)", gap: 16 }}>
                {prev ? (
                  <a {...pageLink(prev)} style={{ textDecoration: "none",
                    display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6,
                    background: "var(--sf)", border: "1px solid var(--bd)", borderRadius: "var(--radius, 8px)",
                    padding: "16px 20px", cursor: "pointer", textAlign: "left",
                    fontFamily: "var(--font-body)", transition: "border-color .3s ease, box-shadow .3s ease",
                    boxShadow: "0 2px 8px rgba(0,0,0,0.06)",
                  }}
                  >
                    <span style={{ fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", display: "flex", alignItems: "center", gap: 4 }}>
                      {isRtl ? <ArrowRight /> : <ArrowLeft />} Previous
                    </span>
                    <span style={{ fontSize: 14, fontWeight: 500, color: "var(--tx)" }}>{prev.title}</span>
                  </a>
                ) : <div />}
                {next ? (
                  <a {...pageLink(next)} style={{ textDecoration: "none",
                    display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6,
                    background: "var(--sf)", border: "1px solid var(--bd)", borderRadius: "var(--radius, 8px)",
                    padding: "16px 20px", cursor: "pointer", textAlign: "right",
                    fontFamily: "var(--font-body)", transition: "border-color .3s ease, box-shadow .3s ease",
                    boxShadow: "0 2px 8px rgba(0,0,0,0.06)",
                  }}
                  >
                    <span style={{ fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", display: "flex", alignItems: "center", gap: 4 }}>
                      Next {isRtl ? <ArrowLeft /> : <ArrowRight />}
                    </span>
                    <span style={{ fontSize: 14, fontWeight: 500, color: "var(--tx)" }}>{next.title}</span>
                  </a>
                ) : <div />}
              </div>
              </>
              )}
            </main>

            {/* TOC (TOM-52) */}
            {overrides?.Toc ? (
              showToc && filteredHeadings.length >= 2 && wide && (
                <overrides.Toc
                  headings={filteredHeadings}
                  activeHeadingId={activeHeadingId}
                  onScrollToHeading={scrollToHeading}
                />
              )
            ) : (
            showToc && filteredHeadings.length >= 2 && wide && (
              <aside data-testid="toc-sidebar" style={{ width: 200, padding: isRtl ? "40px 0 40px 16px" : "40px 16px 40px 0", position: "sticky", top: 0, alignSelf: "flex-start", flexShrink: 0 }}>
                <div style={{ fontSize: 10, fontWeight: 600, textTransform: "uppercase", letterSpacing: ".1em", color: "var(--txM)", marginBottom: 12, fontFamily: "var(--font-code)" }}>On this page</div>
                <nav aria-label="Table of contents" style={{ [isRtl ? "borderRight" : "borderLeft"]: "1px solid var(--bd)", [isRtl ? "paddingRight" : "paddingLeft"]: 0 }}>
                  {filteredHeadings.map((h, i) => {
                    const isActive = activeHeadingId === h.id;
                    return (
                      <a
                        key={i}
                        href={`#${h.id}`}
                        onClick={(e) => scrollToHeading(e, h.id)}
                        data-testid={`toc-link-${h.id}`}
                        style={{
                          display: "block", fontSize: 12,
                          color: isActive ? "var(--ac)" : "var(--txM)",
                          fontWeight: isActive ? 500 : 400,
                          textDecoration: "none",
                          padding: "4px 12px",
                          [isRtl ? "paddingRight" : "paddingLeft"]: 12 + (h.depth - 2) * 12,
                          lineHeight: 1.4,
                          transition: "color .15s, font-weight .15s",
                          [isRtl ? "borderRight" : "borderLeft"]: isActive ? "2px solid var(--ac)" : "2px solid transparent",
                          [isRtl ? "marginRight" : "marginLeft"]: -1,
                        }}
                      >{h.text}</a>
                    );
                  })}
                </nav>
              </aside>
            )
            )}
          </div>
        </div>
      </div>

      {/* Footer override */}
      {overrides?.Footer && (
        <overrides.Footer
          config={config}
          navigation={navigation}
          currentPageId={currentPageId}
          onNavigate={onNavigate}
        />
      )}

      {chat.available && (
        <ChatLauncher chat={chat} mobile={mobile} version={currentVersion}
          locale={i18n ? currentLocale : undefined}
          onNavigate={navigateToHref}
          onSearch={question => { setSearchQuery(question); setSearch(true); }}
        />
      )}

      {/* Search Modal (TOM-16: branch on provider) */}
      {searchOpen && config.search?.provider === "algolia" && config.search.appId && config.search.apiKey && config.search.indexName ? (
        <AlgoliaSearchModal
          initialQuery={searchQuery}
          appId={config.search.appId}
          apiKey={config.search.apiKey}
          indexName={config.search.indexName}
          onSelect={href => selectSearchResult({ href })}
          onClose={closeSearch}
        />
      ) : searchOpen ? (
        <SearchModal
          allPages={allPages}
          basePath={basePath}
          onSelect={selectSearchResult}
          onClose={closeSearch}
          mobile={mobile}
          initialQuery={searchQuery}
          onAsk={config.search?.ai && chat.available ? question => {
            closeSearch();
            chat.show(question);
          } : undefined}
        />
      ) : null}

      {zoom && (
        <dialog ref={zoomDialog} className="tome-zoom" aria-label="Zoomed image"
          onCancel={() => setZoom(null)} onClick={() => setZoom(null)}>
          <button type="button" aria-label="Close image">×</button>
          <div tabIndex={0}>
            <img src={zoom.currentSrc || zoom.src} alt={zoom.alt} />
          </div>
        </dialog>
      )}
    </div>
  );
}

// ── SEARCH RESULT TYPE (TOM-15) ──────────────────────────
type SearchTarget = { href: string } | { id: string };
type SearchResult = SearchTarget & {
  title: string;
  excerpt?: string;
};

// ── SEARCH MODAL (TOM-15) ────────────────────────────────
function SearchModal({ allPages, basePath, onSelect, onClose, mobile, initialQuery, onAsk }: {
  allPages: Array<{ id: string; title: string; description?: string }>;
  basePath: string;
  onSelect: (result: SearchTarget) => void;
  onClose: () => void;
  mobile?: boolean;
  initialQuery: string;
  onAsk?: (question: string) => void;
}) {
  // Each edit is a distinct search, even if the reader types back to the same text.
  const [query, setQuery] = useState({ text: initialQuery, edited: false });
  const [matches, setMatches] = useState<{
    query: typeof query;
    items: SearchResult[];
    usingFallback: boolean;
  } | null>(null);
  const [selection, setSelection] = useState<number | "ask" | null>(null);
  const pagefindReady = useRef<Promise<PagefindClient | null>>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Try to initialize Pagefind on mount
  useEffect(() => {
    pagefindReady.current = initPagefind(basePath);
  }, [basePath]);

  const dialog = useRef<HTMLDialogElement>(null);
  const listId = React.useId();
  useLayoutEffect(() => {
    const panel = dialog.current!;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.showModal();
    inputRef.current?.focus({ preventScroll: true });
    return () => {
      panel.close();
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    if (mobile) return fitMobileDialog(dialog.current!);
  }, [mobile]);

  // Fallback search: filter allPages by title/description
  const fallbackSearch = useCallback((query: string): SearchResult[] => {
    if (!query.trim()) return [];
    const ql = query.toLowerCase();
    return allPages
      .filter(p => p.title.toLowerCase().includes(ql) || (p.description || "").toLowerCase().includes(ql))
      .slice(0, 8)
      .map(p => ({ id: p.id, title: p.title, excerpt: p.description }));
  }, [allPages]);

  // Search handler: use Pagefind if available, otherwise fallback
  const doSearch = useCallback(async (query: string, pagefind: PagefindClient | null) => {
    // Try Pagefind first
    if (pagefind) {
      try {
        const search = await pagefind.search(query);
        const items: SearchResult[] = [];
        for (const result of search.results.slice(0, 8)) {
          const data = await result.data();
          items.push({
            href: data.url,
            title: data.meta?.title || data.url,
            excerpt: data.excerpt || undefined,
          });
        }
        return items;
      } catch {
        // Pagefind search failed, fall through to fallback
      }
    }

    // Fallback: client-side filtering
    return fallbackSearch(query);
  }, [fallbackSearch]);

  // Debounced search on query change
  useEffect(() => {
    if (!query.text.trim()) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const pagefind = await pagefindReady.current;
      if (cancelled) return;
      const items = await doSearch(query.text, pagefind);
      if (cancelled) return;
      setMatches({ query, items, usingFallback: !pagefind });
      setSelection(previous => previous === "ask" ? "ask" : null);
      if (query.edited) (window as any).__tome?.trackSearch(query.text, items.length);
    }, 120);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, doSearch, basePath]);

  const results = matches?.items ?? [];
  const current = matches?.query === query;
  const question = query.text.trim();
  const ask = onAsk && question ? () => onAsk(question) : undefined;
  const count = results.length + (ask ? 1 : 0);
  // No default selection while pending. An explicit Ask choice survives late results.
  const selected = selection === "ask" ? results.length : selection ?? (current ? 0 : -1);
  const activeId = selected >= 0 && selected < count ? listId + "-" + selected : undefined;
  useLayoutEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId, matches]);

  // Keyboard navigation
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || !count) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = Math.max(0, Math.min(selected + (e.key === "ArrowDown" ? 1 : -1), count - 1));
      setSelection(next === results.length ? "ask" : next);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (selected === results.length) ask?.();
      else if (results[selected]) onSelect(results[selected]);
    }
  }, [results, selected, onSelect, count, ask]);

  return (
    <dialog ref={dialog} aria-label="Search documentation" className="tome-search"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      onKeyDown={event => {
        if (event.key !== "Tab") return;
        event.preventDefault();
        if (event.target === inputRef.current) dialog.current?.querySelector("button")?.focus();
        else inputRef.current?.focus();
      }}
      style={{
        position: "fixed", inset: 0, margin: 0, padding: 0, border: 0, boxSizing: "border-box",
        width: "100%", maxWidth: "none", height: "100dvh", maxHeight: "none", color: "var(--tx)",
        background: "transparent", display: "flex",
        alignItems: mobile ? "stretch" : "flex-start",
        justifyContent: "center", paddingTop: mobile ? "env(safe-area-inset-top)" : "12vh",
      }}>
      <style>{`
        .tome-search::backdrop { background: rgba(0,0,0,.55); backdrop-filter: blur(6px); }
        .tome-search kbd { display: none; }
        @media (hover: hover) and (pointer: fine) { .tome-search kbd { display: inline; } }
      `}</style>
      <div style={{
        background: "var(--sf)", border: mobile ? "none" : "1px solid var(--bd)", borderRadius: mobile ? 0 : "var(--radius, 2px)",
        width: "100%", maxWidth: mobile ? "100%" : 520, boxShadow: mobile ? "none" : "0 24px 80px rgba(0,0,0,0.4)",
        maxHeight: "100%", overflow: "auto", overscrollBehavior: "contain", display: "flex", flexDirection: "column" as const,
        ...(mobile ? { height: "100%" } : {}),
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "4px 12px 4px 18px", borderBottom: "1px solid var(--bd)" }}>
          <SearchIcon />
          <input ref={inputRef} value={query.text} onChange={e => {
            const text = e.target.value;
            setQuery({ text, edited: true });
            if (!text.trim()) setMatches(null);
            setSelection(null);
          }}
            role="combobox" aria-label="Search documentation" aria-autocomplete="list"
            aria-expanded={count > 0} aria-controls={listId} aria-activedescendant={activeId}
            onKeyDown={handleKeyDown}
            placeholder="Search documentation..."
            style={{ flex: 1, minWidth: 0, background: "none", border: "none", outline: "none", color: "var(--tx)", fontSize: 16, fontFamily: "var(--font-body)" }}
          />
          <kbd style={{ fontFamily: "var(--font-code)", fontSize: 10, color: "var(--txM)", background: "var(--cdBg)", padding: "2px 6px", borderRadius: 2, border: "1px solid var(--bd)" }}>ESC</kbd>
          <button type="button" aria-label="Close search" onClick={onClose}
            style={{ minWidth: 44, minHeight: 44, fontSize: 24, color: "inherit", background: "none", border: 0, cursor: "pointer" }}>×</button>
        </div>
        <div role="status" aria-live="polite" style={current && !results.length
          ? { padding: "32px 18px", textAlign: "center", color: "var(--txM)", fontSize: 14 }
          : { position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" }}>
          {current && (results.length ? `${results.length} result${results.length === 1 ? "" : "s"}` : "No results found")}
        </div>
        <div id={listId} role="listbox" aria-label="Search results" hidden={!count}
          style={{ display: count ? "flex" : "none", flexDirection: "column", minHeight: 0, flex: mobile ? 1 : undefined }}>
          {results.length > 0 && <div style={{ padding: 6, maxHeight: mobile ? "none" : 360, overflow: "auto", flex: mobile ? 1 : undefined }}>
            {results.map((r, i) => (
              <button role="option" tabIndex={-1} id={listId + "-" + i} aria-selected={i === selected}
                key={r.title + i} onClick={() => onSelect(r)} style={{
                display: "block", width: "100%", textAlign: "start",
                background: i === selected ? "var(--acD)" : "none",
                border: "none", borderRadius: "var(--radius, 2px)", padding: "10px 14px", cursor: "pointer", color: "var(--tx)",
                fontFamily: "var(--font-body)",
              }}
              onPointerMove={e => { if (e.pointerType === "mouse") setSelection(i); }}
              >
                <div style={{ fontWeight: 500, fontSize: 14, marginBottom: 2 }}>{r.title}</div>
                {r.excerpt && <div style={{
                  fontSize: 12, color: "var(--txM)", lineHeight: 1.3,
                }} dangerouslySetInnerHTML={{ __html: r.excerpt }} />}
              </button>
            ))}
          </div>}
          {matches?.usingFallback && results.length > 0 && (
            <div role="presentation" style={{ padding: "6px 18px 10px", fontSize: 11, color: "var(--txM)", textAlign: "center" }}>
              Showing title matches only.
            </div>
          )}
          {ask && (
            <button role="option" tabIndex={-1} id={listId + "-" + results.length} aria-selected={selected === results.length}
              onPointerMove={e => { if (e.pointerType === "mouse") setSelection("ask"); }} onClick={ask}
              style={{ textAlign: "start", padding: "12px 18px", flexShrink: 0, minHeight: 44, cursor: "pointer",
                background: selected === results.length ? "var(--acD)" : "transparent", color: "var(--tx)",
                font: "inherit", fontSize: 14, border: "none", borderTop: "1px solid var(--bd)",
                overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
              <strong>Ask AI:</strong> {question}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}

export default Shell;
