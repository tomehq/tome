import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, within, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App.js";
import html from "../index.html?raw";

// ── Helpers ────────────────────────────────────────────────

const mockUser = {
  id: "user-1",
  email: "test@example.com",
  name: "Test User",
  avatarUrl: null,
  plan: "community",
  createdAt: "2026-01-01T00:00:00Z",
};

const mockProjects = [
  {
    id: "proj-1",
    slug: "my-docs",
    name: "my-docs",
    deployStatus: "live",
    passwordRequired: false,
    ssoEnabled: false,
    lastDeployAt: new Date().toISOString(),
    fileCount: 12,
    totalSize: 51200,
    url: "https://my-docs.tome.center",
    createdAt: "2026-01-01T00:00:00Z",
  },
];

const mockDeployments = [
  {
    id: "dep-1-full-uuid",
    status: "live",
    fileCount: 12,
    totalSize: 51200,
    createdAt: "2026-03-09T10:00:00Z",
    finalizedAt: "2026-03-09T10:01:00Z",
    url: "https://my-docs.tome.center",
  },
];

const mockProviders = [
  { id: "github", name: "GitHub", authorizeUrl: "https://github.com/login/oauth/authorize?test=1&state=github" },
  { id: "google", name: "Google", authorizeUrl: "https://accounts.google.com/o/oauth2/auth?test=1" },
];

function mockFetch(overrides: Record<string, unknown> = {}) {
  return vi.fn(async (url: string, opts?: RequestInit) => {
    const path = new URL(url).pathname;
    const method = opts?.method ?? "GET";

    if (method === "GET" && path === "/api/auth/providers") {
      return Response.json({ providers: overrides.providers ?? mockProviders, emailEnabled: false });
    }
    if (method === "POST" && path === "/api/auth/oauth/callback") {
      return Response.json({ token: "tome_test123", userId: "user-1", email: "test@example.com" });
    }
    if (method === "GET" && path === "/api/auth/me") {
      if (overrides.authFail) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
      return Response.json(overrides.user ?? mockUser);
    }
    if (method === "GET" && path === "/api/docs-updates/my-docs/status") {
      return Response.json({ enabled: false, provider: "openai", connected: true, available: true, used: 0, limit: 20, runs: [] });
    }
    if (method === "GET" && path === "/api/github/status/my-docs") {
      return Response.json({ connected: false });
    }
    if (method === "GET" && path === "/api/sso/config/my-docs") {
      return Response.json({ error: "SSO not configured" }, { status: 404 });
    }
    if (method === "GET" && path === "/api/roles/my-docs") {
      return Response.json({ roles: overrides.roles ?? [] });
    }
    if (method === "GET" && path === "/api/deploy/projects") {
      return Response.json(overrides.projects ?? mockProjects);
    }
    if (method === "GET" && path.match(/\/api\/deploy\/projects\/[\w-]+\/deployments/)) {
      return Response.json(overrides.deployments ?? mockDeployments);
    }
    if (method === "GET" && (path === "/api/domains" || path === "/api/domains/")) {
      return Response.json(overrides.domains ?? []);
    }
    if (method === "POST" && (path === "/api/domains" || path === "/api/domains/")) {
      return Response.json({ domain: "docs.example.com", verified: false, sslStatus: "pending", dnsRecords: [] });
    }
    if (method === "GET" && path === "/api/analytics/summary") {
      return Response.json(overrides.analytics ?? { totalPageViews: 0, uniqueVisitors: 0, topPages: [], topReferrers: [], viewsByDay: [], topSearchQueries: [], zeroResultQueries: [], totalSearches: 0, thumbsDown: 0, thumbsUp: 0, feedback: [] });
    }
    if (method === "POST" && path === "/api/billing/checkout") {
      return Response.json({ url: "https://checkout.stripe.com/test", sessionId: "cs_test" });
    }
    if (method === "POST" && path === "/api/billing/portal") {
      return Response.json({ url: overrides.portalUrl ?? "https://billing.stripe.com/test" });
    }
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  }) as typeof fetch;
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/dashboard");
  vi.restoreAllMocks();
});

describe("Dashboard theme", () => {
  function start(dark: boolean) {
    const media = Object.assign(new EventTarget(), { matches: dark });
    vi.stubGlobal("matchMedia", () => media);
    vi.stubGlobal("fetch", mockFetch());
    localStorage.setItem("tome_token", "dummy");
    const script = new DOMParser().parseFromString(html, "text/html").querySelector("head script");
    new Function(script!.textContent!)();
    render(<App />);
    return (matches: boolean) => act(() => {
      media.matches = matches;
      media.dispatchEvent(new Event("change"));
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    delete document.documentElement.dataset.theme;
    document.documentElement.style.removeProperty("color-scheme");
    document.documentElement.style.removeProperty("--bg");
  });

  it("restores light on a dark system and resumes following the system after clearing it", async () => {
    localStorage.setItem("tome-theme", "light");
    const change = start(true);
    const toggle = await screen.findByLabelText("Toggle theme");
    expect(toggle).toHaveTextContent("Dark mode");
    change(false);
    change(true);
    expect(toggle).toHaveTextContent("Dark mode");
    await userEvent.click(toggle);
    expect(localStorage.getItem("tome-theme")).toBeNull();
    change(false);
    expect(toggle).toHaveTextContent("Dark mode");
  });

  it("tracks the system until the user saves an override", async () => {
    const change = start(false);
    const toggle = await screen.findByLabelText("Toggle theme");
    change(true);
    expect(toggle).toHaveTextContent("Light mode");
    expect(localStorage.getItem("tome-theme")).toBeNull();
    await userEvent.click(toggle);
    expect(localStorage.getItem("tome-theme")).toBe("light");
    change(false);
    change(true);
    expect(toggle).toHaveTextContent("Dark mode");
  });

  it("keeps the selected theme for this visit when theme storage throws", async () => {
    const { getItem, setItem } = Storage.prototype;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
      if (key === "tome-theme") throw new Error("Storage unavailable");
      return getItem.call(this, key);
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key === "tome-theme") throw new Error("Storage unavailable");
      setItem.call(this, key, value);
    });
    const change = start(true);
    await userEvent.click(await screen.findByLabelText("Toggle theme"));
    change(false);
    change(true);
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("keeps the system theme and shows a retry when site storage is blocked", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Storage blocked"); });
    start(true);
    expect(await screen.findByRole("alert")).toHaveTextContent("Allow site storage");
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });
});

