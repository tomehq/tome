import { DeploymentHistory, type Deployment } from "./DeploymentHistory";
import type { AnalyticsSummary } from "../../api/src/analytics-summary.js";
import React, { useState, useEffect, useCallback } from "react";
import DocsUpdates from "./DocsUpdates";
import ChatPage from "./ChatPage";

const EditorPage = React.lazy(() => import("./EditorPage").catch(() => ({
  default: () => <div role="alert">
    The editor couldn’t load. <button className="btn-ghost" onClick={() => window.location.reload()}>Try again</button>
  </div>,
})));

// ── Types ──────────────────────────────────────────────────

interface User {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  plan: string;
  hasBillingAccount: boolean;
  needsEmailCheck?: boolean;
  createdAt: string;
}

interface Project {
  shared?: boolean;
  passwordRequired?: boolean;
  ssoEnabled?: boolean;
  id: string;
  slug: string;
  name: string;
  deployStatus: string | null;
  lastDeployAt: string | null;
  fileCount: number;
  totalSize: number;
  url: string | null;
  createdAt: string;
}

interface DomainStatus {
  domain: string;
  verified: boolean;
  sslStatus: string;
  dnsRecords: { type: string; name: string; value: string; verified: boolean }[];
}

interface OAuthProvider {
  id: string;
  name: string;
  authorizeUrl: string;
}

type AuthState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "logged_out" }
  | { status: "logged_in"; token: string; user: User };

// ── API helper ─────────────────────────────────────────────

const API_URL = import.meta.env.VITE_API_URL ?? "https://api.tome.center";
const DEV_MOCK = import.meta.env.DEV && import.meta.env.VITE_MOCK === "1";

const MOCK_USER: User = {
  id: "usr_1", email: "dev@tome.center", name: "Dev User",
  plan: "cloud", hasBillingAccount: true, avatarUrl: null, createdAt: "2025-01-15T00:00:00Z",
};
const MOCK_PROJECTS: Project[] = [
  { id: "prj_1", slug: "acme-docs", name: "Acme Docs", passwordRequired: false, deployStatus: "live", lastDeployAt: "2026-03-14T12:00:00Z", fileCount: 42, totalSize: 1048576, url: "https://acme-docs.tome.sh", createdAt: "2025-06-01T00:00:00Z" },
  { id: "prj_2", slug: "internal-wiki", name: "Internal Wiki", passwordRequired: false, deployStatus: "building", lastDeployAt: "2026-03-15T08:00:00Z", fileCount: 18, totalSize: 524288, url: null, createdAt: "2025-09-20T00:00:00Z" },
];
const MOCK_DEPLOYMENTS: Deployment[] = [
  { id: "dpl_1", status: "live", fileCount: 42, totalSize: 1048576, createdAt: "2026-03-14T12:00:00Z", finalizedAt: "2026-03-14T12:01:30Z", url: "https://acme-docs.tome.sh" },
  { id: "dpl_2", status: "superseded", fileCount: 40, totalSize: 1024000, createdAt: "2026-03-12T09:00:00Z", finalizedAt: "2026-03-12T09:01:00Z", url: "https://acme-docs--dpl_2.tome.sh" },
];
const MOCK_DATA: Record<string, unknown> = {
  "/api/auth/me": MOCK_USER,
  "/api/chat/projects/": { enabled: true, used: 123, limit: 500, resetsAt: "2027-01-01T00:00:00Z", questions: [], next: null },
  "/api/deploy/projects": MOCK_PROJECTS,
  "/api/analytics": { totalPageViews: 12453, uniqueVisitors: 3891, topReferrers: [], viewsByDay: [], totalSearches: 0, topSearchQueries: [], zeroResultQueries: [], thumbsUp: 0, thumbsDown: 0, feedback: [], topPages: [{ url: "/quickstart", views: 2341 }, { url: "/guides/search", views: 1102 }, { url: "/reference/config", views: 890 }] },
};
class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function api<T>(
  path: string,
  opts: { method?: string; body?: unknown; token?: string } = {},
): Promise<T> {
  if (DEV_MOCK) {
    if (path.includes("/deployments")) return MOCK_DEPLOYMENTS as T;
    if (path.startsWith("/api/domains")) return [] as T;
    if (path.startsWith("/api/github/status")) return { connected: false } as T;
    if (path.startsWith("/api/sso/config")) throw new ApiError(404, "SSO not configured");
    if (path.startsWith("/api/roles")) return { roles: [] } as T;
    const mockKey = Object.keys(MOCK_DATA).find((k) => path.startsWith(k));
    if (mockKey) return MOCK_DATA[mockKey] as T;
    return {} as T;
  }
  const res = await fetch(`${API_URL}${path}`, {
    method: opts.method ?? "GET",
    headers: {
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
  }).catch(() => {
    throw new ApiError(0, "Could not reach Tome. Check your connection and try again.");
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const message = typeof body?.error === "string" && body.error.trim();
    throw new ApiError(res.status, message || `Tome could not complete the request (${res.status}). Try again.`);
  }
  if (res.status === 204) return undefined as T;
  return res.json().catch(() => {
    throw new ApiError(res.status, "Could not read the response from Tome. Try again.");
  });
}

// Pages remount on route changes. Keep the last result visible during a refresh.
function useSection<T>(label: string, load: () => Promise<T>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const request = React.useRef(0);

  async function reload() {
    const id = ++request.current;
    setLoading(true);
    setError("");
    try {
      const result = await load();
      if (result === undefined) throw new Error("Tome returned an empty response.");
      if (id === request.current) setData(result);
    } catch (err) {
      if (id === request.current) setError((err as Error).message);
    } finally {
      if (id === request.current) setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
    return () => { request.current++; };
  }, []);

  const notice = error ? (
    <div role="alert">
      <p>Could not load {label}. {error}</p>
      <button className="btn-ghost" onClick={reload}>Try again</button>
    </div>
  ) : loading && data === undefined ? <p role="status">Loading {label}…</p> : null;
  return { data, setData, loading, error, reload, notice };
}

// ── Icons ──────────────────────────────────────────────────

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

const GitHubIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 0C5.37 0 0 5.37 0 12c0 5.3 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61-.546-1.385-1.335-1.755-1.335-1.755-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.605-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 21.795 24 17.295 24 12 24 5.37 18.63 0 12 0z" />
  </svg>
);

const GoogleIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24">
    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4" />
    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
  </svg>
);

const ExternalLinkIcon = () => (
  <svg className="external-link-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" />
  </svg>
);

// ── Theme tokens ───────────────────────────────────────────

const THEMES = {
  light: {
    "--bg": "#f5f2ed", "--sf": "#ffffff", "--sfH": "#eeece6",
    "--bd": "#ddd9d0", "--bdA": "#c8c3b8", "--bdLight": "#e8e4dc",
    "--tx": "#1a1716", "--tx2": "#4a443e", "--txM": "#696360",
    "--accent": "#8b3a2f", "--accentLight": "#a34838",
    "--accentFaint": "rgba(139,58,47,0.08)", "--accentGlow": "rgba(139,58,47,0.25)",
    "--coralBtn": "#8b3a2f", "--coral": "#8b3a2f",
    "--coralD": "rgba(139,58,47,0.08)", "--coralT": "#a34838",
    "--green": "#166534", "--yellow": "#854d0e", "--red": "#b01919",
    "--cdBg": "#edeae4", "--cdTx": "#3a3530", "--cdBd": "#ddd9d0",
    "--shadowColor": "rgba(0,0,0,0.18)", "--shadowHeavy": "rgba(0,0,0,0.3)",
    "--shadowFloat": "0 8px 32px rgba(0,0,0,0.14), 0 3px 12px rgba(0,0,0,0.1), 0 0 1px rgba(0,0,0,0.12)",
    "--shadowFloatHover": "0 20px 60px rgba(0,0,0,0.22), 0 8px 28px rgba(0,0,0,0.14), 0 0 1px rgba(0,0,0,0.12)",
    "--btnGlow": "rgba(0,0,0,0.2)",
  },
  dark: {
    "--bg": "#080c1f", "--sf": "#0e1333", "--sfH": "#141940",
    "--bd": "#1a2050", "--bdA": "#252d66", "--bdLight": "#252d66",
    "--tx": "#e8e6f0", "--tx2": "#b5b1c8", "--txM": "#9490ae",
    "--accent": "#ff6b4a", "--accentLight": "#ff8a70",
    "--accentFaint": "rgba(255,107,74,0.1)", "--accentGlow": "rgba(255,107,74,0.3)",
    "--coralBtn": "#ac351b", "--coral": "#ff6b4a",
    "--coralD": "rgba(255,107,74,0.1)", "--coralT": "#ff8a70",
    "--green": "#22c55e", "--yellow": "#eab308", "--red": "#f87171",
    "--cdBg": "#0a0e27", "--cdTx": "#b8b4cc", "--cdBd": "#1a2050",
    "--shadowColor": "rgba(0,0,0,0.4)", "--shadowHeavy": "rgba(0,0,0,0.6)",
    "--shadowFloat": "0 8px 32px rgba(0,0,0,0.5), 0 3px 12px rgba(0,0,0,0.35), 0 0 1px rgba(0,0,0,0.4)",
    "--shadowFloatHover": "0 20px 60px rgba(0,0,0,0.6), 0 8px 28px rgba(0,0,0,0.4), 0 0 1px rgba(0,0,0,0.5)",
    "--btnGlow": "rgba(0,0,0,0.4)",
  },
} as const;

// ── Plans ──────────────────────────────────────────────────

const PLANS: Record<string, { name: string; price: string; features: string[] }> = {
  community: { name: "Community", price: "Free", features: ["10 deploys/mo", "Pagefind search", "Community support"] },
  cloud: { name: "Cloud", price: "$19.99/mo", features: ["Unlimited deploys", "AI chat (500 answers/month)", "1 custom domain", "Analytics", "Priority support"] },
  team: { name: "Team", price: "$49.99/mo", features: ["Everything in Cloud", "AI chat (2,000 answers/month)", "Unlimited custom domains", "SSO", "Team collaboration"] },
};

// ── CSS ────────────────────────────────────────────────────

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,400;0,500;0,600;0,700;1,300;1,400;1,500;1,600;1,700&family=Inter:wght@300;400;500;600&family=Fira+Code:wght@400;500&display=swap');

*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{color:var(--tx)}
:root{--viewport-height:100vh}
@supports (height:100dvh){:root{--viewport-height:100dvh}}
.dash-main{
  min-width:0;overflow-wrap:anywhere;
  padding:40px calc(48px + env(safe-area-inset-right)) calc(40px + env(safe-area-inset-bottom)) 48px;
}
.dash-sidebar{
  width:calc(220px + env(safe-area-inset-left));
  padding:max(24px, env(safe-area-inset-top)) 16px calc(24px + env(safe-area-inset-bottom)) calc(16px + env(safe-area-inset-left));
}
.dash-logo,.back-link,.action-link-white,.deploy-status a,.login-logo{display:inline-flex;align-items:center}
.back-link{color:var(--txM);text-decoration:none;transition:color .2s;flex-shrink:0}
.ring-glow,.ring-spin{opacity:0}
.project-card{position:relative;height:100%;padding:24px}
.project-link{position:absolute;inset:0;z-index:1;border-radius:12px}
.project-card button{position:relative;z-index:2}
.liquid-ring :is(.btn-oauth,.project-link):focus-visible{outline-offset:-4px}
.card-accent :focus-visible{outline-color:currentColor}
.field-label{display:block;font:11px Inter,sans-serif;color:var(--txM);text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px}
.table-number{text-align:right;font-variant-numeric:tabular-nums;padding-right:12px}
[role=alert]{color:var(--red)}

@keyframes revealUp{
  from{opacity:0;transform:translateY(16px)}
  to{opacity:1;transform:translateY(0)}
}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.4}}
@keyframes liquidSpin{
  0%{transform:translate(-50%,-50%) rotate(0deg)}
  100%{transform:translate(-50%,-50%) rotate(360deg)}
}

/* Focus visible for keyboard navigation */
a:focus-visible,button:focus-visible{outline:2px solid var(--coral);outline-offset:2px;border-radius:4px}
.dash-sidebar a, .dash-sidebar button { min-height: 44px; }
.chat-page :is(a,button) { min-width: 44px; min-height: 44px; touch-action: manipulation; scroll-margin-block: 84px; }
.chat-page a { display: inline-flex; align-items: center; color: var(--coral); text-underline-offset: 3px; }
.chat-page a.btn-primary { color: white; }
.chat-page button:disabled { cursor: wait; }
.chat-filter { padding: 0 16px; background: none; border: none; border-bottom: 2px solid transparent; font: inherit; color: var(--tx2); cursor: pointer; }
.chat-filter[aria-pressed=true] { border-color: var(--coral); color: var(--coral); font-weight: 600; }

/* Reduced motion */
@media(prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:0.01ms!important;animation-iteration-count:1!important;transition-duration:0.01ms!important}
}

.rv{animation:revealUp .5s cubic-bezier(.22,1,.36,1) both}

.input-field{
  width:100%;padding:10px 14px;background:var(--sf);color:var(--tx);
  border:1px solid var(--bd);border-radius:6px;font-family:Inter,sans-serif;
  font-size:14px;outline:none;transition:border-color .2s;
}
.input-field:focus{border-color:var(--coral)}
.input-field::placeholder{color:var(--txM)}

