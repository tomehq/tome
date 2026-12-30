import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App.js";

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
    // Stats show as separate label + value
    expect(screen.getByText("12")).toBeInTheDocument();
  });

  it("shows empty state when no projects", async () => {
    localStorage.setItem("tome_token", "tome_test123");
    vi.stubGlobal("fetch", mockFetch({ projects: [] }));
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("No projects yet")).toBeInTheDocument();
    });
  });

  it("renders Your Projects heading with description", async () => {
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

  it("renders stat cards", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Current Status")).toBeInTheDocument();
    });
    expect(screen.getByText("Total Assets")).toBeInTheDocument();
    expect(screen.getByText("Total Size")).toBeInTheDocument();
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
    expect(screen.getByText("Pagefind search")).toBeInTheDocument();
  });
});

// ── Settings ───────────────────────────────────────────────

describe("Settings", () => {
  beforeEach(() => {
    localStorage.setItem("tome_token", "tome_test123");
    window.history.replaceState(null, "", "/dashboard/settings");
  });

  it("shows user email and account info", async () => {
    vi.stubGlobal("fetch", mockFetch());
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Account Settings")).toBeInTheDocument();
    });
    expect(screen.getByText("Email Address")).toBeInTheDocument();
    expect(screen.getByText("Member Since")).toBeInTheDocument();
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
    await waitFor(() => {
      expect(screen.getByText("Sign Out")).toBeInTheDocument();
    });
    const user = userEvent.setup();
    await user.click(screen.getByText("Sign Out"));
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