it("confirms the first SSO member and returns focus after removal", async () => {
  localStorage.setItem("tome_token", "tome_test123");
  window.history.replaceState(null, "", "/dashboard/project/my-docs");
  const fallback = mockFetch();
  let roles: Array<{ email: string; role: string }> = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/api/sso/config/my-docs")) return Response.json({ ssoType: "oidc", allowedDomains: [] });
    if (url.endsWith("/api/roles/my-docs")) return Response.json({ roles });
    if (url.endsWith("/api/roles")) {
      roles = init?.method === "POST" ? [JSON.parse(String(init.body))] : [];
      return Response.json({});
    }
    return fallback(url, init);
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  render(<App />);
  const email = await screen.findByLabelText("Member email");
  await userEvent.type(email, "reader@example.test");
  const add = screen.getByRole("button", { name: "Add or update" });
  await userEvent.click(add);
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("SSO"));
  expect(roles).toEqual([]);
  await userEvent.click(add);
  await userEvent.click(await screen.findByRole("button", { name: "Remove" }));
  expect(await screen.findByText("Removed reader@example.test.")).toBeVisible();
  expect(email).toHaveFocus();
});

it("lists members without SSO, posts to the roles API and surfaces the plan limit", async () => {
  localStorage.setItem("tome_token", "tome_test123");
  window.history.replaceState(null, "", "/dashboard/project/my-docs");
  const fallback = mockFetch({ roles: [{ email: "one@example.test", role: "editor" }] });
  const changes: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/api/roles")) {
      changes.push([init?.method, JSON.parse(String(init?.body))]);
      return Response.json({ error: "Upgrade to Team" }, { status: 403 });
    }
    return fallback(url, init);
  });
  render(<App />);
  expect(await screen.findByText("one@example.test")).toBeVisible();
  await userEvent.type(screen.getByLabelText("Member email"), "new@example.test");
  await userEvent.selectOptions(screen.getByLabelText("Member role"), "editor");
  await userEvent.click(screen.getByRole("button", { name: "Add or update" }));
  expect(await screen.findByText("Upgrade to Team")).toBeVisible();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await userEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(changes).toEqual([
    ["POST", { projectSlug: "my-docs", email: "new@example.test", role: "editor" }],
    ["DELETE", { projectSlug: "my-docs", email: "one@example.test" }],
  ]);
});

it("links shared projects straight to the editor", async () => {
  localStorage.setItem("tome_token", "tome_test123");
  vi.stubGlobal("fetch", mockFetch({ projects: [{ shared: true, slug: "docs", name: "Docs" }] }));
  render(<App />);
  expect(await screen.findByRole("link", { name: /Shared Docs Open editor/ })).toHaveAttribute("href", "/dashboard/project/docs/editor");
  expect(screen.queryByTitle("Delete project")).toBeNull();
});

// ── Login Page ─────────────────────────────────────────────

describe("Login", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  async function startSignIn(name: string) {
    const page = render(<App />);
    const link = await screen.findByRole<HTMLAnchorElement>("link", { name: "Continue with " + name });
    link.addEventListener("click", event => event.preventDefault(), { once: true });
    await userEvent.click(link);
    const url = new URL(link.href);
    page.unmount();
    return url;
  }

  function returnFromProvider(query: string) {
    window.history.replaceState(null, "", "/dashboard?code=code123" + query);
    return render(<App />);
  }

  function callbackRequests() {
    return vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/api/auth/oauth/callback"));
  }

  it.each(mockProviders)("signs in with $name using fresh state and the stored provider", async (provider) => {
    vi.stubGlobal("fetch", mockFetch());
    const first = await startSignIn(provider.name);
    const url = await startSignIn(provider.name);
    const state = url.searchParams.get("state");
    expect(state).toBeTruthy();
    expect(state).not.toBe(provider.id);
    expect(state).not.toBe(first.searchParams.get("state"));
    expect(url.searchParams.getAll("state")).toHaveLength(1);
    expect(url.searchParams.get("test")).toBe("1");
    expect(sessionStorage.length).toBeGreaterThan(0);

    returnFromProvider("&state=" + state);
    await waitFor(() => expect(localStorage.getItem("tome_token")).toBe("tome_test123"));
    expect(callbackRequests()).toHaveLength(1);
    expect(JSON.parse(String(callbackRequests()[0][1]?.body))).toEqual({
      provider: provider.id, code: "code123", redirectUri: window.location.origin + "/dashboard",
    });
  });

  it.each(["", "&state=github"])("rejects missing or wrong state (%s) before exchanging the code", async (query) => {
    vi.stubGlobal("fetch", mockFetch());
    await startSignIn("GitHub");
    returnFromProvider(query);
    expect(callbackRequests()).toHaveLength(0);
    expect(await screen.findByRole("alert")).toHaveTextContent(/sign in again/i);
    expect(window.location.search).toBe("");
  });

  it("rejects duplicate state parameters even if the first one matches", async () => {
    vi.stubGlobal("fetch", mockFetch());
    const url = await startSignIn("GitHub");
    returnFromProvider("&state=" + url.searchParams.get("state") + "&state=github");
    expect(callbackRequests()).toHaveLength(0);
    expect(await screen.findByRole("alert")).toHaveTextContent(/sign in again/i);
  });

  it("rejects a second callback with the same state", async () => {
    vi.stubGlobal("fetch", mockFetch());
    const url = await startSignIn("GitHub");
    const query = "&state=" + url.searchParams.get("state");
    const first = returnFromProvider(query);
    await waitFor(() => expect(localStorage.getItem("tome_token")).toBe("tome_test123"));
    first.unmount();
    localStorage.clear();
    returnFromProvider(query);
    expect(callbackRequests()).toHaveLength(1);
    expect(await screen.findByRole("alert")).toHaveTextContent(/sign in again/i);
  });

  it("renders OAuth provider buttons when no token stored", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Continue with GitHub")).toBeInTheDocument();
    });
    expect(screen.getByText("Continue with Google")).toBeInTheDocument();
  });

  it("shows sign-in page text", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Sign in to your account")).toBeInTheDocument();
    });
  });

  it("shows loading state while fetching providers", async () => {
    let resolveProviders: (v: Response) => void;
    const slowFetch = vi.fn((url: string) => {
      const path = new URL(url).pathname;
      if (path === "/api/auth/providers") {
        return new Promise<Response>((r) => { resolveProviders = r; });
      }
      return mockFetch()(url);
    }) as typeof fetch;
    vi.stubGlobal("fetch", slowFetch);

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Loading…")).toBeInTheDocument();
    });

    resolveProviders!(Response.json({ providers: mockProviders, emailEnabled: false }));
    expect(await screen.findByText("Continue with GitHub")).toBeVisible();
  });

  it("shows fallback when no providers available", async () => {
    vi.stubGlobal("fetch", mockFetch({ providers: [] }));
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText(/No sign-in providers available/)).toBeInTheDocument();
    });
  });

  it("redirects to login when token is invalid", async () => {
    localStorage.setItem("tome_token", "tome_invalid");
    vi.stubGlobal("fetch", mockFetch({ authFail: true }));
    render(<App />);
    await waitFor(() => {
      expect(localStorage.getItem("tome_token")).toBeNull();
    });
  });
});