.btn-primary,.btn-ghost,.btn-oauth{
  transition-duration:.4s;transition-timing-function:cubic-bezier(.34,1.56,.64,1);
}
.btn-primary{
  display:inline-flex;align-items:center;justify-content:center;gap:8px;
  padding:12px 24px;background:var(--coralBtn);color:#fff;border:none;border-radius:6px;
  font-family:Inter,sans-serif;font-size:14px;font-weight:600;
  cursor:pointer;text-decoration:none;
  box-shadow:var(--shadowFloat);
  transition-property:box-shadow,transform;
}
.btn-primary:active{transform:translateY(0);box-shadow:0 2px 8px var(--shadowColor);transition:box-shadow .12s ease,transform .12s ease}
.btn-primary:disabled{background:var(--bd);color:var(--tx2);cursor:not-allowed;transform:none;box-shadow:none}

.btn-ghost{
  display:inline-flex;align-items:center;justify-content:center;gap:8px;
  padding:12px 24px;background:transparent;color:var(--tx);
  border:1px solid var(--bd);border-radius:6px;font-family:Inter,sans-serif;
  font-size:14px;font-weight:500;cursor:pointer;text-decoration:none;
  box-shadow:var(--shadowFloat);
  transition-property:border-color,box-shadow,transform,color;
}
.btn-danger{color:var(--red);border-color:color-mix(in srgb, var(--red) 30%, transparent)}

.card-accent{transition:filter .4s ease}
.btn-ghost:active{box-shadow:0 2px 8px var(--shadowColor)}

.btn-sm{padding:6px 14px;font-size:12px}

.btn-oauth{
  display:flex;align-items:center;justify-content:center;gap:10px;
  width:100%;padding:12px 16px;background:var(--sf);color:var(--tx);
  border:1px solid var(--bd);border-radius:6px;font-family:Inter,sans-serif;
  font-size:14px;font-weight:500;cursor:pointer;text-decoration:none;
  box-shadow:var(--shadowFloat);
  transition-property:border-color,box-shadow;
}
.btn-oauth:active{box-shadow:0 2px 8px var(--shadowColor)}

.nav-link{
  color:var(--txM);text-decoration:none;font-size:14px;
  font-family:Inter,sans-serif;font-weight:400;
  transition:color .2s;cursor:pointer;background:none;border:none;
}

.action-link{
  color:var(--coral);text-decoration:none;font-family:Inter,sans-serif;
  font-size:13px;font-weight:500;display:inline-flex;align-items:center;gap:4px;
  transition:transform .3s cubic-bezier(.34,1.56,.64,1),letter-spacing .3s ease;
  transform-origin:left center;
}
.action-link-white{
  color:#fff;text-decoration:none;font-family:Inter,sans-serif;font-size:13px;font-weight:500;
  margin-top:16px;
  transition:transform .3s cubic-bezier(.34,1.56,.64,1),letter-spacing .3s ease;
  transform-origin:left center;
}

.deploy-status{
  font:600 11px Inter,sans-serif;text-transform:uppercase;letter-spacing:.5px;
  padding:3px 10px;border-radius:4px;justify-self:start;
  background:var(--coralD);color:var(--txM)
}
.deploy-status.status-live{background:color-mix(in srgb, var(--green) 10%, transparent);color:var(--green)}
.deploy-status.status-failed{background:color-mix(in srgb, var(--red) 10%, transparent);color:var(--red)}
.deploy-status a{color:inherit}

.card{
  background:var(--sf);border:1px solid var(--bd);border-radius:12px;padding:24px;
  box-shadow:var(--shadowFloat);
  transition:box-shadow .4s cubic-bezier(.34,1.56,.64,1);
}

.stat-card{
  background:var(--sf);border:1px solid var(--bd);border-radius:12px;padding:20px;
  text-align:center;box-shadow:var(--shadowFloat);
}

.token-box{
  background:var(--cdBg);border:1px solid var(--cdBd);border-radius:6px;padding:12px 16px;
  font-family:"Fira Code",monospace;font-size:13px;color:var(--cdTx);
  display:flex;align-items:center;gap:12px;
}

.dns-record{
  background:var(--cdBg);border:1px solid var(--cdBd);border-radius:6px;padding:10px 14px;
  font-family:"Fira Code",monospace;font-size:12px;color:var(--cdTx);
  margin:4px 0;
}

.table-header{
  display:grid;padding:8px 0;border-bottom:1px solid var(--bd);
  font-size:11px;text-transform:uppercase;letter-spacing:1px;
  font-family:Inter,sans-serif;color:var(--txM);font-weight:600;
}
.table-row{
  display:grid;padding:12px 0;border-bottom:1px solid var(--bd);
  font-size:13px;font-family:Inter,sans-serif;color:var(--tx2);
  align-items:center;
}

.code-snippet{
  background:var(--cdBg);border:1px solid var(--cdBd);border-radius:6px;padding:14px 16px;
  font-family:"Fira Code",monospace;font-size:12.5px;color:var(--cdTx);
  line-height:1.6;overflow-x:auto;
}

@media (hover: hover) and (pointer: fine) {
  .chat-filter:hover,.back-link:hover{color:var(--coral)}
  .dash-bottom button:hover{border-color:var(--coral)!important;color:var(--coral)!important;transform:scale(1.03)}
  .liquid-ring:hover .ring-spin{opacity:1}
  .liquid-ring:hover .ring-glow{opacity:.15}
  .liquid-ring:hover .ring-glow-accent{opacity:.25}
  .btn-primary:hover:not(:active,:disabled){box-shadow:var(--shadowFloatHover);transform:translateY(-2px)}
  .btn-ghost:hover:not(:active,:disabled){border-color:var(--coral);box-shadow:var(--shadowFloatHover);transform:translateY(-2px)}
  .btn-danger:hover{border-color:var(--red) !important;color:var(--red) !important}
  .card-accent:hover{filter:brightness(1.05)}
  .btn-on-accent:hover{border-color:#fff !important;box-shadow:0 8px 30px rgba(0,0,0,0.25) !important}
  .btn-oauth:hover:not(:active,:disabled){border-color:var(--coral);box-shadow:var(--shadowFloatHover)}
  .nav-link:hover{color:var(--coral)}
  .action-link:hover,.project-card:hover .action-link{transform:scale(1.04);letter-spacing:0.2px}
  .action-link-white:hover{transform:scale(1.04);letter-spacing:0.2px}
  .card:hover{box-shadow:var(--shadowFloatHover)}
  .table-row:hover{background:var(--coralD);border-radius:6px}
}

@media (pointer: coarse) {
  a,button,.input-field{min-width:44px;min-height:44px;touch-action:manipulation}
  .input-field{font-size:16px}
}

/* ── Responsive ────────────────────────────────── */

/* Tablet / half-screen: icon-only sidebar */
@media (max-width: 1200px) and (min-width: 768px) {
  .dash-sidebar {
    width: calc(60px + env(safe-area-inset-left)); padding: 16px 8px calc(16px + env(safe-area-inset-bottom)) calc(8px + env(safe-area-inset-left)); align-items: center !important;
  }
  .dash-sidebar .dash-logo { justify-content: center; padding: 0 !important; }
  .dash-sidebar .dash-logo-text { display: none !important; }
  .dash-sidebar > nav a span { display: none !important; }
  .dash-sidebar > nav a { padding: 10px !important; justify-content: center !important; border-radius: 8px !important; }
  .dash-sidebar > nav a svg.external-link-icon { display: none !important; }
  .dash-sidebar > div:nth-child(3) { display: none !important; } /* hide divider */
  .dash-sidebar .dash-user-name { display: none !important; }
  .dash-sidebar .dash-bottom { align-items: center !important; }
  .dash-sidebar .dash-bottom a { justify-content: center !important; }
  .dash-sidebar .dash-bottom button { justify-content: center !important; }
  .dash-sidebar .dash-bottom button span { display: none !important; }
  .dash-main { padding: 32px calc(20px + env(safe-area-inset-right)) calc(32px + env(safe-area-inset-bottom)) 20px; }
}

@media (max-width: 767px) {
  /* Sidebar: collapse to bottom nav on mobile */
  .dash-layout { flex-direction: column !important; }
  .dash-sidebar {
    width: 100% !important; height: auto !important; position: fixed !important;
    bottom: 0 !important; top: auto !important; flex-direction: row !important;
    padding: 6px env(safe-area-inset-right) calc(6px + env(safe-area-inset-bottom)) env(safe-area-inset-left); border-right: none !important;
    border-top: 1px solid var(--bd) !important; z-index: 100 !important;
    justify-content: center !important; align-items: center !important;
    gap: 0 !important;
  }
  /* Hide: logo, divider, external links nav, spacer, bottom user section */
  .dash-sidebar > a:first-child { display: none !important; }
  .dash-sidebar > nav:last-of-type { display: none !important; }
  .dash-sidebar > div { display: none !important; }
  /* Main nav: horizontal centered icons */
  .dash-sidebar > nav:first-of-type {
    margin-top: 0 !important; display: flex !important; flex-direction: row !important; gap: 0 !important;
    width: 100% !important; justify-content: center !important;
  }
  .dash-sidebar > nav:first-of-type a {
    padding: 12px 16px !important; font-size: 0 !important;
    display: flex !important; align-items: center !important; justify-content: center !important;
    min-width: 44px !important; min-height: 44px !important;
    background: none !important;
  }
  .dash-sidebar > nav:first-of-type a span { display: none !important; }
  .dash-sidebar > nav:first-of-type a svg { margin: 0 !important; }

  /* Main content */
  .dash-main { padding: 24px calc(16px + env(safe-area-inset-right)) calc(80px + env(safe-area-inset-bottom)) calc(16px + env(safe-area-inset-left)); }
  html { scroll-padding-bottom: calc(58px + env(safe-area-inset-bottom)); }
  /* Danger Zone: stack text + button */
  .dash-danger-card { flex-direction: column !important; align-items: flex-start !important; gap: 12px !important; }
  .dash-danger-card button { align-self: flex-start !important; }

  /* Domain card actions: wrap */
  .dash-domain-header { flex-direction: column !important; align-items: flex-start !important; gap: 8px !important; }

  /* Tables */
  .deploy-table-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; }
  .table-header, .table-row { font-size: 11px !important; }

  /* Steps */
  .step-buttons { flex-wrap: wrap !important; }
  .step-buttons button { flex: 1 1 45% !important; min-width: 0 !important; }

  /* Token */
  .token-box { flex-wrap: wrap; }

  .dash-grid { grid-template-columns: minmax(0, 1fr) !important; }

  /* Settings info grid */
  .dash-settings-grid { grid-template-columns: 1fr !important; }

}