// ── Projects Page ──────────────────────────────────────────

describe("Projects", () => {
  it("renders project list after auth", async () => {
    localStorage.setItem("tome_token", "tome_test123");
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("my-docs")).toBeInTheDocument();
    });
    // Status badge shows uppercase
    expect(screen.getByText("live")).toBeInTheDocument();
    expect(screen.getByText("12 files · 50 KB")).toBeVisible();
  });

  it("uses the singular for a one-file project", async () => {
    openDashboard("/", {}, { projects: [{ ...site, fileCount: 1 }] });
    expect(await screen.findByText("1 file · 50 KB")).toBeVisible();
  });

  it("shows only the onboarding steps when there are no projects", async () => {
    openDashboard("/", {}, { projects: [] });
    expect(await screen.findByRole("heading", { name: "Get started with Tome" })).toBeVisible();
    expect(screen.getByRole("button", { name: /Install Tome CLI/ })).toBeVisible();
    expect(screen.queryByText("No projects yet")).toBeNull();
  });

  it("renders Your Projects heading", async () => {
    localStorage.setItem("tome_token", "tome_test123");
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Your Projects")).toBeInTheDocument();
    });
  });
});

// ── Project Detail ─────────────────────────────────────────

describe("Project Detail", () => {
  beforeEach(() => {
    localStorage.setItem("tome_token", "tome_test123");
    window.history.replaceState(null, "", "/dashboard/project/my-docs");
  });

  it("opens AI chat from the project header", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "AI chat" }));
    expect(window.location.pathname).toBe("/dashboard/project/my-docs/chat");
    expect(screen.getByRole("heading", { name: "AI chat" })).toHaveFocus();
  });

  it("replaces a legacy SAML configuration through the OIDC endpoint", async () => {
    const fallback = mockFetch();
    const requests: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path === "/api/auth/me") return Response.json({ ...mockUser, plan: "team" });
      if (path === "/api/sso/config/my-docs") return Response.json({ ssoType: "saml", allowedDomains: ["one.test"] });
      if (path === "/api/sso/config" && init?.method === "POST") {
        requests.push(JSON.parse(String(init.body)));
        return Response.json({ ok: true, configId: "new" });
      }
      return fallback(url, init);
    });
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText(/SAML sign-in is disabled/)).toBeInTheDocument();
    expect(screen.queryByText("SAML 2.0")).toBeNull();
    expect(screen.queryByText("SSO is active")).toBeNull();
    await user.type(screen.getByLabelText("OIDC issuer URL"), "https://id.example");
    await user.type(screen.getByLabelText("Client ID"), "client");
    await user.type(screen.getByLabelText("Client secret"), "secret");
    await user.type(screen.getByLabelText("Allowed email domains"), ", two.test");
    await user.click(screen.getByText("Save SSO Configuration"));
    expect(await screen.findByText("SSO is active")).toBeInTheDocument();
    expect(requests).toEqual([{
      projectSlug: "my-docs", ssoType: "oidc", oidcIssuer: "https://id.example",
      oidcClientId: "client", oidcClientSecret: "secret", allowedDomains: ["one.test", "two.test"],
    }]);
  });

  it("renders deployment history", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("dep-1-full-u")).toBeInTheDocument(); // 12-char truncated ID
    });
    expect(screen.getByText("Deployments")).toBeInTheDocument();
  });

  it.each([
    [1, "1 file"],
    [1240, `${(1240).toLocaleString()} files`],
  ] as const)("shows the live deployment's size and file count for %i files", async (fileCount, label) => {
    const live = { ...mockDeployments[0], fileCount, totalSize: 46 * 1024 * 1024 };
    openDashboard(projectRoute, {}, { deployments: [live] });
    expect(await screen.findByText(`Live · ${label} · 46 MB`)).toBeVisible();
  });

  it("shows only Offline when the deployment failed", async () => {
    openDashboard(projectRoute, {}, { deployments: [{ ...mockDeployments[0], status: "failed" }] });
    expect(await screen.findByText("Offline")).toBeVisible();
    expect(screen.queryByText(/files ·/)).toBeNull();
  });

  it("renders breadcrumb navigation", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await waitFor(() => {
      // my-docs appears in breadcrumb and page title
      expect(screen.getAllByText("my-docs").length).toBeGreaterThanOrEqual(2);
    });
    // Projects appears in sidebar nav and breadcrumb
    expect(screen.getAllByText("Projects").length).toBeGreaterThanOrEqual(2);
  });

  it("renders analytics summary when data exists", async () => {
    vi.stubGlobal("fetch", mockFetch({
      analytics: {
        totalPageViews: 1500,
        uniqueVisitors: 320,
        topPages: [{ url: "/docs/api", views: 500 }],
        topReferrers: [{ referrer: "https://search.test", count: 24 }],
        topSearchQueries: [{ query: "install", count: 25 }],
        zeroResultQueries: [{ query: "missing term", count: 4 }],
        totalSearches: 29,
        thumbsUp: 0, thumbsDown: 1,
        feedback: [{ id: "e", pageId: "guide/start", rating: "down", comment: "Needs examples", createdAt: "2026-12-29T14:20:00Z" }],
        viewsByDay: [],
      },
    }));
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("1,500")).toBeInTheDocument();
    });
    expect(screen.getByText("320")).toBeInTheDocument();
    expect(screen.getByText("/docs/api")).toBeInTheDocument();
    expect(screen.getByText("https://search.test")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^search$/i }));
    expect(screen.getByText("29")).toBeInTheDocument();
    expect(screen.getByText("install")).toBeInTheDocument();
    expect(screen.getByText("missing term")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^feedback$/i }));
    expect(screen.getByText("guide/start")).toBeInTheDocument();
    expect(screen.getByText(/Not helpful/)).toBeInTheDocument();
    expect(screen.getByText("Needs examples")).toBeInTheDocument();
    expect(screen.getByText("2026-12-29 UTC")).toHaveAttribute("datetime", "2026-12-29T14:20:00Z");
  });

  it("renders domain management section", async () => {
    vi.stubGlobal("fetch", mockFetch({
      domains: [{
        domain: "docs.acme.io",
        verified: true,
        sslStatus: "active",
        dnsRecords: [{ type: "CNAME", name: "docs", value: "my-docs.tome.center", verified: true }],
      }],
    }));
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("docs.acme.io")).toBeInTheDocument();
    });
    expect(screen.getByText("Verified & Active")).toBeInTheDocument();
  });
});

// ── GitHub connect form ────────────────────────────────────

describe("GitHub connect form", () => {
  beforeEach(() => {
    localStorage.setItem("tome_token", "tome_test123");
    window.history.replaceState(null, "", "/dashboard/project/my-docs");
  });

  async function submitRepository(connectResponse: () => Response) {
    const connectRequests: unknown[] = [];
    const otherRoutes = mockFetch();
    vi.stubGlobal("fetch", vi.fn(async (url: string, opts?: RequestInit) => {
      if (new URL(url).pathname !== "/api/github/connect") return otherRoutes(url, opts);
      connectRequests.push(JSON.parse(String(opts?.body)));
      return connectResponse();
    }));
    render(<App />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("GitHub repository"), "acme/docs{Enter}");
    return connectRequests;
  }

  async function disconnectRepository(response: Response) {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const otherRoutes = mockFetch();
    const requests: RequestInit[] = [];
    vi.stubGlobal("fetch", async (url: string, opts: RequestInit = {}) => {
      const path = new URL(url).pathname;
      if (path === "/api/github/status/my-docs") {
        return Response.json({ connected: true, repository: "acme/docs", branch: "main" });
      }
      if (path !== "/api/github/connect") return otherRoutes(url, opts);
      requests.push(opts);
      return response;
    });
    render(<App />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Disconnect" }));
    return requests;
  }

  it("disconnects the current project and shows the connect form", async () => {
    const requests = await disconnectRepository(Response.json({ ok: true }));

    expect(requests).toMatchObject([{
      method: "DELETE",
      body: JSON.stringify({ slug: "my-docs" }),
      headers: { Authorization: "Bearer tome_test123" },
    }]);
    expect(await screen.findByLabelText("GitHub repository")).toBeInTheDocument();
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
  });

  it("shows a disconnect error and keeps the repository connected", async () => {
    await disconnectRepository(Response.json({ error: "Project not found" }, { status: 404 }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Project not found");
    expect(screen.getByText("acme/docs")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeEnabled();
  });

  it("connects a repository without sending an installation id", async () => {
    const requests = await submitRepository(
      () => Response.json({ ok: true, repository: "acme/docs", branch: "main" }),
    );

    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("acme/docs")).toBeInTheDocument();
    expect(requests).toEqual([{ slug: "my-docs", repository: "acme/docs", branch: "main" }]);
  });

  it("shows why the server refused the connection", async () => {
    await submitRepository(
      () => Response.json({ error: "Sign in to Tome with GitHub first." }, { status: 403 }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Sign in to Tome with GitHub first.");
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
  });
});

// ── Billing ────────────────────────────────────────────────

describe("Billing", () => {
  beforeEach(() => {
    localStorage.setItem("tome_token", "tome_test123");
    window.history.replaceState(null, "", "/dashboard/billing");
  });

  it("shows current plan", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await waitFor(() => {
      // Community appears in current plan card and all plans list
      expect(screen.getAllByText("Community").length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.queryByRole("button", { name: /Manage Billing/ })).toBeNull();
  });

  it("lets a Community user with a billing account open the portal", async () => {
    vi.stubGlobal("fetch", mockFetch({
      user: { ...mockUser, hasBillingAccount: true }, portalUrl: "#portal",
    }));
    render(<App />);
    const returnUrl = window.location.href;
    await userEvent.click(await screen.findByRole("button", { name: /Manage Billing/ }));
    await waitFor(() => expect(window.location.hash).toBe("#portal"));
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/billing/portal"), expect.objectContaining({
      method: "POST", body: JSON.stringify({ returnUrl }),
    }));
  });

  it("lists unlimited custom domains for Team", async () => {
    vi.stubGlobal("fetch", mockFetch({ user: { ...mockUser, plan: "team" } }));
    render(<App />);
    expect(await screen.findByText("Unlimited custom domains")).toBeInTheDocument();
  });

  it("shows billing page heading", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Billing & Subscription")).toBeInTheDocument();
    });
  });

  it.each([["cloud", "500"], ["team", "2,000"]])("shows the %s chat allowance", async (plan, answers) => {
    vi.stubGlobal("fetch", mockFetch({ user: { ...mockUser, plan } }));
    render(<App />);
    expect(await screen.findByText(`AI chat (${answers} answers/month)`)).toBeVisible();
  });

  it("shows included features with check icons", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("10 deploys/mo")).toBeInTheDocument();
    });
    expect(screen.getByText("1 editor per project")).toBeVisible();
    expect(screen.getByText("100 MB storage")).toBeVisible();
    expect(screen.getByText("Community support")).toBeVisible();
  });
});

// ── Settings ───────────────────────────────────────────────