@media (max-width: 480px) {
  .step-buttons button { flex: 1 1 100% !important; }
  .card { padding: 16px !important; }
  .stat-card { padding: 14px !important; }
}
`;

// ── Utilities ──────────────────────────────────────────────

function timeAgo(dateStr: string | null): string {
  if (!dateStr) return "Never";
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

// ── Router ─────────────────────────────────────────────────

const BASE = "/dashboard";

function matchRoute(path: string): { page: string; params: Record<string, string> } {
  const route = path.replace(BASE, "") || "/";
  const projectPage = route.match(/^\/project\/([^/]+)\/(editor|chat)$/);
  if (projectPage) {
    return { page: projectPage[2], params: { slug: projectPage[1] } };
  }
  if (route.startsWith("/project/")) {
    return { page: "project", params: { slug: route.slice(9) } };
  }
  const pages: Record<string, string> = {
    "/": "projects",
    "/login": "login",
    "/billing": "billing",
    "/settings": "settings",
  };
  return { page: pages[route] ?? "projects", params: {} };
}

function navigate(to: string, projectName?: string) {
  const path = to.startsWith(BASE) ? to : `${BASE}${to}`;
  window.history.pushState({ projectName }, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

// ── Login Page ─────────────────────────────────────────────

const OAUTH_SESSION_KEY = "tome_oauth";

function consumeOAuthProvider(state: string | null): string | null {
  try {
    const stored = sessionStorage.getItem(OAUTH_SESSION_KEY);
    sessionStorage.removeItem(OAUTH_SESSION_KEY);
    if (!stored || !state) return null;

    const pending = JSON.parse(stored);
    if (pending?.state !== state) return null;
    return pending.provider === "github" || pending.provider === "google" ? pending.provider : null;
  } catch {
    // Block the exchange if storage is unavailable or the saved request is corrupt.
    return null;
  }
}

function LoginPage({ onLogin }: { onLogin: (token: string, user: User) => void }) {
  const [oauthLoading, setOauthLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = useSection("sign-in options", async () => {
    const data = await api<{ providers: OAuthProvider[] }>("/api/auth/providers");
    return data.providers;
  });
  const providers = options.data;

  function startSignIn(event: React.MouseEvent<HTMLAnchorElement>, provider: OAuthProvider) {
    try {
      const url = new URL(provider.authorizeUrl);
      const state = crypto.randomUUID();
      url.searchParams.set("state", state);
      sessionStorage.setItem(OAUTH_SESSION_KEY, JSON.stringify({ state, provider: provider.id }));
      event.currentTarget.href = url.href;
    } catch {
      event.preventDefault();
      setError("Could not start sign-in. Check your browser settings and try again.");
    }
  }

  // Handle OAuth callback on mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    if (code) {
      window.history.replaceState({}, "", window.location.pathname);
      const states = params.getAll("state");
      const provider = consumeOAuthProvider(states.length === 1 ? states[0] : null);
      if (!provider) {
        setError("We couldn't verify this sign-in request. Please sign in again.");
        return;
      }

      setOauthLoading(true);
      setError(null);

      const redirectUri = `${window.location.origin}/dashboard`;
      api<{ token: string; userId: string; email: string }>("/api/auth/oauth/callback", {
        method: "POST",
        body: { provider, code, redirectUri },
      })
        .then(async (data) => {
          const user = await api<User>("/api/auth/me", { token: data.token });
          onLogin(data.token, user);
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : "OAuth sign in failed");
          setOauthLoading(false);
        });
    }
  }, [onLogin]);

  if (oauthLoading) {
    return (
      <div style={{ minHeight: "var(--viewport-height)", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--bg)", padding: 24 }}>
        <div className="rv" style={{ textAlign: "center" }}>
          <span style={{ fontFamily: '"Cormorant Garamond", serif', fontStyle: "italic", fontSize: 36, color: "var(--tx)", fontWeight: 300 }}>
            Tome<span style={{ color: "var(--coral)" }}>.</span>
          </span>
          <p style={{ fontFamily: "Inter, sans-serif", fontSize: 14, color: "var(--txM)", marginTop: 24, animation: "pulse 2s infinite" }}>
            Completing sign in…
          </p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: "var(--viewport-height)", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--bg)", padding: 24 }}>
      <div className="rv" style={{ width: "100%", maxWidth: 400 }}>
        <div style={{ textAlign: "center", marginBottom: 40 }}>
          <a className="login-logo" href="/" style={{ textDecoration: "none" }}>
            <span style={{ fontFamily: '"Cormorant Garamond", serif', fontStyle: "italic", fontSize: 36, color: "var(--tx)", fontWeight: 300 }}>
              Tome<span style={{ color: "var(--coral)" }}>.</span>
            </span>
          </a>
        </div>
        <div style={{ border: "1px solid var(--bd)", background: "var(--sf)", padding: 32, borderRadius: 12, boxShadow: "0 4px 16px var(--shadowColor)" }}>
          <h1 style={{ fontWeight: 400, fontFamily: "Inter, sans-serif", fontSize: 14, color: "var(--txM)", marginBottom: 20 }}>
            Sign in to your account
          </h1>

          {error && (
            <p role="alert" style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--red)", marginBottom: 16 }}>{error}</p>
          )}

          {/* OAuth Providers */}
          {options.error ? options.notice : !providers ? (
            <p style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--txM)", textAlign: "center", padding: "16px 0", animation: "pulse 2s infinite" }}>
              Loading…
            </p>
          ) : providers.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {providers.map((p) => (
                <LiquidRing key={p.id} block radius={6} bg="var(--sf)">
                  <a
                    href={p.authorizeUrl}
                    onClick={(event) => startSignIn(event, p)}
                    className="btn-oauth"
                    style={{ borderRadius: 6, width: "100%" }}
                  >
                    {p.id === "github" && <GitHubIcon />}
                    {p.id === "google" && <GoogleIcon />}
                    Continue with {p.name}
                  </a>
                </LiquidRing>
              ))}
            </div>
          ) : (
            <p style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--txM)", textAlign: "center", padding: "16px 0" }}>
              No sign-in providers available. Please contact the administrator.
            </p>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 16, padding: "0 4px" }}>
          <p style={{ fontFamily: "Inter, sans-serif", fontSize: 12, color: "var(--txM)" }}>
            No account? One will be created automatically.
          </p>
          <a className="back-link" href="/" style={{ fontFamily: "Inter, sans-serif", fontSize: 12 }}>
            &larr; Home
          </a>
        </div>
      </div>
    </div>
  );
}

// ── Sidebar Icons ─────────────────────────────────────────

const ProjectsIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="3" width="20" height="18" rx="2" /><path d="M8 3v18" /><path d="M2 9h6" /><path d="M2 15h6" />
  </svg>
);

const BillingIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <rect x="1" y="4" width="22" height="16" rx="2" /><line x1="1" y1="10" x2="23" y2="10" />
  </svg>
);

const SettingsIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

const DocsIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
  </svg>
);

const HomeIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" />
  </svg>
);

// ── LiquidRing ────────────────────────────────────────────

function LiquidRing({ children, bg, radius = 6, block, style, onAccent }: {
  children: React.ReactNode;
  bg?: string;
  radius?: number;
  block?: boolean;
  style?: React.CSSProperties;
  onAccent?: boolean;
}) {
  const Tag = block ? "div" : "span";
  const InnerTag = block ? "div" : "span";

  const gradient = onAccent
    ? `conic-gradient(
      from 0deg,
      transparent 0%,
      transparent 35%,
      #000000 42%,
      #ffffff 50%,
      #000000 58%,
      transparent 65%,
      transparent 100%
    )`
    : `conic-gradient(
      from 0deg,
      transparent 0%,
      transparent 35%,
      #1a1a1a 42%,
      #777777 50%,
      #1a1a1a 58%,
      transparent 65%,
      transparent 100%
    )`;

  return (
    <Tag
      className="liquid-ring"
      style={{
        display: block ? "block" : "inline-flex",
        position: "relative",
        borderRadius: radius + 2,
        padding: 2,
        overflow: "hidden",
        background: bg ?? "transparent",
        boxShadow: "var(--shadowFloat)",
        transition: "box-shadow .4s ease",
        ...style,
      }}
    >
      <InnerTag className="ring-spin" style={{
        position: "absolute",
        top: "50%", left: "50%",
        width: "150%",
        height: block ? "150%" : "400%",
        background: gradient,
        transition: "opacity 0.4s ease",
        animation: "liquidSpin 6s linear infinite",
        pointerEvents: "none",
        zIndex: 0,
      }} />
      <InnerTag className={onAccent ? "ring-glow ring-glow-accent" : "ring-glow"} style={{
        position: "absolute",
        inset: -2,
        borderRadius: radius + 4,
        background: onAccent ? "#ffffff" : "#1a1a1a",
        filter: "blur(8px)",
        transition: "opacity 0.4s ease",
        pointerEvents: "none",
      }} />
      <InnerTag style={{ position: "relative", zIndex: 2, display: block ? "block" : "inline-flex", borderRadius: radius, overflow: "hidden", background: bg ?? "transparent", ...(block ? { height: "100%" } : {}) }}>
        {children}
      </InnerTag>
    </Tag>
  );
}

// ── Shell (sidebar layout) ────────────────────────────────

function Shell({
  user, isDark, setDark, children,
}: {
  user: User;
  isDark: boolean;
  setDark: (v: boolean) => void;
  children: React.ReactNode;
}) {
  const pathname = typeof window !== "undefined" ? window.location.pathname : BASE;
  const { page } = matchRoute(pathname);
  const inProjects = ["projects", "project", "editor", "chat"].includes(page);

  const sidebarLinkStyle = (active: boolean): React.CSSProperties => ({
    display: "flex", alignItems: "center", gap: 12, padding: "10px 16px",
    borderRadius: 8, textDecoration: "none", transition: "color .2s, background-color .2s",
    fontFamily: "Inter, sans-serif", fontSize: 14, fontWeight: 400,
    color: active ? "var(--coral)" : "var(--txM)",
    background: active ? "var(--coralD)" : "transparent",
    cursor: "pointer",
  });

  return (
    <div className="dash-layout" style={{ display: "flex", minHeight: "var(--viewport-height)", background: "var(--bg)" }}>
      {/* Sidebar */}
      <aside className="dash-sidebar" style={{
        flexShrink: 0, display: "flex", flexDirection: "column",
        borderRight: "1px solid var(--bd)",
        background: "var(--sf)", position: "sticky", top: 0, height: "var(--viewport-height)",
        overflowY: "auto",
      }}>
        {/* Logo */}
        <a className="dash-logo" aria-label="Tome" href={`${BASE}/`} onClick={(e) => { e.preventDefault(); navigate("/"); }} style={{ textDecoration: "none", marginBottom: 8, padding: "0 16px", textAlign: "left" }}>
          <span style={{ fontFamily: '"Cormorant Garamond", serif', fontStyle: "italic", fontSize: 24, color: "var(--tx)", fontWeight: 300 }}>
            T<span className="dash-logo-text">ome</span><span style={{ color: "var(--coral)" }}>.</span>
          </span>
        </a>

        {/* Main nav */}
        <nav style={{ display: "flex", flexDirection: "column", gap: 2, marginTop: 24 }}>
          <a aria-label="Projects" aria-current={inProjects ? "page" : undefined} href={`${BASE}/`} onClick={(e) => { e.preventDefault(); navigate("/"); }} style={sidebarLinkStyle(inProjects)}>
            <ProjectsIcon /> <span>Projects</span>
          </a>
          <a aria-label="Billing" aria-current={page === "billing" ? "page" : undefined} href={`${BASE}/billing`} onClick={(e) => { e.preventDefault(); navigate("/billing"); }} style={sidebarLinkStyle(page === "billing")}>
            <BillingIcon /> <span>Billing</span>
          </a>
          <a aria-label="Settings" aria-current={page === "settings" ? "page" : undefined} href={`${BASE}/settings`} onClick={(e) => { e.preventDefault(); navigate("/settings"); }} style={sidebarLinkStyle(page === "settings")}>
            <SettingsIcon /> <span>Settings</span>
          </a>
        </nav>

        {/* Divider */}
        <div style={{ height: 1, background: "var(--bd)", margin: "16px 0" }} />

        {/* External links */}
        <nav style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <a aria-label="Docs" href="/docs/" style={{ ...sidebarLinkStyle(false), color: "var(--txM)" }}>
            <DocsIcon /> <span>Docs</span> <ExternalLinkIcon />
          </a>
          <a aria-label="Home" href="/" style={{ ...sidebarLinkStyle(false), color: "var(--txM)" }}>
            <HomeIcon /> <span>Home</span> <ExternalLinkIcon />
          </a>
        </nav>

        {/* Spacer */}
        <div style={{ flex: 1 }} />

        {/* Bottom: user + theme toggle */}
        <div className="dash-bottom" style={{ borderTop: "1px solid var(--bd)", paddingTop: 16, display: "flex", flexDirection: "column", gap: 12 }}>
          <a aria-label={user.name || user.email} href={`${BASE}/settings`} onClick={(e) => { e.preventDefault(); navigate("/settings"); }} style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none", padding: "0 4px" }}>
            {user.avatarUrl ? (
              <img src={user.avatarUrl} alt="" style={{ width: 28, height: 28, borderRadius: "50%", border: "1px solid var(--bd)" }} />
            ) : (
              <div style={{
                width: 28, height: 28, borderRadius: "50%", background: "var(--coralBtn)",
                display: "flex", alignItems: "center", justifyContent: "center",
                fontFamily: "Inter, sans-serif", fontSize: 12, fontWeight: 600, color: "#fff",
              }}>
                {(user.name || user.email).charAt(0).toUpperCase()}
              </div>
            )}
            <span className="dash-user-name" style={{ overflow: "hidden" }}>
              <span style={{ fontFamily: "Inter, sans-serif", fontSize: 13, fontWeight: 500, color: "var(--tx)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", display: "block" }}>
                {user.name || user.email}
              </span>
            </span>
          </a>
          <button
            onClick={() => setDark(!isDark)}
            style={{
              display: "flex", alignItems: "center", gap: 8, padding: "8px 16px",
              background: "none", border: "1px solid var(--bd)", borderRadius: 8,
              cursor: "pointer", color: "var(--txM)", fontFamily: "Inter, sans-serif",
              fontSize: 12, transition: "border-color .3s, color .3s, transform .3s cubic-bezier(.34,1.56,.64,1)", width: "100%",
            }}
            aria-label="Toggle theme"
          >
            {isDark ? <SunIcon /> : <MoonIcon />}
            <span>{isDark ? "Light mode" : "Dark mode"}</span>
          </button>
        </div>
      </aside>

      {/* Main content */}
      <main className="dash-main" style={{ flex: 1, maxWidth: 1000 }}>
        {children}
      </main>
    </div>
  );
}

// ── Getting Started Card ────────────────────────────────────

function GettingStartedCard() {
  const [step, setStep] = useState(0);

  const steps = [
    {
      title: "Install Tome CLI",
      code: "npm install -g @tomehq/cli",
      description: "The CLI is your main tool for creating, developing, and deploying docs.",
    },
    {
      title: "Create a new project",
      code: "tome init my-docs\ncd my-docs",
      description: "Scaffolds a new documentation project with example pages.",
    },
    {
      title: "Start developing",
      code: "tome dev",
      description: "Opens a local dev server with hot reload at localhost:3000.",
    },
    {
      title: "Deploy to production",
      code: "tome login\ntome deploy",
      description: "Authenticate and deploy your docs to a global CDN.",
    },
  ];

  return (
    <div className="card rv" style={{ marginBottom: 32, padding: 32 }}>
      <h3 style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 400, fontStyle: "italic", fontSize: 22, color: "var(--tx)", marginBottom: 4 }}>
        Get started with Tome
      </h3>
      <p style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--txM)", marginBottom: 24 }}>
        Deploy your first documentation site in under 5 minutes.
      </p>

      {/* Step indicators */}
      <div className="step-buttons" style={{ display: "flex", gap: 8, marginBottom: 20 }}>
        {steps.map((s, i) => (
          <button
            key={i}
            aria-current={i === step ? "step" : undefined}
            onClick={() => setStep(i)}
            style={{
              flex: 1, padding: "8px 12px", background: i === step ? "var(--coralD)" : "var(--cdBg)",
              border: i === step ? "1px solid var(--coral)" : "1px solid var(--bd)",
              cursor: "pointer", fontFamily: "Inter, sans-serif",
              fontSize: 11, fontWeight: 600, letterSpacing: ".5px", textTransform: "uppercase",
              color: i === step ? "var(--coral)" : "var(--txM)", transition: "color .2s, border-color .2s, background-color .2s",
            }}
          >
            {i + 1}. {s.title}
          </button>
        ))}
      </div>

      <p style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--tx2)", marginBottom: 12 }}>
        {steps[step].description}
      </p>
      <div className="code-snippet">
        {steps[step].code.split("\n").map((line, i) => (
          <div key={i}>
            <span style={{ color: "var(--coral)", marginRight: 8 }}>$</span>
            {line}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Projects Page ──────────────────────────────────────────

function ProjectPreview({ project }: { project: Project }) {
  const isPublic = project.passwordRequired === false && project.ssoEnabled === false;
  if (project.deployStatus !== "live" || !isPublic || !project.url) return null;
  let url: URL;
  try {
    url = new URL(project.url);
  } catch {
    return null;
  }
  // Keep the site's origin for module scripts, but never share the dashboard's origin.
  if (!["https:", "http:"].includes(url.protocol) || url.origin === window.location.origin) return null;

  return (
    <iframe
      key={url.href}
      src={url.href}
      title={`${project.slug} preview`}
      aria-hidden="true"
      tabIndex={-1}
      loading="lazy"
      sandbox="allow-scripts allow-same-origin"
      style={{
        position: "absolute", top: 0, left: 0,
        width: "200%", height: "200%", border: "none", background: "var(--sf)",
        transform: "scale(0.5)", transformOrigin: "top left",
        pointerEvents: "none", opacity: 0, transition: "opacity 0.3s ease",
      }}
      onLoad={e => { e.currentTarget.style.opacity = "1"; }}
    />
  );
}

function ProjectsPage({ token, user }: { token: string; user: User }) {
  const list = useSection("projects", () => api<Project[]>("/api/deploy/projects", { token }));
  const projects = list.data;
  const [deleting, setDeleting] = useState("");
  const [deleteError, setDeleteError] = useState<{ slug: string; message: string }>();

  const deleteProject = async (slug: string) => {
    if (deleting || list.loading || !window.confirm(`Delete "${slug}"? All deployments, files, and custom domains will be permanently removed.`)) return;
    setDeleting(slug);
    setDeleteError(undefined);
    try {
      await api(`/api/deploy/projects/${slug}`, { method: "DELETE", token });
      const remaining = projects?.filter(project => project.slug !== slug);
      list.setData(remaining?.length ? remaining : undefined);
      await list.reload();
    } catch (err) {
      setDeleteError({ slug, message: (err as Error).message });
    } finally {
      setDeleting("");
    }
  };

  return (
    <div className="rv">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 32 }}>
        <div>
          <h1 style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 400, fontStyle: "italic", fontSize: 32, color: "var(--tx)", marginBottom: 8 }}>
            Your Projects
          </h1>
          <p style={{ fontFamily: "Inter, sans-serif", fontSize: 14, color: "var(--txM)", maxWidth: 460 }}>
            Manage your documentation sites. Each project is deployed to a global CDN with instant updates.
          </p>
          {user.needsEmailCheck && <p role="status">
            To see shared projects, sign out and sign in with an account that verifies {user.email}.
            Your saved deploy token still works for your own projects.
          </p>}
        </div>
      </div>

      {list.notice}
      {!projects ? null : projects.length === 0 ? (
        <>
          <GettingStartedCard />
          <div className="card" style={{ textAlign: "center", padding: 48 }}>
            <p style={{ fontFamily: '"Cormorant Garamond", serif', fontStyle: "italic", fontSize: 20, color: "var(--tx)", marginBottom: 12 }}>No projects yet</p>
            <p style={{ fontFamily: "Inter, sans-serif", fontSize: 14, color: "var(--txM)" }}>
              Deploy your first docs site with <code style={{ fontFamily: '"Fira Code", monospace', background: "var(--cdBg)", padding: "2px 6px", borderRadius: 4, fontSize: 12 }}>tome deploy</code>
            </p>
          </div>
        </>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(340px, 100%), 1fr))", gap: 20 }}>
          {projects.map((p) => p.shared ? (
            <a className="card" key={p.slug} href={`${BASE}/project/${p.slug}/editor`}
              style={{ padding: 24, color: "var(--tx)", overflowWrap: "anywhere", textDecoration: "none" }}>
              <small style={{ color: "var(--txM)" }}>Shared</small>
              <h3>{p.name}</h3>
              <span style={{ color: "var(--coral)" }}>Open editor →</span>
            </a>
          ) : (
            <LiquidRing key={p.id} block radius={12} bg="var(--sf)">
              <div className="project-card">
                {/* Deployment Preview */}
                <div style={{
                  width: "100%", height: 160, borderRadius: 8, overflow: "hidden",
                  border: "1px solid var(--bd)", marginBottom: 16, position: "relative",
                  background: "var(--bgAlt, var(--cdBg))",
                  display: "flex", alignItems: "center", justifyContent: "center",
                }}>
                  {/* Branded placeholder */}
                  <span aria-hidden="true" style={{
                    fontFamily: '"Cormorant Garamond", serif', fontStyle: "italic",
                    fontSize: 36, color: "var(--txM)", fontWeight: 300, userSelect: "none",
                  }}>
                    T<span style={{ color: "var(--coral)" }}>.</span>
                  </span>
                  <ProjectPreview project={p} />
                </div>

                {/* Header: name + status */}
                <div style={{ display: "flex", flexWrap: "wrap", overflowWrap: "anywhere", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                  <span style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 500, fontSize: 22, color: "var(--tx)" }}>{p.slug}</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className={"deploy-status status-" + p.deployStatus}>
                      {p.deployStatus ?? "No deploys"}
                    </span>
                    <a className="project-link" aria-label={`View details for ${p.slug}`} href={`${BASE}/project/${p.slug}`}
                      onClick={e => { e.preventDefault(); navigate(`/project/${p.slug}`); }} />
                    <button
                      className="btn-ghost btn-sm"
                      style={{ color: "var(--red)", fontSize: 11, padding: "3px 10px", borderRadius: 4 }}
                      onClick={() => deleteProject(p.slug)}
                      disabled={!!deleting || list.loading}
                      title="Delete project"
                    >
                      Delete
                    </button>
                  </div>
                </div>
                {deleteError?.slug === p.slug && <p role="alert">{deleteError.message}</p>}
                {/* Stats row */}
                <div style={{ display: "flex", gap: 24, marginBottom: 16 }}>
                  <div>
                    <div style={{ fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 4 }}>Files</div>
                    <div style={{ fontFamily: "Inter, sans-serif", fontSize: 18, fontWeight: 600, color: "var(--tx)" }}>{p.fileCount.toLocaleString()}</div>
                  </div>
                  <div>
                    <div style={{ fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 4 }}>Size</div>
                    <div style={{ fontFamily: "Inter, sans-serif", fontSize: 18, fontWeight: 600, color: "var(--tx)" }}>{formatBytes(p.totalSize)}</div>
                  </div>
                </div>

                {/* Footer */}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 16, borderTop: "1px solid var(--bd)" }}>
                  <span style={{ fontFamily: "Inter, sans-serif", fontSize: 12, color: "var(--txM)", display: "flex", alignItems: "center", gap: 6 }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>
                    Last update: {timeAgo(p.lastDeployAt)}
                  </span>
                  <span className="action-link">
                    View Details <span style={{ fontSize: 16 }}>→</span>
                  </span>
                </div>
              </div>
            </LiquidRing>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Project Detail Page ────────────────────────────────────

function ProjectDetailPage({ slug, token, user }: { slug: string; token: string; user: User }) {
  const history = useSection("deployments", () =>
    api<Deployment[]>(`/api/deploy/projects/${slug}/deployments`, { token }));
  const domainList = useSection("custom domains", () =>
    api<DomainStatus[]>(`/api/domains?projectSlug=${slug}`, { token }));
  const project = useSection("project settings", async () => {
    const projects = await api<Project[]>("/api/deploy/projects", { token });
    const current = projects.find(p => p.slug === slug);
    if (!current || (!current.shared && typeof current.passwordRequired !== "boolean")) {
      throw new Error("Could not determine the site's password settings.");
    }
    return current;
  });
  const shared = project.data?.shared;
  const owned = project.data && !shared;
  // Members get an empty list as well, so "no deployments" only means something for the owner.
  const deployments = history.data?.length || owned ? history.data : undefined;
  const domains = domainList.data;
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [newDomain, setNewDomain] = useState("");
  const [domainError, setDomainError] = useState<string | null>(null);
  const [domainBusy, setDomainBusy] = useState(false);
  const domainSection = React.useRef<HTMLDivElement>(null);
  const [domainErrors, setDomainErrors] = useState<Record<string, string>>({});
  // Password protection
  const passwordEnabled = project.data?.passwordRequired;
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [passwordStatus, setPasswordStatus] = useState("");
  const [passwordValue, setPasswordValue] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  // GitHub App
  const github = useSection("GitHub status", async () => {
    try {
      const status = await api<{ connected: boolean; repository?: string; branch?: string }>(`/api/github/status/${slug}`, { token });
      if (typeof status?.connected !== "boolean") throw new Error("The GitHub response is incomplete.");
      return status;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  });
  const githubConnected = github.data?.connected;
  const githubRepo = github.data?.repository ?? "";
  const [branchInput, setBranchInput] = useState<string>();
  const githubBranch = branchInput ?? github.data?.branch ?? "main";
  const [githubRepoInput, setGithubRepoInput] = useState("");
  const [githubConnecting, setGithubConnecting] = useState(false);
  const [githubError, setGithubError] = useState<string | null>(null);
  // SSO
  const sso = useSection("SSO settings", async () => {
    try {
      const config = await api<{
        ssoType: "saml" | "oidc";
        oidcIssuer: string | null;
        oidcClientId: string | null;
        allowedDomains: string[];
      }>(`/api/sso/config/${slug}`, { token });
      if (!config?.ssoType || !Array.isArray(config.allowedDomains)) throw new Error("The SSO response is incomplete.");
      return config;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  });
  const ssoType = sso.data?.ssoType;
  const [ssoError, setSsoError] = useState("");
  const [ssoSaving, setSsoSaving] = useState(false);
  const [ssoDraft, setSsoFields] = useState<{ issuer: string; clientId: string; clientSecret: string; allowedDomains: string }>();
  const ssoFields = ssoDraft ?? {
    issuer: sso.data?.oidcIssuer ?? "",
    clientId: sso.data?.oidcClientId ?? "",
    clientSecret: "",
    allowedDomains: sso.data?.allowedDomains.join(", ") ?? "",
  };
  // RBAC
  const members = useSection("members", async () => {
    try {
      const data = await api<{ roles: Array<{ email: string; role: string }> }>(`/api/roles/${slug}`, { token });
      if (!Array.isArray(data?.roles)) throw new Error("The member list is incomplete.");
      return data.roles;
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) return null;
      throw err;
    }
  });
  const roles = members.data;
  const [newRoleEmail, setNewRoleEmail] = useState("");
  const [newRole, setNewRole] = useState("viewer");
  const [roleError, setRoleError] = useState("");
  const memberEmail = React.useRef<HTMLInputElement>(null);
  const [roleStatus, setRoleStatus] = useState("");
  const [changingRole, setChangingRole] = useState(false);
  // Analytics tab
  const [analyticsTab, setAnalyticsTab] = useState<"overview" | "search" | "feedback">("overview");

  const summary = useSection("analytics for this project", async () => {
    try {
      const data = await api<AnalyticsSummary>(`/api/analytics/summary?siteId=${encodeURIComponent(slug)}&range=30`, { token });
      if (!Array.isArray(data.feedback)) throw new Error("The analytics response is incomplete.");
      return data;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 403 || err.status === 404)) return null;
      throw err;
    }
  });
  const analytics = summary.data;

  useEffect(() => {
    if (project.data?.name) document.title = `${project.data.name} — Tome`;
  }, [project.data?.name]);

  const addDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    // Strip protocol and trailing slashes from domain input
    const cleanDomain = newDomain.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
    if (!cleanDomain || domainBusy) return;
    if (document.activeElement?.tagName !== "INPUT") domainSection.current?.focus({ preventScroll: true });
    setDomainBusy(true);
    setDomainError(null);
    try {
      await api("/api/domains", { method: "POST", body: { domain: cleanDomain, projectSlug: slug }, token });
      setNewDomain("");
      await domainList.reload();
    } catch (err) {
      setDomainError(err instanceof Error ? err.message : "Failed to add domain");
    } finally { setDomainBusy(false); }
  };

  const updateDomain = async (domain: string, action: "verify" | "remove") => {
    if (domainBusy || (action === "remove" && !window.confirm(`Remove ${domain} from this project?`))) return;
    domainSection.current?.focus({ preventScroll: true });
    setDomainBusy(true);
    setDomainErrors(errors => ({ ...errors, [domain]: "" }));
    try {
      if (action === "remove") {
        await api(`/api/domains/${domain}`, { method: "DELETE", token });
        domainList.setData(domains?.filter(d => d.domain !== domain));
      } else {
        const result = await api<DomainStatus>(`/api/domains/${domain}/verify`, { token });
        if (!result.verified) {
          setDomainErrors(errors => ({ ...errors, [domain]: "DNS not yet propagated. Try again in a few minutes." }));
          return;
        }
      }
      await domainList.reload();
    } catch (err) {
      const message = action === "verify" ? "Could not check DNS. Try again in a few minutes." : (err as Error).message;
      setDomainErrors(errors => ({ ...errors, [domain]: message }));
    } finally { setDomainBusy(false); }
  };

  const changeDeployment = async (id: string, restore: boolean) => {
    const path = `/api/deploy/projects/${slug}/deployments/${id}`;
    await api(restore ? path + "/restore" : path, { method: restore ? "POST" : "DELETE", token });
    await history.reload();
  };

  const deleteProject = async () => {
    if (deleting || !window.confirm(`Delete project "${slug}"? This will remove all deployments, files, and custom domains. This cannot be undone.`)) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await api(`/api/deploy/projects/${slug}`, { method: "DELETE", token });
      if (window.location.pathname === `${BASE}/project/${slug}`) navigate("/");
    } catch (err) {
      setDeleteError((err as Error).message);
    } finally { setDeleting(false); }
  };

  // ── Password Protection handlers ──
  const savePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (passwordSaving || !project.data) return;
    setPasswordStatus("");
    if (!passwordValue.trim() || passwordValue.length < 4) {
      setPasswordError("Use at least 4 characters");
      return;
    }
    setPasswordError("");
    setPasswordSaving(true);
    try {
      // Hash password client-side using Web Crypto (PBKDF2)
      const iterations = 100_000;
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const encoder = new TextEncoder();
      const keyMaterial = await crypto.subtle.importKey("raw", encoder.encode(passwordValue), "PBKDF2", false, ["deriveBits"]);
      const hash = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, keyMaterial, 256);
      const saltB64 = btoa(String.fromCharCode(...salt));
      const hashB64 = btoa(String.fromCharCode(...new Uint8Array(hash)));
      const passwordHash = `pbkdf2:${iterations}:${saltB64}:${hashB64}`;

      await api("/api/deploy/protect", { method: "POST", body: { slug, passwordHash }, token });
      project.setData({ ...project.data, passwordRequired: true });
      setPasswordOpen(false);
      setPasswordStatus("Password saved.");
      setPasswordValue("");
    } catch (err) {
      setPasswordError((err as Error).message || "Could not save the password.");
    } finally { setPasswordSaving(false); }
  };
  const removePassword = async () => {
    if (passwordSaving || !project.data || !window.confirm("Remove password protection? Visitors will no longer need the password.")) return;
    setPasswordSaving(true);
    setPasswordError("");
    setPasswordStatus("");
    try {
      await api("/api/deploy/protect", { method: "DELETE", body: { slug }, token });
      project.setData({ ...project.data, passwordRequired: false });
      setPasswordOpen(false);
      setPasswordStatus("Password protection removed.");
      setPasswordValue("");
    } catch (err) {
      setPasswordError((err as Error).message);
    } finally { setPasswordSaving(false); }
  };

  // ── GitHub handlers ──
  const connectGithub = async (e: React.FormEvent) => {
    e.preventDefault();
    const repository = githubRepoInput.trim();
    if (!repository || githubConnecting) return;
    setGithubConnecting(true);
    setGithubError(null);
    try {
      await api(`/api/github/connect`, { method: "POST", body: { slug, repository, branch: githubBranch }, token });
      github.setData({ connected: true, repository, branch: githubBranch });
      setGithubRepoInput("");
    } catch (err) {
      setGithubError(err instanceof Error ? err.message : "Failed to connect the repository");
    } finally { setGithubConnecting(false); }
  };
  const disconnectGithub = async () => {
    if (githubConnecting || !window.confirm(`Disconnect ${githubRepo} from this project?`)) return;
    setGithubConnecting(true);
    setGithubError(null);
    try {
      await api("/api/github/connect", { method: "DELETE", body: { slug }, token });
      github.setData({ connected: false });
    } catch (err) {
      setGithubError(err instanceof Error && err.message ? err.message : "Failed to disconnect the repository");
    } finally { setGithubConnecting(false); }
  };

  // ── SSO handlers ──
  const saveSso = async () => {
    setSsoSaving(true);
    setSsoError("");
    try {
      const body = {
        projectSlug: slug,
        ssoType: "oidc",
        oidcIssuer: ssoFields.issuer.trim(),
        oidcClientId: ssoFields.clientId.trim(),
        oidcClientSecret: ssoFields.clientSecret,
        allowedDomains: ssoFields.allowedDomains.split(",").map(domain => domain.trim()).filter(Boolean),
      };
      await api("/api/sso/config", { method: "POST", body, token });
      sso.setData({ ssoType: "oidc", oidcIssuer: body.oidcIssuer, oidcClientId: body.oidcClientId, allowedDomains: body.allowedDomains });
      setSsoFields({ ...ssoFields, clientSecret: "" });
    } catch (err) {
      setSsoError(err instanceof Error ? err.message : "Could not save the OIDC settings.");
    } finally {
      setSsoSaving(false);
    }
  };

  // ── Role management handlers ──
  async function changeRole(email: string, role?: string) {
    if (changingRole || !email.trim() || !project.data || !roles || members.loading || members.error || sso.data === undefined || ssoSaving) return;
    if (role && (ssoType || shared) && roles.length === 0 && !window.confirm(
      "Adding the first member limits SSO access to you and listed members. Other readers will lose access. Continue?",
    )) return;
    if (!role && !window.confirm(`Remove ${email} from this project?`)) return;
    setRoleStatus("");
    setChangingRole(true);
    setRoleError("");
    try {
      await api("/api/roles", { method: role ? "POST" : "DELETE", body: { projectSlug: slug, email, role }, token });
      if (role) {
        setNewRoleEmail("");
        setNewRole("viewer");
      }
      await members.reload();
      setRoleStatus(role ? `Updated access for ${email}.` : `Removed ${email}.`);
      if (!role) memberEmail.current?.focus();
    } catch (err) {
      setRoleError((err as Error).message || "Could not update members.");
    } finally {
      setChangingRole(false);
    }
  }

  const activeDeployment = deployments?.find((d) => d.status === "live");

  return (
    <div className="rv dash-project">
      {/* Breadcrumb */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 24, fontFamily: "Inter, sans-serif", fontSize: 13 }}>
        <a href={`${BASE}/`} onClick={(e) => { e.preventDefault(); navigate("/"); }} className="back-link">
          Projects
        </a>
        <span style={{ color: "var(--txM)" }}>›</span>
        <span style={{ color: "var(--tx)", fontWeight: 500 }}>{slug}</span>
      </div>

      {/* Project Header */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, overflowWrap: "anywhere", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 32 }}>
        <div>
          <h1 style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 500, fontSize: 42, color: "var(--tx)", marginBottom: 8, letterSpacing: "-0.02em" }}>
            {slug}
          </h1>
        </div>
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <button className="btn-ghost" style={{ minHeight: 44, padding: "10px 20px", fontSize: 13 }}
            onClick={() => navigate(`/project/${slug}/chat`, project.data?.name)}>
            AI chat
          </button>
          <button
            className="btn-ghost"
            style={{ minHeight: 44, whiteSpace: "nowrap", padding: "10px 20px", fontSize: 13, display: "flex", alignItems: "center", gap: 8, borderRadius: 6 }}
            onClick={() => navigate(`/project/${slug}/editor`, project.data?.name)}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
            Editor
          </button>
          {activeDeployment?.url && (
              <a
                href={activeDeployment.url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-primary"
                style={{ minHeight: 44, whiteSpace: "nowrap", textDecoration: "none", padding: "10px 20px", fontSize: 13, display: "flex", alignItems: "center", gap: 8, borderRadius: 6 }}
              >
                Visit Site <ExternalLinkIcon />
              </a>
          )}
        </div>
      </div>

      {/* Stat Cards */}
      {deployments && !shared && <div className="dash-grid" style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 16, marginBottom: 40 }}>
        <LiquidRing block radius={12} bg="var(--sf)">
          <div style={{ textAlign: "left", padding: 24, background: "var(--sf)", borderRadius: 12 }}>
            <div style={{ fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 8 }}>Current Status</div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: activeDeployment ? "var(--green)" : "var(--txM)" }} />
              <span style={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 24, fontWeight: 400, color: "var(--tx)" }}>
                {activeDeployment ? "Live" : "Offline"}
              </span>
            </div>
          </div>
        </LiquidRing>
        <LiquidRing block radius={12} bg="var(--sf)">
          <div style={{ textAlign: "left", padding: 24, background: "var(--sf)", borderRadius: 12 }}>
            <div style={{ fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 8 }}>Total Assets</div>
            <div style={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 24, fontWeight: 400, color: "var(--tx)" }}>
              {(activeDeployment?.fileCount ?? 0).toLocaleString()} <span style={{ fontFamily: "Inter, sans-serif", fontSize: 14, color: "var(--txM)" }}>Files</span>
            </div>
          </div>
        </LiquidRing>
        <LiquidRing block radius={12} bg="var(--sf)">
          <div style={{ textAlign: "left", padding: 24, background: "var(--sf)", borderRadius: 12 }}>
            <div style={{ fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 8 }}>Total Size</div>
            <div style={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 24, fontWeight: 400, color: "var(--tx)" }}>
              {formatBytes(activeDeployment?.totalSize ?? 0)}
            </div>
          </div>
        </LiquidRing>
      </div>}

      {/* Analytics Summary */}
      {summary.notice}
      {analytics && (
        <div style={{ marginBottom: 40 }}>
          <h3 style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 400, fontStyle: "italic", fontSize: 24, color: "var(--tx)", marginBottom: 16 }}>Analytics · Last 30 days</h3>

          {/* Tab bar */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 20, borderBottom: "1px solid var(--bd)", paddingBottom: 0 }}>
            {(["overview", "search", "feedback"] as const).map((tab) => (
              <button
                key={tab}
                aria-pressed={analyticsTab === tab}
                onClick={() => setAnalyticsTab(tab)}
                style={{
                  padding: "8px 16px", background: "none", border: "none", borderBottom: analyticsTab === tab ? "2px solid var(--coral)" : "2px solid transparent",
                  fontFamily: "Inter, sans-serif", fontSize: 13, fontWeight: analyticsTab === tab ? 600 : 400,
                  color: analyticsTab === tab ? "var(--coral)" : "var(--txM)", cursor: "pointer",
                  textTransform: "capitalize", transition: "color .2s, border-color .2s", marginBottom: -1,
                }}
              >
                {tab}
              </button>
            ))}
          </div>

          {/* Overview tab */}
          {analyticsTab === "overview" && (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 16, marginBottom: 16 }}>
                <div className="stat-card" style={{ textAlign: "left", padding: 24 }}>
                  <div style={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 32, fontWeight: 300, color: "var(--tx)" }}>
                    {analytics.totalPageViews.toLocaleString()}
                  </div>
                  <div style={{ fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", marginTop: 4 }}>Page Views</div>
                </div>
                <div className="stat-card" style={{ textAlign: "left", padding: 24 }}>
                  <div style={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 32, fontWeight: 300, color: "var(--tx)" }}>
                    {analytics.uniqueVisitors.toLocaleString()}
                  </div>
                  <div style={{ fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", marginTop: 4 }}>Daily visitors (sum)</div>
                </div>
              </div>
              {analytics.topPages.length > 0 && (
                <div>
                  <p style={{ fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 8 }}>Top Pages</p>
                  {analytics.topPages.slice(0, 5).map((p) => (
                    <div key={p.url} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid var(--bd)", fontFamily: "Inter, sans-serif", fontSize: 13 }}>
                      <span style={{ color: "var(--tx2)", overflowWrap: "anywhere" }}>{p.url}</span>
                      <span style={{ color: "var(--txM)", fontFamily: '"Fira Code", monospace', fontSize: 12 }}>{p.views}</span>
                    </div>
                  ))}
                </div>
              )}
              {analytics.topReferrers.length > 0 && (
                <div style={{ marginTop: 20 }}>
                  <p style={{ fontSize: 11, color: "var(--txM)", textTransform: "uppercase" }}>Top Referrers</p>
                  {analytics.topReferrers.map(({ referrer, count }) => (
                    <div key={referrer} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid var(--bd)", fontSize: 13 }}>
                      <span style={{ overflowWrap: "anywhere" }}>{referrer}</span>
                      <span>{count.toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {/* Search tab */}
          {analyticsTab === "search" && (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 16, marginBottom: 16 }}>
                <div className="stat-card" style={{ textAlign: "left", padding: 24 }}>
                  <div style={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 32, fontWeight: 300, color: "var(--tx)" }}>
                    {analytics.totalSearches.toLocaleString()}
                  </div>
                  <div style={{ fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", marginTop: 4 }}>Total Searches</div>
                </div>
              </div>
              <div style={{ marginBottom: 20 }}>
                <p style={{ fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 8 }}>Top Queries</p>
                {analytics.topSearchQueries.length > 0 ? (
                  analytics.topSearchQueries.map(q => (
                    <div key={q.query} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid var(--bd)", fontFamily: "Inter, sans-serif", fontSize: 13 }}>
                      <span style={{ color: "var(--tx2)", overflowWrap: "anywhere" }}>{q.query}</span>
                      <span style={{ color: "var(--txM)", fontFamily: '"Fira Code", monospace', fontSize: 12 }}>{q.count}</span>
                    </div>
                  ))
                ) : (
                  <p style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--txM)" }}>No search data yet.</p>
                )}
              </div>
              <div>
                <p style={{ fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 8 }}>Zero-Result Queries</p>
                {analytics.zeroResultQueries.length > 0 ? (
                  analytics.zeroResultQueries.map(q => (
                    <div key={q.query} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid var(--bd)", fontFamily: "Inter, sans-serif", fontSize: 13 }}>
                      <span style={{ color: "var(--red)", overflowWrap: "anywhere" }}>{q.query}</span>
                      <span style={{ color: "var(--txM)", fontFamily: '"Fira Code", monospace', fontSize: 12 }}>{q.count}</span>
                    </div>
                  ))
                ) : (
                  <p style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--txM)" }}>No zero-result queries.</p>
                )}
              </div>
            </>
          )}

          {/* Feedback tab */}
          {analyticsTab === "feedback" && (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 16, marginBottom: 16 }}>
                <div className="stat-card" style={{ textAlign: "left", padding: 24 }}>
                  <div style={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 32, fontWeight: 300, color: "var(--green)" }}>
                    {analytics.thumbsUp.toLocaleString()}
                  </div>
                  <div style={{ fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", marginTop: 4 }}>Thumbs Up</div>
                </div>
                <div className="stat-card" style={{ textAlign: "left", padding: 24 }}>
                  <div style={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 32, fontWeight: 300, color: "var(--red)" }}>
                    {analytics.thumbsDown.toLocaleString()}
                  </div>
                  <div style={{ fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", marginTop: 4 }}>Thumbs Down</div>
                </div>
                <div className="stat-card" style={{ textAlign: "left", padding: 24 }}>
                  <div style={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 32, fontWeight: 300, color: "var(--tx)" }}>
                    {(analytics.thumbsUp + analytics.thumbsDown).toLocaleString()}
                  </div>
                  <div style={{ fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)", textTransform: "uppercase", letterSpacing: "0.5px", marginTop: 4 }}>Total Feedback</div>
                </div>
              </div>
              {analytics.feedback.length === 0 ? (
                <p style={{ fontSize: 13, color: "var(--txM)" }}>No feedback yet.</p>
              ) : (
                <div style={{ fontSize: 13, overflowWrap: "anywhere" }}>
                  <p style={{ color: "var(--txM)" }}>Recent feedback (up to 50)</p>
                  {analytics.feedback.map(({ id, pageId, rating, comment, createdAt }) => (
                    <div key={id} style={{ padding: "12px 0", borderBottom: "1px solid var(--bd)" }}>
                      <strong>{pageId}</strong> · {rating === "up" ? "Helpful" : "Not helpful"}
                      {createdAt && <> · <time dateTime={createdAt}>{createdAt.slice(0, 10)} UTC</time></>}
                      {comment && <p style={{ whiteSpace: "pre-wrap", marginTop: 6 }}>{comment}</p>}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Deployments */}
      {!shared && <div style={{ marginBottom: 40 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <h3 style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 400, fontStyle: "italic", fontSize: 24, color: "var(--tx)" }}>Deployments</h3>
        </div>
        {history.notice}
        {deployments && <DeploymentHistory deployments={deployments} onChange={changeDeployment} formatBytes={formatBytes} />}
      </div>}

      {/* Custom Domains */}
      {!shared && <div ref={domainSection} tabIndex={-1} role="region" aria-label="Custom Domains" style={{ marginBottom: 40 }}>
        <h3 style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 400, fontStyle: "italic", fontSize: 24, color: "var(--tx)", marginBottom: 16 }}>Custom Domains</h3>
        {domainList.notice}
        {domains && domains.length > 0 && (
          <div style={{ marginBottom: 20 }}>
            {domains.map((d) => (
              <div key={d.domain} className="card" style={{ marginBottom: 12, padding: 20 }}>
                <div className="dash-domain-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: d.dnsRecords.length > 0 ? 12 : 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={d.verified ? "var(--green)" : "var(--yellow)"} strokeWidth="1.5">
                      <circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
                    </svg>
                    <div>
                      <span style={{ fontFamily: "Inter, sans-serif", fontWeight: 600, fontSize: 14, color: "var(--tx)" }}>{d.domain}</span>
                      <div style={{ fontFamily: "Inter, sans-serif", fontSize: 11, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", color: d.verified ? "var(--green)" : "var(--yellow)", marginTop: 2 }}>
                        {d.verified ? "Verified & Active" : "Pending Verification"}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {!d.verified && (
                      <button className="btn-primary btn-sm" disabled={domainBusy} onClick={() => updateDomain(d.domain, "verify")} style={{ padding: "4px 12px", borderRadius: 4 }}>
                        Verify DNS
                      </button>
                    )}
                    <button className="btn-ghost btn-sm" disabled={domainBusy} onClick={() => updateDomain(d.domain, "remove")} style={{ padding: "4px 12px", borderRadius: 4 }}>
                      Remove
                    </button>
                  </div>
                </div>
                {domainErrors[d.domain] && <p role="alert">{domainErrors[d.domain]}</p>}
                {d.dnsRecords.map((rec, i) => (
                  <div key={i} className="dns-record">
                    {rec.type} {rec.name} → {rec.value}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}

        {/* Add domain form */}
        {domains && owned && <div style={{ marginTop: 16 }}>
          <label className="field-label" htmlFor="custom-domain">Custom domain</label>
          <form onSubmit={addDomain} style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <input
              className="input-field"
              placeholder="e.g. docs.example.com"
              id="custom-domain" inputMode="url" autoComplete="off"
              autoCapitalize="none" autoCorrect="off" spellCheck={false}
              aria-invalid={!!domainError} aria-describedby={domainError ? "domain-error" : undefined}
              value={newDomain}
              onChange={(e) => { setNewDomain(e.target.value); setDomainError(null); }}
              readOnly={domainBusy}
              style={{ flex: "1 1 200px", minWidth: 0 }}
            />
            <button className="btn-primary" type="submit" disabled={domainBusy} style={{ padding: "10px 24px", fontSize: 13 }}>Add</button>
          </form>
          {domainError && (
            <p id="domain-error" role="alert" style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--red)", marginTop: 8 }}>{domainError}</p>
          )}
        </div>}
      </div>}

      {/* Password Protection */}
      {!shared && <div style={{ marginBottom: 40 }}>
        <h3 style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 400, fontStyle: "italic", fontSize: 24, color: "var(--tx)", marginBottom: 16 }}>Password Protection</h3>
        {project.notice}
        {passwordEnabled !== undefined && <div className="card" style={{ padding: 24 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
            <div>
              <p style={{ fontFamily: "Inter, sans-serif", fontWeight: 600, fontSize: 14, color: "var(--tx)", marginBottom: 4 }}>Require password to access site</p>
              <p style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--txM)" }}>Visitors must enter a password before viewing your documentation.</p>
            </div>
            <button
              role="switch"
              aria-checked={passwordEnabled}
              aria-label="Require password to access site"
              onClick={() => {
                if (passwordEnabled) return void removePassword();
                setPasswordOpen(!passwordOpen);
                setPasswordError("");
                setPasswordStatus("");
                setPasswordValue("");
              }}
              style={{
                width: 44, height: 24, border: "none", cursor: "pointer", background: "transparent", flexShrink: 0,
              }}
              disabled={passwordSaving}
            >
              <span style={{
                display: "block", position: "relative", height: 24, borderRadius: 12,
                background: passwordEnabled ? "var(--coral)" : "var(--bd)", transition: "background-color .2s",
              }}>
                <span style={{
                  position: "absolute", top: 2, left: passwordEnabled ? 22 : 2,
                  width: 20, height: 20, borderRadius: "50%", background: "#fff",
                  transition: "left .2s", boxShadow: "0 1px 3px rgba(0,0,0,0.2)",
                }} />
              </span>
            </button>
          </div>
          {(passwordOpen || passwordEnabled) && (
            <form onSubmit={savePassword} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
              <label htmlFor="site-password" style={{ width: "100%" }}>Site password</label>
              <input
                className="input-field"
                type="password"
                id="site-password"
                autoComplete="new-password"
                aria-describedby="password-hint"
                aria-invalid={!!passwordError}
                disabled={passwordSaving}
                placeholder="Enter site password"
                value={passwordValue}
                onChange={(e) => { setPasswordValue(e.target.value); setPasswordError(""); setPasswordStatus(""); }}
                style={{ flex: "1 1 200px", minWidth: 0 }}
              />
              <button className="btn-primary" type="submit" disabled={passwordSaving} style={{ padding: "10px 20px", fontSize: 13 }}>
                {passwordSaving ? "Saving..." : "Save"}
              </button>
              {passwordEnabled && <button type="button" className="btn-ghost btn-sm" onClick={removePassword} disabled={passwordSaving} style={{ padding: "10px 16px", fontSize: 13, borderRadius: 6 }}>
                Remove
              </button>}
              <p id="password-hint" role={passwordError ? "alert" : undefined} style={{ width: "100%" }}>
                {passwordError || "Use at least 4 characters"}
              </p>
            </form>
          )}
          {passwordStatus && <p role="status">{passwordStatus}</p>}
        </div>}
      </div>}

      {/* GitHub Integration */}
      {github.data !== null && <div style={{ marginBottom: 40 }}>
        <h3 style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 400, fontStyle: "italic", fontSize: 24, color: "var(--tx)", marginBottom: 16 }}>GitHub Integration</h3>
        {github.notice}
        {github.data && <div className="card" style={{ padding: 24 }}>
          {githubConnected ? (
            <div>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <span style={{ width: 10, height: 10, borderRadius: "50%", background: "var(--green)", display: "inline-block" }} />
                  <div>
                    <p style={{ fontFamily: "Inter, sans-serif", fontWeight: 600, fontSize: 14, color: "var(--tx)" }}>{githubRepo}</p>
                    <p style={{ fontFamily: "Inter, sans-serif", fontSize: 12, color: "var(--txM)", marginTop: 2 }}>
                      Branch: <span style={{ fontFamily: '"Fira Code", monospace', fontSize: 12 }}>{githubBranch}</span>
                    </p>
                  </div>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
                  <span style={{
                    fontFamily: "Inter, sans-serif", fontSize: 11, fontWeight: 600,
                    textTransform: "uppercase", letterSpacing: "0.5px",
                    padding: "3px 10px", borderRadius: 4,
                    background: "color-mix(in srgb, var(--green) 10%, transparent)", color: "var(--green)",
                  }}>Connected</span>
                  <button className="btn-ghost btn-sm btn-danger" disabled={githubConnecting} onClick={disconnectGithub} style={{ padding: "6px 14px", fontSize: 12, borderRadius: 4 }}>
                    Disconnect
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div>
              <p style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--txM)", marginBottom: 16 }}>
                Install the Tome Deploy GitHub App to enable automatic deployments on push and PR previews.
              </p>
              <a
                href={`https://github.com/apps/tome-deploy/installations/new?state=${slug}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-primary"
                style={{ display: "inline-block", padding: "10px 24px", fontSize: 13, textDecoration: "none", borderRadius: 6 }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>
                  Install Tome Deploy on GitHub
                </span>
              </a>
              <p style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--txM)", marginTop: 20, marginBottom: 12 }}>
                After you install the app, enter the repository you want to connect.
              </p>
              <form onSubmit={connectGithub} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
                <label style={{ flex: "1 1 200px", minWidth: 0 }}>
                  <span className="field-label">GitHub repository</span>
                  <input
                    className="input-field"
                    placeholder="owner/repository"
                    value={githubRepoInput}
                    onChange={(e) => setGithubRepoInput(e.target.value)}
                    autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off"
                  />
                </label>
                <label style={{ width: 120 }}>
                  <span className="field-label">Branch name</span>
                  <input
                    className="input-field"
                    placeholder="main"
                    value={githubBranch}
                    onChange={(e) => setBranchInput(e.target.value)}
                    autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off"
                  />
                </label>
                <button className="btn-primary" type="submit" disabled={!githubRepoInput.trim() || githubConnecting} style={{ padding: "10px 24px", fontSize: 13 }}>
                  {githubConnecting ? "Connecting…" : "Connect"}
                </button>
              </form>
            </div>
          )}
          {githubError && (
            <p role="alert" style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--red)", marginTop: 8 }}>{githubError}</p>
          )}
        </div>}
      </div>}

      {githubConnected && <DocsUpdates key={slug + githubRepo} slug={slug} token={token} api={api} />}

      {/* SSO Configuration (Team plan only) */}
      {sso.notice}
      {user.plan === "team" && owned && sso.data !== undefined && (
        <div style={{ marginBottom: 40 }}>
          <h3 style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 400, fontStyle: "italic", fontSize: 24, color: "var(--tx)", marginBottom: 16 }}>Single Sign-On (SSO)</h3>
          <form onSubmit={e => { e.preventDefault(); void saveSso(); }} className="card" style={{ padding: 24 }}>
            {ssoType === "saml" && (
              <p>SAML sign-in is disabled. The site remains private. Configure OIDC to restore sign-in.</p>
            )}
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div>
                <label className="field-label" htmlFor="sso-issuer">OIDC issuer URL</label>
                <input id="sso-issuer" type="url" className="input-field" placeholder="https://accounts.google.com" value={ssoFields.issuer} onChange={(e) => setSsoFields({ ...ssoFields, issuer: e.target.value })}
                  autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
              </div>
              <div>
                <label className="field-label" htmlFor="sso-client-id">Client ID</label>
                <input id="sso-client-id" className="input-field" placeholder="your-client-id" value={ssoFields.clientId} onChange={(e) => setSsoFields({ ...ssoFields, clientId: e.target.value })}
                  autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
              </div>
              <div>
                <label className="field-label" htmlFor="sso-client-secret">Client secret</label>
                <input id="sso-client-secret" className="input-field" type="password" placeholder="your-client-secret" value={ssoFields.clientSecret} onChange={(e) => setSsoFields({ ...ssoFields, clientSecret: e.target.value })}
                  autoComplete="off" />
              </div>
            </div>

            {/* Allowed domains */}
            <div style={{ marginTop: 12 }}>
              <label className="field-label" htmlFor="sso-domains">Allowed email domains</label>
              <input id="sso-domains" className="input-field" placeholder="example.com, corp.io" value={ssoFields.allowedDomains} onChange={(e) => setSsoFields({ ...ssoFields, allowedDomains: e.target.value })}
                autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            </div>

            {/* Save button */}
            <div style={{ marginTop: 20, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
              <button className="btn-primary" type="submit" disabled={ssoSaving || !ssoFields.issuer.trim() || !ssoFields.clientId.trim() || !ssoFields.clientSecret} style={{ padding: "10px 24px", fontSize: 13 }}>
                {ssoSaving ? "Saving..." : "Save SSO Configuration"}
              </button>
              {ssoType === "oidc" && (
                <span style={{ fontFamily: "Inter, sans-serif", fontSize: 12, color: "var(--green)" }}>
                  SSO is active
                </span>
              )}
            </div>

            {ssoError && <p role="alert">{ssoError}</p>}
          </form>
        </div>
      )}

      {roles !== null && <div style={{ marginBottom: 40 }}>
        <h3 style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 400, fontStyle: "italic", fontSize: 24, color: "var(--tx)", marginBottom: 16 }}>Team Members</h3>
        <div className="card" style={{ padding: 24 }}>
          <p>Viewers can read an SSO site. Editors, admins and owners can use the editor. Adding the first member limits SSO access to the project creator and listed members.</p>
          <div role="status">{roleStatus}</div>
          {roleError && <p role="alert" style={{ color: "var(--red)" }}>{roleError}</p>}
          {members.notice}
          {roles && roles.length > 0 && (
            <div role="table" aria-label="Team Members" style={{ marginBottom: 20 }}>
              <div role="row" className="table-header" style={{ minWidth: 0, gap: 8, gridTemplateColumns: "minmax(0,1fr) 76px 78px" }}>
                <span role="columnheader">Email</span><span role="columnheader">Role</span><span role="columnheader">Action</span>
              </div>
              {roles.map((r) => (
                <div role="row" key={r.email} className="table-row" style={{ minWidth: 0, gap: 8, gridTemplateColumns: "minmax(0,1fr) 76px 78px" }}>
                  <span role="cell" style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--tx2)", overflowWrap: "anywhere" }}>{r.email}</span>
                  <span role="cell" style={{
                    fontFamily: "Inter, sans-serif", fontSize: 11, fontWeight: 600,
                    textTransform: "uppercase", letterSpacing: "0.3px",
                    padding: "3px 10px", borderRadius: 4,
                    background: r.role === "admin" || r.role === "owner" ? "var(--coralD)" : "var(--cdBg)",
                    color: r.role === "admin" || r.role === "owner" ? "var(--coral)" : "var(--txM)",
                    display: "inline-block",
                  }}>
                    {r.role}
                  </span>
                  <span role="cell">
                    <button
                      className="btn-ghost btn-sm"
                      style={{ color: "var(--red)", fontSize: 11, padding: "4px 12px", minHeight: 44, borderRadius: 4 }}
                      disabled={!project.data || changingRole || members.loading || !!members.error || sso.data === undefined || ssoSaving} onClick={() => changeRole(r.email)}
                    >
                      Remove
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Add member form */}
          {project.data && roles && !members.error && sso.data !== undefined && <div>
            <form onSubmit={e => { e.preventDefault(); void changeRole(newRoleEmail, newRole); }} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
              <label style={{ flex: "1 1 200px", minWidth: 0 }}>
                <span className="field-label">Member email</span>
                <input
                  className="input-field"
                  type="email" autoComplete="email" required placeholder="email@example.com"
                  value={newRoleEmail}
                  onChange={(e) => setNewRoleEmail(e.target.value)}
                  style={{ minHeight: 44, fontSize: 16 }}
                  ref={memberEmail}
                />
              </label>
              <label style={{ width: 120 }}>
                <span className="field-label">Member role</span>
                <select
                  className="input-field"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value)}
                  style={{ minHeight: 44, fontSize: 16 }}
                >
                  <option value="viewer">Viewer</option>
                  <option value="editor">Editor</option>
                  <option value="admin">Admin</option>
                  <option value="owner">Owner</option>
                </select>
              </label>
              <button className="btn-primary" type="submit" disabled={changingRole || ssoSaving || !newRoleEmail.trim()} style={{ padding: "10px 20px", minHeight: 44, fontSize: 13 }}>
                {changingRole ? "Saving…" : "Add or update"}
              </button>
            </form>
          </div>}
        </div>
      </div>}

      {/* Danger Zone */}
      {owned && <div style={{ paddingTop: 24, borderTop: "1px solid var(--bd)" }}>
        <h3 style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 400, fontStyle: "italic", fontSize: 24, color: "var(--red)", marginBottom: 16 }}>Danger Zone</h3>
        <div className="card dash-danger-card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderColor: "color-mix(in srgb, var(--red) 30%, transparent)", padding: 20 }}>
          <div>
            <p style={{ fontFamily: "Inter, sans-serif", fontWeight: 600, fontSize: 14, color: "var(--tx)", marginBottom: 4 }}>Delete this project</p>
            <p style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--txM)" }}>Permanently removes all deployments, files, and custom domains.</p>
          </div>
          <button
            className="btn-ghost btn-sm"
            style={{ color: "var(--red)", borderColor: "color-mix(in srgb, var(--red) 30%, transparent)", whiteSpace: "nowrap", borderRadius: 4 }}
            disabled={deleting}
            onClick={deleteProject}
          >
            Delete Project
          </button>
        </div>
        {deleteError && <p role="alert">{deleteError}</p>}
      </div>}
    </div>
  );
}