describe("Settings", () => {
  beforeEach(() => {
    localStorage.setItem("tome_token", "tome_test123");
    window.history.replaceState(null, "", "/dashboard/settings");
  });

  it.each([mockUser.name, ""])("shows email and plan once and opens billing for name %j", async name => {
    openDashboard("/settings", {}, { user: { ...mockUser, name, plan: "cloud" } });
    expect(await screen.findByText("Account Settings")).toBeVisible();
    const settings = within(screen.getByRole("main"));
    expect(settings.getByText(mockUser.email)).toBeVisible();
    if (name) expect(settings.getByText(name)).toBeVisible();
    expect(settings.getByText(/Cloud/)).toHaveTextContent("Cloud · $19.99/mo");
    expect(settings.getByText("Member Since")).toBeVisible();
    const manage = settings.getByRole("link", { name: /Manage plan/ });
    expect(manage).toHaveAttribute("href", "/dashboard/billing");
    await userEvent.click(manage);
    expect(window.location.pathname).toBe("/dashboard/billing");
    expect(await screen.findByText("Billing & Subscription")).toBeVisible();
  });

  it("shows API credentials section", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("API Credentials")).toBeInTheDocument();
    });
  });

  it("shows API token with show/hide toggle", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Show")).toBeInTheDocument();
    });
    const user = userEvent.setup();
    await user.click(screen.getByText("Show"));
    expect(screen.getByText("Hide")).toBeInTheDocument();
  });

  it("signs out and clears token", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(localStorage.getItem("tome_token")).toBeNull();
  });
});

// ── Navigation ─────────────────────────────────────────────

describe("Navigation", () => {
  it("renders sidebar nav links when authenticated", async () => {
    localStorage.setItem("tome_token", "tome_test123");
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Projects")).toBeInTheDocument();
    });
    expect(screen.getByText("Billing")).toBeInTheDocument();
    expect(screen.getByText("Settings")).toBeInTheDocument();
  });
});

// ── Responsive CSS ──────────────────────────────────────────

describe("Responsive layout", () => {
  it("applies responsive class names to layout elements", async () => {
    localStorage.setItem("tome_token", "tome_test123");
    vi.stubGlobal("fetch", mockFetch());
    const { container } = render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Projects")).toBeInTheDocument();
    });

    // Sidebar layout uses dash-layout and dash-sidebar
    expect(container.querySelector(".dash-layout")).toBeInTheDocument();
    expect(container.querySelector(".dash-sidebar")).toBeInTheDocument();
    expect(container.querySelector(".dash-main")).toBeInTheDocument();
  });

  it("applies responsive class to settings grid", async () => {
    localStorage.setItem("tome_token", "tome_test123");
    window.history.replaceState(null, "", "/dashboard/settings");
    vi.stubGlobal("fetch", mockFetch());
    const { container } = render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Account Settings")).toBeInTheDocument();
    });

    expect(container.querySelector(".dash-settings-grid")).toBeInTheDocument();
  });

  it("injects responsive CSS with media queries", async () => {
    vi.stubGlobal("fetch", mockFetch());
    const { container } = render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Loading…")).toBeInTheDocument();
    });

    const styleTag = container.closest("body")?.querySelector("style");
    expect(styleTag?.textContent).toContain("@media (max-width: 767px)");
    expect(styleTag?.textContent).toContain("@media (max-width: 480px)");
  });
});

// ── Loading, recovery and confirmed changes ─────────────────

const projectRoute = "/project/my-docs";
const site = { ...mockProjects[0], name: "My Handbook", url: null };
const domain = { domain: "guide.example.test", verified: false, dnsRecords: [] };
const unavailable = () => new Response(null, { status: 503 });

function openDashboard(
  route: string,
  routes: Record<string, () => Response | Promise<Response>> = {},
  fixtures: Record<string, unknown> = {},
) {
  if (route !== "/login") localStorage.setItem("tome_token", "saved");
  window.history.replaceState(null, "", "/dashboard" + route);
  const fallback = mockFetch({ projects: [site], ...fixtures });
  const requests = vi.fn(async (url: string, init?: RequestInit) => {
    const key = (init?.method ?? "GET") + " " + new URL(url).pathname;
    return routes[key]?.() ?? fallback(url, init);
  });
  vi.stubGlobal("fetch", requests);
  render(<App />);
  return requests;
}

it.each([
  ["/login", "Sign in to your account"],
  ["/", "Your Projects"],
  ["/billing", "Billing & Subscription"],
  ["/settings", "Account Settings"],
])("identifies the page at %s", async (route, title) => {
  openDashboard(route);
  expect(await screen.findAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(title);
});

it("names the sidebar links and moves the current page on navigation", async () => {
  openDashboard("/");
  const sidebar = within(await screen.findByRole("complementary"));
  for (const name of ["Tome", "Docs", "Home", mockUser.name]) {
    expect(sidebar.getByRole("link", { name })).toBeInTheDocument();
  }
  expect(sidebar.getByRole("link", { current: "page" })).toHaveAccessibleName("Projects");
  await userEvent.click(sidebar.getByRole("link", { name: "Billing" }));
  expect(sidebar.getByRole("link", { current: "page" })).toHaveAccessibleName("Billing");
});

it("only embeds a live project explicitly marked public", async () => {
  const live = mockProjects[0];
  openDashboard("/", {}, { projects: [
    live,
    { ...live, id: "2", slug: "private", passwordRequired: true },
    { ...live, id: "3", slug: "unknown", passwordRequired: undefined },
    { ...live, id: "7", slug: "single-sign-on", ssoEnabled: true },
    { ...live, id: "8", slug: "older-server", ssoEnabled: undefined },
    { ...live, id: "4", slug: "failed", deployStatus: "failed" },
    { ...live, id: "5", slug: "dashboard", url: window.location.origin },
    { ...live, id: "6", slug: "invalid", url: "about:blank" },
  ] });
  const preview = await screen.findByTitle("my-docs preview");
  expect(document.querySelectorAll("iframe")).toHaveLength(1);
  expect(preview).toHaveAttribute("aria-hidden", "true");
  expect(preview).toHaveAttribute("tabindex", "-1");
  expect(preview).toHaveAttribute("loading", "lazy");
});

it("keeps Delete and its failure outside the project link", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  openDashboard("/", { "DELETE /api/deploy/projects/my-docs": unavailable });
  const remove = await screen.findByRole("button", { name: "Delete" });
  expect(remove.closest("a")).toBeNull();
  await userEvent.click(remove);
  expect((await screen.findByRole("alert")).closest("a")).toBeNull();
  await userEvent.click(screen.getByRole("link", { name: /my-docs/ }));
  expect(window.location.pathname).toBe("/dashboard" + projectRoute);
});

it("labels project fields and describes a rejected domain on the input", async () => {
  openDashboard(projectRoute, { "POST /api/domains": () => Response.json({ error: "Already in use" }, { status: 409 }) });
  const field = await screen.findByLabelText<HTMLInputElement>("Custom domain");
  for (const name of ["Custom domain", "GitHub repository", "Branch name", "Member email", "Member role"]) {
    expect(screen.getByLabelText<HTMLInputElement>(name).labels).toHaveLength(1);
  }
  await userEvent.type(field, "docs.example.test{Enter}");
  await screen.findByRole("alert");
  expect(field).toBeInvalid();
  expect(field).toHaveAccessibleDescription("Already in use");
});

it("submits the labelled OIDC form with Enter", async () => {
  const save = vi.fn(() => Response.json({}));
  openDashboard(projectRoute, { "POST /api/sso/config": save }, { user: { ...mockUser, plan: "team" } });
  const issuer = await screen.findByLabelText<HTMLInputElement>("OIDC issuer URL");
  await userEvent.type(issuer, "https://id.example.test");
  await userEvent.type(screen.getByLabelText("Client ID"), "example");
  await userEvent.type(screen.getByLabelText("Client secret"), "dummy{Enter}");
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(issuer.labels).toHaveLength(1);
  expect(screen.getByLabelText("Client secret")).toHaveValue("");
});

it("announces the selected analytics view and exposes table headers and cells", async () => {
  openDashboard(projectRoute, {}, { roles: [{ email: "sam@example.test", role: "editor" }] });
  const overview = await screen.findByRole("button", { name: /overview/i, pressed: true });
  await userEvent.click(screen.getByRole("button", { name: /^search$/i }));
  expect(overview).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("button", { name: /^search$/i, pressed: true })).toBeVisible();
  for (const [name, header, value] of [["Deployments", "Files", "12"], ["Team Members", "Email", "sam@example.test"]]) {
    const table = within(screen.getByRole("table", { name }));
    expect(table.getByRole("columnheader", { name: header })).toBeVisible();
    expect(table.getByRole("cell", { name: value })).toBeVisible();
  }
});

it("moves the current step when choosing an onboarding instruction", async () => {
  openDashboard("/", {}, { projects: [] });
  expect(await screen.findByRole("button", { current: "step" })).toHaveTextContent("Install Tome CLI");
  await userEvent.click(screen.getByRole("button", { name: /Start developing/ }));
  expect(screen.getByRole("button", { current: "step" })).toHaveTextContent("Start developing");
});

function pendingResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { resolve, promise };
}

it("keeps the saved login on a blank 503, then signs out only on 401", async () => {
  const me = vi.fn().mockImplementationOnce(unavailable).mockResolvedValueOnce(new Response(null, { status: 401 }));
  openDashboard("/", { "GET /api/auth/me": me });
  expect(await screen.findByRole("alert")).toHaveTextContent("503");
  expect(localStorage.getItem("tome_token")).toBe("saved");
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Continue with GitHub")).toBeVisible();
  expect(localStorage.getItem("tome_token")).toBeNull();
  expect(document.title).toBe("Sign in — Tome");
});

it("retries a network failure with the saved login", async () => {
  const me = vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce(Response.json(mockUser));
  openDashboard("/", { "GET /api/auth/me": me });
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach Tome. Check your connection and try again.");
  await userEvent.click(screen.getByText("Try again"));
  expect(await screen.findByText("my-docs")).toBeVisible();
  expect(localStorage.getItem("tome_token")).toBe("saved");
});

it("shows the empty provider message only after a successful retry", async () => {
  const providers = vi.fn().mockImplementationOnce(unavailable).mockResolvedValueOnce(Response.json({ providers: [] }));
  openDashboard("/login", { "GET /api/auth/providers": providers });
  expect(await screen.findByRole("alert")).toHaveTextContent("sign-in options");
  expect(screen.queryByText(/No sign-in providers/)).toBeNull();
  await userEvent.click(screen.getByText("Try again"));
  expect(await screen.findByText(/No sign-in providers/)).toBeVisible();
});

it("keeps onboarding hidden until an empty project list loads successfully", async () => {
  const projects = vi.fn().mockImplementationOnce(unavailable).mockResolvedValueOnce(Response.json([]));
  openDashboard("/", { "GET /api/deploy/projects": projects });
  expect(await screen.findByRole("alert")).toHaveTextContent("projects");
  expect(screen.queryByText("Get started with Tome")).toBeNull();
  await userEvent.click(screen.getByText("Try again"));
  expect(await screen.findByText("Get started with Tome")).toBeVisible();
});

it("keeps the remaining project visible if refreshing after deletion fails", async () => {
  const projects = vi.fn().mockResolvedValueOnce(Response.json([site, { ...site, id: "2", slug: "keep" }]))
    .mockImplementationOnce(unavailable);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  openDashboard("/", {
    "GET /api/deploy/projects": projects,
    "DELETE /api/deploy/projects/my-docs": () => Response.json({}),
  });
  const remaining = await screen.findByText("keep");
  await userEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]);
  expect(await screen.findByRole("alert")).toHaveTextContent("projects");
  expect(remaining).toBeVisible();
  expect(screen.queryByText("my-docs")).toBeNull();
});

it("keeps deployment status unknown through loading and failure, then shows a real empty history", async () => {
  const first = pendingResponse();
  const history = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(Response.json([]));
  openDashboard(projectRoute, { "GET /api/deploy/projects/my-docs/deployments": history });
  expect(await screen.findByText("Loading deployments…")).toBeVisible();
  expect(await screen.findByLabelText("Custom domain")).toBeVisible();
  first.resolve(unavailable());
  expect(await screen.findByRole("alert")).toHaveTextContent("deployments");
  expect(screen.queryByText("Offline")).toBeNull();
  expect(screen.queryByText("No deployments yet.")).toBeNull();
  await userEvent.click(screen.getByText("Try again"));
  expect(await screen.findByText("Offline")).toBeVisible();
  expect(screen.getByText("No deployments yet.")).toBeVisible();
});

it.each([
  ["/api/github/status/my-docs", "GitHub status", "GitHub repository", { connected: false }],
  ["/api/domains", "custom domains", "Custom domain", []],
  ["/api/roles/my-docs", "members", "Member email", { roles: [] }],
  ["/api/deploy/projects", "project settings", "Require password to access site", [{ ...site, passwordRequired: true }]],
] as const)("blocks editing unknown %s until retry succeeds", async (path, label, control, data) => {
  const load = vi.fn().mockImplementationOnce(unavailable).mockResolvedValueOnce(Response.json(data));
  openDashboard(projectRoute, { ["GET " + path]: load });
  expect(await screen.findByRole("alert")).toHaveTextContent(label);
  expect(screen.queryByLabelText(control)).toBeNull();
  await userEvent.click(screen.getByText("Try again"));
  expect(await screen.findByLabelText(control)).toBeVisible();
  if (label === "project settings") expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
});