// ── Billing Page ───────────────────────────────────────────

function BillingPage({ token, user }: { token: string; user: User }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const plan = PLANS[user.plan] ?? PLANS.community;

  // Check for checkout success/cancel in URL
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("checkout") === "success") {
      setSuccess("Subscription activated! Your plan will update shortly.");
      window.history.replaceState(null, "", `${BASE}/billing`);
    } else if (params.get("checkout") === "cancelled") {
      setError("Checkout was cancelled.");
      window.history.replaceState(null, "", `${BASE}/billing`);
    }
  }, []);

  const handleCheckout = async (planId: string) => {
    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const successUrl = `${window.location.origin}${BASE}/billing?checkout=success`;
      const cancelUrl = `${window.location.origin}${BASE}/billing?checkout=cancelled`;
      const data = await api<{ url: string }>("/api/billing/checkout", {
        method: "POST",
        body: { planId, successUrl, cancelUrl },
        token,
      });
      if (!data.url) throw new Error("No checkout URL returned");
      window.location.href = data.url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start checkout. Please try again.");
      setLoading(false);
    }
  };

  const handlePortal = async () => {
    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const data = await api<{ url: string }>("/api/billing/portal", {
        method: "POST",
        body: { returnUrl: window.location.href },
        token,
      });
      if (!data.url) throw new Error("No portal URL returned");
      window.location.href = data.url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open billing portal. Please try again.");
      setLoading(false);
    }
  };

  // Find the next tier up from current plan
  const planKeys = Object.keys(PLANS);
  const currentIdx = planKeys.indexOf(user.plan);
  const nextPlanKey = currentIdx >= 0 && currentIdx < planKeys.length - 1 ? planKeys[currentIdx + 1] : null;
  const nextPlan = nextPlanKey ? PLANS[nextPlanKey] : null;

  return (
    <div className="rv">
      {/* Header */}
      <div style={{ marginBottom: 32 }}>
        <h1 style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 400, fontStyle: "italic", fontSize: 32, color: "var(--tx)", marginBottom: 8 }}>
          Billing & Subscription
        </h1>
        <p style={{ fontFamily: "Inter, sans-serif", fontSize: 14, color: "var(--txM)" }}>
          Manage your subscription tier and billing from one central hub.
        </p>
      </div>

      {/* Alerts */}
      {success && (
        <div style={{ padding: "14px 18px", marginBottom: 20, background: "color-mix(in srgb, var(--green) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--green) 30%, transparent)", borderRadius: 8, fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--green)" }}>
          {success}
        </div>
      )}
      {error && (
        <div style={{ padding: "14px 18px", marginBottom: 20, background: "color-mix(in srgb, var(--red) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--red) 30%, transparent)", borderRadius: 8, fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--red)" }}>
          {error}
        </div>
      )}

      {/* Two-column layout */}
      <div className="dash-grid" style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr", gap: 20, alignItems: "start" }}>
        {/* Left: Current Plan */}
        <LiquidRing block radius={12} bg="var(--sf)">
        <div style={{ padding: 28, background: "var(--sf)", borderRadius: 12 }}>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 }}>
            <div>
              <span style={{
                fontFamily: "Inter, sans-serif", fontSize: 10, fontWeight: 600,
                textTransform: "uppercase", letterSpacing: "0.5px",
                padding: "4px 10px", borderRadius: 4,
                background: "color-mix(in srgb, var(--green) 10%, transparent)", color: "var(--green)",
              }}>
                Active
              </span>
              <div style={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 28, fontWeight: 500, color: "var(--tx)", marginTop: 12 }}>
                {plan.name}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 2 }}>
                <span style={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 32, fontWeight: 400, color: "var(--coral)" }}>{plan.price === "Free" ? "Free" : plan.price.replace("/mo", "")}</span>
                {plan.price !== "Free" && <span style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--txM)" }}>/mo</span>}
              </div>
              {plan.price !== "Free" && <div style={{ fontFamily: "Inter, sans-serif", fontSize: 12, color: "var(--txM)", marginTop: 6 }}>Billed monthly</div>}
            </div>
          </div>

          {/* Features */}
          <div style={{ marginTop: 24 }}>
            <div style={{ fontFamily: "Inter, sans-serif", fontSize: 11, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", color: "var(--txM)", marginBottom: 12 }}>
              Included Features
            </div>
            {plan.features.map((f) => (
              <div key={f} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", fontFamily: "Inter, sans-serif", fontSize: 14, color: "var(--tx2)" }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--coral)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" />
                </svg>
                {f}
              </div>
            ))}
          </div>

          {user.hasBillingAccount && (
            <div style={{ marginTop: 24, paddingTop: 20, borderTop: "1px solid var(--bd)" }}>
              <button className="btn-ghost" onClick={handlePortal} disabled={loading} style={{ fontSize: 13, padding: "10px 20px", borderRadius: 6 }}>
                {loading ? "Redirecting..." : "Manage Billing →"}
              </button>
            </div>
          )}
        </div>
        </LiquidRing>

        {/* Right column */}
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {/* Upgrade card (if not on highest tier) */}
          {nextPlan && (
            <LiquidRing block radius={12} bg="var(--coralBtn)" onAccent>
            <div className="card-accent" style={{ padding: 28, background: "var(--coralBtn)", color: "#fff", borderRadius: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.5">
                  <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                </svg>
                <span style={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 22, fontWeight: 500 }}>
                  {nextPlan.name}
                </span>
              </div>
              <p style={{ fontFamily: "Inter, sans-serif", fontSize: 13, opacity: 0.85, lineHeight: 1.5, marginBottom: 20 }}>
                Unlock more with {nextPlan.name}: {nextPlan.features.slice(0, 2).join(", ")}, and more.
              </p>
              <button
                onClick={() => handleCheckout(nextPlanKey!)}
                disabled={loading}
                className="btn-ghost btn-on-accent"
                style={{
                  width: "100%", padding: "12px 24px", color: "#fff",
                  borderColor: "rgba(255,255,255,0.4)", borderRadius: 6, fontSize: 14,
                }}
              >
                {loading ? "Redirecting..." : `Upgrade to ${nextPlan.name} · ${nextPlan.price}`}
              </button>
            </div>
            </LiquidRing>
          )}

          {/* All plans comparison */}
          <LiquidRing block radius={12} bg="var(--sf)">
          <div style={{ padding: 28, background: "var(--sf)", borderRadius: 12 }}>
            <div style={{ fontFamily: "Inter, sans-serif", fontSize: 12, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", color: "var(--txM)", marginBottom: 16 }}>
              All Plans
            </div>
            {Object.entries(PLANS).map(([key, p]) => (
              <div key={key} style={{
                display: "flex", justifyContent: "space-between", alignItems: "center",
                padding: "12px 0", borderBottom: "1px solid var(--bd)",
              }}>
                <div>
                  <span style={{ fontFamily: "Inter, sans-serif", fontSize: 14, fontWeight: 500, color: key === user.plan ? "var(--coral)" : "var(--tx)" }}>
                    {p.name}
                  </span>
                  {key === user.plan && (
                    <span style={{ fontFamily: "Inter, sans-serif", fontSize: 10, color: "var(--coral)", marginLeft: 8 }}>Current</span>
                  )}
                </div>
                <span style={{ fontFamily: '"Fira Code", monospace', fontSize: 13, color: "var(--txM)" }}>
                  {p.price}
                </span>
              </div>
            ))}
          </div>
          </LiquidRing>

          {/* Billing support */}
          <LiquidRing block radius={12} bg="var(--sf)">
          <div style={{ padding: 20, display: "flex", alignItems: "center", gap: 14, background: "var(--sf)", borderRadius: 12 }}>
            <div style={{
              width: 36, height: 36, borderRadius: 8, background: "var(--coralD)",
              display: "flex", alignItems: "center", justifyContent: "center",
            }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--coral)" strokeWidth="1.5">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </div>
            <div>
              <div style={{ fontFamily: "Inter, sans-serif", fontSize: 14, fontWeight: 500, color: "var(--tx)" }}>Billing Support</div>
              <a href="mailto:support@tome.center" className="action-link">
                Contact support →
              </a>
            </div>
          </div>
          </LiquidRing>
        </div>
      </div>
    </div>
  );
}

// ── Settings Page ──────────────────────────────────────────

function SettingsPage({ user, token, onLogout }: { user: User; token: string; onLogout: () => void }) {
  const [showToken, setShowToken] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const plan = PLANS[user.plan] ?? PLANS.community;

  const copyToken = async () => {
    try {
      await navigator.clipboard.writeText(token);
      setCopyStatus("Copied");
    } catch {
      setCopyStatus("Copy failed. Select the token and copy it.");
    }
  };

  const labelStyle: React.CSSProperties = {
    fontFamily: "Inter, sans-serif", fontSize: 11, color: "var(--txM)",
    textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 4,
  };

  const valueStyle: React.CSSProperties = {
    fontFamily: "Inter, sans-serif", fontSize: 14, color: "var(--tx)", fontWeight: 500,
  };

  return (
    <div className="rv">
      {/* Header */}
      <div style={{ marginBottom: 32 }}>
        <h1 style={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 400, fontStyle: "italic", fontSize: 32, color: "var(--tx)", marginBottom: 8 }}>
          Account Settings
        </h1>
        <p style={{ fontFamily: "Inter, sans-serif", fontSize: 14, color: "var(--txM)" }}>
          Manage your profile and developer credentials.
        </p>
      </div>

      {/* Two-column: Profile + API Token */}
      <div className="dash-grid" style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr", gap: 20, marginBottom: 20 }}>
        {/* Profile Card */}
        <LiquidRing block radius={12} bg="var(--sf)">
        <div style={{ padding: 28, background: "var(--sf)", borderRadius: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 24 }}>
            {user.avatarUrl ? (
              <img src={user.avatarUrl} alt="" style={{ width: 64, height: 64, borderRadius: 12, border: "2px solid var(--bd)" }} />
            ) : (
              <div style={{
                width: 64, height: 64, borderRadius: 12, background: "var(--coralD)",
                display: "flex", alignItems: "center", justifyContent: "center",
                fontFamily: '"Cormorant Garamond", serif', fontSize: 28, fontWeight: 400, color: "var(--coral)",
                border: "2px solid var(--bd)",
              }}>
                {(user.name || user.email).charAt(0).toUpperCase()}
              </div>
            )}
            <div style={{ flex: 1 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span style={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 22, fontWeight: 500, color: "var(--tx)" }}>
                  {user.name || user.email}
                </span>
                <span style={{
                  fontFamily: "Inter, sans-serif", fontSize: 10, fontWeight: 600, textTransform: "uppercase",
                  letterSpacing: "0.5px", padding: "4px 10px", borderRadius: 4,
                  background: "var(--coralD)", color: "var(--coral)", border: "1px solid var(--coral)",
                }}>
                  {plan.name}
                </span>
              </div>
              {user.name && (
                <p style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--txM)", marginTop: 4 }}>{user.email}</p>
              )}
            </div>
          </div>

          {/* Info grid */}
          <div className="dash-settings-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 24 }}>
            <div>
              <div style={labelStyle}>Email Address</div>
              <div style={valueStyle}>{user.email}</div>
            </div>
            <div>
              <div style={labelStyle}>Plan</div>
              <div style={valueStyle}>{plan.name} · {plan.price}</div>
            </div>
            <div>
              <div style={labelStyle}>Member Since</div>
              <div style={valueStyle}>{new Date(user.createdAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}</div>
            </div>
          </div>
        </div>
        </LiquidRing>

        {/* API Credentials Card */}
        <LiquidRing block radius={12} bg="var(--sf)">
        <div style={{ padding: 28, background: "var(--sf)", borderRadius: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--coral)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
            </svg>
            <span style={{ fontFamily: "Inter, sans-serif", fontSize: 12, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", color: "var(--coral)" }}>
              API Credentials
            </span>
          </div>
          <p style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--txM)", marginBottom: 16, lineHeight: 1.5 }}>
            Use this token to authenticate your requests to the Tome API.
          </p>

          <div className="token-box" style={{ marginBottom: 8 }}>
            <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere", userSelect: "all" }}>
              {showToken ? token : "•".repeat(32)}
            </span>
            <div style={{ display: "flex", gap: 4 }}>
              <button className="nav-link" onClick={() => setShowToken(!showToken)} style={{ fontSize: 12, padding: "4px 8px" }}>
                {showToken ? "Hide" : "Show"}
              </button>
              <button className="nav-link" onClick={copyToken} style={{ fontSize: 12, padding: "4px 8px" }} aria-label="Copy API token">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
              </button>
            </div>
          </div>
          <p role="status">{copyStatus}</p>
          <p style={{ fontFamily: "Inter, sans-serif", fontSize: 12, color: "var(--txM)", lineHeight: 1.5 }}>
            For security, never share your tokens in client-side code.
          </p>
        </div>
        </LiquidRing>
      </div>

      {/* Bottom row: Plan + Danger Zone */}
      <div className="dash-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
        {/* Active Plan */}
        <LiquidRing block radius={12} bg="var(--coralBtn)" onAccent>
        <div className="card-accent" style={{ padding: 28, background: "var(--coralBtn)", color: "#fff", borderRadius: 12 }}>
          <div style={{ fontFamily: "Inter, sans-serif", fontSize: 11, textTransform: "uppercase", letterSpacing: "0.5px", color: "rgba(255,255,255,0.9)", marginBottom: 8 }}>Active Plan</div>
          <div style={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 28, fontWeight: 400, marginBottom: 4 }}>
            {plan.name}
          </div>
          <div style={{ fontFamily: "Inter, sans-serif", fontSize: 14, opacity: 0.8 }}>
            {plan.price}
          </div>
          <a href={`${BASE}/billing`} onClick={(e) => { e.preventDefault(); navigate("/billing"); }} className="action-link-white">
            Manage plan →
          </a>
        </div>
        </LiquidRing>

        {/* Danger Zone */}
        <LiquidRing block radius={12} bg="var(--sf)">
        <div style={{ padding: 28, background: "var(--sf)", borderRadius: 12 }}>
          <div style={{ fontFamily: "Inter, sans-serif", fontSize: 12, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", color: "var(--red)", marginBottom: 12 }}>
            Danger Zone
          </div>
          <p style={{ fontFamily: "Inter, sans-serif", fontSize: 13, color: "var(--txM)", marginBottom: 16, lineHeight: 1.5 }}>
            Sign out of your account. Your projects and data will remain intact.
          </p>
          <button className="btn-ghost btn-danger" onClick={onLogout} style={{ padding: "8px 20px", fontSize: 13, borderRadius: 6 }}>
            Sign Out
          </button>
        </div>
        </LiquidRing>
      </div>
    </div>
  );
}

// ── App ────────────────────────────────────────────────────

class PageBoundary extends React.Component<{ children: React.ReactNode }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert">
        <p>This page could not be displayed.</p>
        <button className="btn-ghost" onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
  }
}

export function App() {
  const [auth, setAuth] = useState<AuthState>({ status: "loading" });
  const [isDark, setIsDark] = useState(() => document.documentElement.style.colorScheme === "dark");
  const [route, setRoute] = useState(window.location.pathname || `${BASE}/`);
  const [attempt, setAttempt] = useState(0);
  const { page, params: { slug } } = matchRoute(route);

  useEffect(() => {
    if (auth.status !== "logged_in") {
      document.title = auth.status === "logged_out" ? "Sign in — Tome" : "Tome — Dashboard";
      return;
    }
    const titles: Record<string, string> = { billing: "Billing", settings: "Settings", chat: "Chat", editor: "Editor" };
    const title = titles[page] ?? "Projects";
    if (page === "project") {
      document.title = `${slug} — Tome`;
    } else if (slug) {
      document.title = `${title} — ${window.history.state?.projectName || slug} — Tome`;
    } else {
      document.title = `${title} — Tome`;
    }
  }, [auth, page, slug]);

  // Listen for popstate (back/forward + navigate() calls)
  useEffect(() => {
    const onNav = () => setRoute(window.location.pathname || `${BASE}/`);
    window.addEventListener("popstate", onNav);
    return () => window.removeEventListener("popstate", onNav);
  }, []);

  // Check for existing token on mount
  useEffect(() => {
    if (DEV_MOCK) {
      setAuth({ status: "logged_in", token: "mock", user: MOCK_USER });
      return;
    }
    let token;
    try {
      token = localStorage.getItem("tome_token");
    } catch {
      setAuth({ status: "error", message: "Allow site storage to sign in." });
      return;
    }
    if (!token) {
      setAuth({ status: "logged_out" });
      return;
    }
    let active = true;
    api<User>("/api/auth/me", { token })
      .then((user) => { if (active) setAuth({ status: "logged_in", token, user }); })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          localStorage.removeItem("tome_token");
          setAuth({ status: "logged_out" });
        } else {
          setAuth({ status: "error", message: err.message });
        }
      });
    return () => { active = false; };
  }, [attempt]);

  // Only an explicit override sets data-theme, including before React loads.
  React.useLayoutEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!media) return;
    const followSystem = () => {
      if (!document.documentElement.dataset.theme) setIsDark(media.matches);
    };
    followSystem();
    media.addEventListener("change", followSystem);
    return () => media.removeEventListener("change", followSystem);
  }, []);

  function setDark(dark: boolean) {
    const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
    const root = document.documentElement;
    if (dark === systemDark) delete root.dataset.theme;
    else root.dataset.theme = dark ? "dark" : "light";
    setIsDark(dark);
    try {
      if (root.dataset.theme) localStorage.setItem("tome-theme", root.dataset.theme);
      else localStorage.removeItem("tome-theme");
    } catch { /* Keep the choice for this visit. */ }
  }

  const theme = isDark ? THEMES.dark : THEMES.light;
  React.useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.colorScheme = isDark ? "dark" : "light";
    for (const [key, val] of Object.entries(theme)) {
      root.style.setProperty(key, val);
    }
  }, [theme, isDark]);

  const handleLogin = useCallback((token: string, user: User) => {
    localStorage.setItem("tome_token", token);
    setAuth({ status: "logged_in", token, user });
    navigate("/");
  }, []);

  const handleLogout = () => {
    localStorage.removeItem("tome_token");
    setAuth({ status: "logged_out" });
    navigate("/login");
  };

  // Loading state
  if (auth.status === "loading" || auth.status === "error") {
    return (
      <>
        <style>{CSS}</style>
        <div style={{ minHeight: "var(--viewport-height)", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--bg)" }}>
          {auth.status === "error" ? (
            <div role="alert">
              <p>{auth.message}</p>
              <button className="btn-ghost" onClick={() => {
                setAuth({ status: "loading" });
                setAttempt(n => n + 1);
              }}>Try again</button>
            </div>
          ) : (
              <p style={{ fontFamily: "Inter, sans-serif", fontSize: 14, color: "var(--txM)", animation: "pulse 2s infinite" }}>Loading…</p>
          )}
        </div>
      </>
    );
  }

  // Logged out
  if (auth.status === "logged_out") {
    return (
      <>
        <style>{CSS}</style>
        <PageBoundary key={route}><LoginPage onLogin={handleLogin} /></PageBoundary>
      </>
    );
  }

  // Logged in — route to page
  const { token, user } = auth;

  let content: React.ReactNode;
  switch (page) {
    case "chat":
      content = <ChatPage slug={slug} token={token} api={api} />;
      break;
    case "editor":
      content = <React.Suspense fallback={<p role="status">Loading editor…</p>}>
        <EditorPage slug={slug} token={token} user={user} />
      </React.Suspense>;
      break;
    case "project":
      content = <ProjectDetailPage slug={slug} token={token} user={user} />;
      break;
    case "billing":
      content = <BillingPage token={token} user={user} />;
      break;
    case "settings":
      content = <SettingsPage user={user} token={token} onLogout={handleLogout} />;
      break;
    default:
      content = <ProjectsPage user={user} token={token} />;
  }

  return (
    <>
      <style>{CSS}</style>
      <Shell user={user} isDark={isDark} setDark={setDark}>
        <PageBoundary key={route}>{content}</PageBoundary>
      </Shell>
    </>
  );
}