it("does not skip the first member warning when SSO fails to load", async () => {
  const config = vi.fn().mockImplementationOnce(unavailable)
    .mockResolvedValueOnce(Response.json({ ssoType: "oidc", allowedDomains: [] }));
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  openDashboard(projectRoute, { "GET /api/sso/config/my-docs": config }, { user: { ...mockUser, plan: "team" } });
  expect(await screen.findByRole("alert")).toHaveTextContent("SSO settings");
  expect(screen.queryByLabelText("OIDC issuer URL")).toBeNull();
  expect(screen.queryByLabelText("Member email")).toBeNull();
  await userEvent.click(screen.getByText("Try again"));
  await userEvent.type(await screen.findByLabelText("Member email"), "reader@example.test{Enter}");
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("SSO"));
});

it("retries unavailable analytics and treats the Community plan denial as expected", async () => {
  const summary = vi.fn().mockImplementationOnce(unavailable).mockResolvedValueOnce(new Response(null, { status: 403 }));
  openDashboard(projectRoute, { "GET /api/analytics/summary": summary });
  expect(await screen.findByRole("alert")).toHaveTextContent("analytics");
  await userEvent.click(screen.getByText("Try again"));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(summary).toHaveBeenCalledTimes(2);
});

it("does not offer owner settings or report an outage for a shared editor", async () => {
  openDashboard(projectRoute, {
    "GET /api/github/status/my-docs": () => new Response(null, { status: 404 }),
    "GET /api/roles/my-docs": () => new Response(null, { status: 403 }),
    "GET /api/analytics/summary": () => new Response(null, { status: 403 }),
  }, { projects: [{ slug: site.slug, name: site.name, shared: true }], deployments: [] });
  await waitFor(() => expect(document.title).toBe("My Handbook — Tome"));
  expect(screen.getByText("Editor")).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByLabelText("GitHub repository")).toBeNull();
  expect(screen.queryByLabelText("Custom domain")).toBeNull();
  expect(screen.queryByText("Require password to access site")).toBeNull();
  for (const heading of ["Deployments", "Custom Domains", "Password Protection"]) {
    expect(screen.queryByRole("heading", { name: heading })).toBeNull();
  }
  expect(screen.queryByText("Offline")).toBeNull();
});

it("calls a site offline only once it knows who owns the project", async () => {
  const settings = vi.fn().mockImplementationOnce(unavailable);
  openDashboard(projectRoute, { "GET /api/deploy/projects": settings }, { deployments: [] });
  expect(await screen.findByText(/Could not load project settings/)).toBeVisible();
  expect(screen.getByRole("heading", { name: "Deployments" })).toBeVisible();
  expect(screen.queryByText("Offline")).toBeNull();
  expect(screen.queryByText("No deployments yet.")).toBeNull();
  settings.mockImplementation(() => Response.json([site]));
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("No deployments yet.")).toBeVisible();
  expect(screen.getByText("Offline")).toBeVisible();
});

it("opens the password form without a request, validates on Enter and waits for a confirmed save", async () => {
  const saved = pendingResponse();
  const save = vi.fn().mockImplementationOnce(unavailable).mockReturnValueOnce(saved.promise);
  const requests = openDashboard(projectRoute, { "POST /api/deploy/protect": save });
  const toggle = await screen.findByRole("switch", { name: "Require password to access site" });
  const count = requests.mock.calls.length;
  await userEvent.click(toggle);
  const input = screen.getByLabelText("Site password");
  expect(input).toHaveAttribute("type", "password");
  expect(input).toHaveAttribute("autocomplete", "new-password");
  expect(input).toHaveAccessibleDescription("Use at least 4 characters");
  expect(toggle).toHaveAttribute("aria-checked", "false");
  await userEvent.type(input, "abc{Enter}");
  expect(screen.getByRole("alert")).toHaveTextContent("Use at least 4 characters");
  expect(requests).toHaveBeenCalledTimes(count);
  await userEvent.type(input, "d{Enter}");
  expect(await screen.findByRole("alert")).toHaveTextContent("503");
  expect(toggle).toHaveAttribute("aria-checked", "false");
  await userEvent.type(input, "{Enter}");
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(toggle).toBeDisabled();
  expect(toggle).toHaveAttribute("aria-checked", "false");
  saved.resolve(Response.json({ ok: true }));
  expect(await screen.findByText("Password saved.")).toBeVisible();
  expect(toggle).toHaveAttribute("aria-checked", "true");
  expect(input).toHaveValue("");
});

it.each(["switch", "Remove"])("confirms password removal via %s and keeps protection on after failure", async control => {
  const remove = vi.fn().mockImplementationOnce(unavailable).mockResolvedValueOnce(Response.json({}));
  vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  openDashboard(projectRoute, { "DELETE /api/deploy/protect": remove }, { projects: [{ ...site, passwordRequired: true }] });
  const toggle = await screen.findByRole("switch");
  const button = control === "switch" ? toggle : screen.getByRole("button", { name: control });
  await userEvent.click(button);
  expect(remove).not.toHaveBeenCalled();
  await userEvent.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent("503");
  expect(toggle).toHaveAttribute("aria-checked", "true");
  await userEvent.click(button);
  expect(await screen.findByText("Password protection removed.")).toBeVisible();
  expect(toggle).toHaveAttribute("aria-checked", "false");
});

it.each([
  ["/", "Delete", "/api/deploy/projects/my-docs"],
  [projectRoute, "Delete Project", "/api/deploy/projects/my-docs"],
  [projectRoute, "Disconnect", "/api/github/connect"],
  [projectRoute, "Remove", "/api/domains/guide.example.test"],
])("confirms %s %s, prevents duplicate requests and reports failures near the action", async (route, label, path) => {
  const pending = pendingResponse();
  const remove = vi.fn(() => pending.promise);
  vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  openDashboard(route, {
    ["DELETE " + path]: remove,
    "GET /api/github/status/my-docs": () => Response.json({ connected: true, repository: "acme/docs" }),
  }, { domains: [domain] });
  const button = await screen.findByRole("button", { name: label });
  await userEvent.click(button);
  expect(remove).not.toHaveBeenCalled();
  await userEvent.click(button);
  expect(button).toBeDisabled();
  await userEvent.click(button);
  expect(remove).toHaveBeenCalledTimes(1);
  pending.resolve(Response.json({ error: "Change refused" }, { status: 409 }));
  const section = button.closest(".dash-danger-card")?.parentElement ?? button.closest(".card, .project-card")!;
  expect(await within(section).findByRole("alert")).toHaveTextContent("Change refused");
  expect(button).toBeEnabled();
});

it("puts DNS errors on the affected domain and clears them on verification", async () => {
  const verify = vi.fn().mockImplementationOnce(unavailable).mockResolvedValueOnce(Response.json({ verified: true }));
  const domains = vi.fn().mockResolvedValueOnce(Response.json([domain, { ...domain, domain: "second.test" }]))
    .mockResolvedValueOnce(Response.json([{ ...domain, verified: true }]));
  openDashboard(projectRoute, { "GET /api/domains": domains, "GET /api/domains/guide.example.test/verify": verify });
  const card = within((await screen.findByText(domain.domain)).closest(".card")!);
  const check = card.getByText("Verify DNS");
  await userEvent.click(check);
  expect(await card.findByRole("alert")).toHaveTextContent("Could not check DNS. Try again in a few minutes.");
  await userEvent.click(check);
  expect(await card.findByText("Verified & Active")).toBeVisible();
  expect(card.queryByRole("alert")).toBeNull();
});

it.each(["add", "remove", "restore"])("keeps the form and scroll container mounted during %s and refreshes only what changed", async action => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const refresh = pendingResponse();
  const deployments = [{ ...mockDeployments[0], status: "previous" }];
  const isRestore = action === "restore";
  const data = isRestore ? deployments : [domain];
  const load = vi.fn().mockResolvedValueOnce(Response.json(data)).mockReturnValueOnce(refresh.promise);
  const requests = openDashboard(projectRoute, {
    [isRestore ? "GET /api/deploy/projects/my-docs/deployments" : "GET /api/domains"]: load,
    "POST /api/deploy/projects/my-docs/deployments/dep-1-full-uuid/restore": () => Response.json({}),
    "DELETE /api/domains/guide.example.test": () => Response.json({}),
  }, { deployments });
  const field = await screen.findByLabelText("GitHub repository");
  await userEvent.type(field, "draft");
  const table = screen.getByText("Deployment ID").closest(".deploy-table-wrap")!;
  table.scrollLeft = 45;
  if (action === "add") await userEvent.type(screen.getByLabelText("Custom domain"), "new.example.test");
  const before = requests.mock.calls.length;
  const button = screen.getByRole("button", { name: isRestore ? "Restore" : action === "add" ? "Add" : "Remove" });
  await userEvent.click(button);
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  expect(field).toBeVisible();
  expect(field).toHaveValue("draft");
  expect(isRestore ? table : screen.getByRole("region", { name: "Custom Domains" })).toHaveFocus();
  expect(table).toBeInTheDocument();
  if (action === "add") {
    expect(button).toBeDisabled();
    await userEvent.click(button);
  }
  await act(async () => refresh.resolve(Response.json(isRestore ? mockDeployments : [])));
  expect(requests).toHaveBeenCalledTimes(before + 2);
  expect(table).toBeInTheDocument();
  expect(table.scrollLeft).toBe(45);
  expect(field).toHaveValue("draft");
});

it("ignores late project responses after navigating to a different project", async () => {
  const late = pendingResponse();
  const projects = vi.fn().mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(Response.json([{ ...site, slug: "next", name: "Next" }]));
  openDashboard(projectRoute, { "GET /api/deploy/projects": projects });
  await screen.findByText("Loading project settings…");
  act(() => {
    window.history.pushState(null, "", "/dashboard/project/next");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  const toggle = await screen.findByRole("switch");
  await act(async () => late.resolve(Response.json([{ ...site, passwordRequired: true }])));
  expect(document.title).toBe("Next — Tome");
  expect(toggle).toHaveAttribute("aria-checked", "false");
});

it("announces a failed copy and a successful retry", async () => {
  const user = userEvent.setup();
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error()).mockResolvedValueOnce();
  openDashboard("/settings");
  const copy = await screen.findByRole("button", { name: "Copy API token" });
  await user.click(copy);
  expect(screen.getByRole("status")).toHaveTextContent("Copy failed. Select the token and copy it.");
  await user.click(copy);
  expect(screen.getByRole("status")).toHaveTextContent("Copied");
});

it("keeps navigation usable after a page render error and resets on a new route", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  openDashboard("/", {}, { projects: [{ ...site, fileCount: null }] });
  expect(await screen.findByRole("button", { name: "Reload" })).toBeVisible();
  expect(log).toHaveBeenCalled();
  await userEvent.click(screen.getByRole("link", { name: "Settings" }));
  expect(await screen.findByText("Account Settings")).toBeVisible();
  expect(screen.queryByText("Reload")).toBeNull();
  expect(document.title).toBe("Settings — Tome");
});

it.each([
  ["/", "Projects"], ["/billing", "Billing"], [projectRoute, "My Handbook"],
  [projectRoute + "/editor", "Editor — my-docs"], [projectRoute + "/chat", "Chat — my-docs"],
])("uses a descriptive page title for %s", async (route, title) => {
  openDashboard(route);
  await waitFor(() => expect(document.title).toBe(title + " — Tome"));
});

it.each([["Editor", "Editor"], ["AI chat", "Chat"]])("keeps the project display name when opening %s", async (button, title) => {
  openDashboard(projectRoute);
  await waitFor(() => expect(document.title).toBe("My Handbook — Tome"));
  await userEvent.click(screen.getByRole("button", { name: button }));
  expect(document.title).toBe(title + " — My Handbook — Tome");
});

it.each(["/billing", "/settings"])("stacks the fixed grid on %s at the phone breakpoint", async route => {
  openDashboard(route);
  await waitFor(() => expect(document.querySelectorAll(".dash-grid")).toHaveLength(1));
  const css = document.querySelector("style")!.textContent!;
  expect(css).toMatch(/@media \(max-width: 767px\)[\s\S]*\.dash-grid\s*\{ grid-template-columns: minmax\(0, 1fr\)/);
  expect(css).toMatch(/body\s*\{\s*color:\s*var\(--tx\)/);
});
