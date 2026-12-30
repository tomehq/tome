import { describe, it, expect } from "vitest";
import { pageHref, parseInternalHref, pathnameToPageId, pageIdToPath } from "./routing.js";
import type { MinimalRoute } from "./routing.js";

// ── Shared fixtures ──────────────────────────────────────

const routes: MinimalRoute[] = [
  { id: "index", urlPath: "/" },
  { id: "quickstart", urlPath: "/quickstart" },
  { id: "installation", urlPath: "/installation" },
  { id: "reference/config", urlPath: "/reference/config" },
  { id: "guides/migration", urlPath: "/guides/migration" },
  { id: "v1/index", urlPath: "/v1/" },
  { id: "v1/quickstart", urlPath: "/v1/quickstart" },
];

it("resolves relative links from a home page without a language", () => {
  expect(pageHref("./quickstart", "/docs/", routes, routes[0])).toBe("/docs/quickstart");
});

describe("page names in URLs", () => {
  const names = ["インストール", "getting started", "bad%2"];
  const pages = names.map(id => ({ id, urlPath: "/" + id }));

  it("resolves links with Unicode, spaces and literal percent signs", () => {
    for (const id of names) {
      expect.soft(parseInternalHref(`/docs/${id}#a`, "/docs/", pages)).toEqual({
        id, search: "", hash: "#a",
      });
    }
  });

  it("matches encoded paths on reload and keeps malformed escapes intact", () => {
    expect.soft(pathnameToPageId("/docs/" + encodeURIComponent("インストール"), "/docs/", pages)).toBe("インストール");
    expect.soft(pathnameToPageId("/docs/getting%20started", "/docs/", pages)).toBe("getting started");
    expect(pathnameToPageId("/docs/bad%2", "/docs/", pages)).toBe("bad%2");
  });
});

describe("parseInternalHref", () => {
  it.each([
    ["/docs/", "index"],
    ["/docs", "index"],
    ["/docs/quickstart/", "quickstart"],
    ["/docs/quickstart/index.html", "quickstart"],
    ["https://example.org/docs/quickstart.html", "quickstart"],
    ["./quickstart.md", "quickstart"],
    ["quickstart.mdx", "quickstart"],
    ["/docs-old/x", "docs-old/x"],
  ])("separates the path from the search and hash in %s", (href, id) => {
    expect(parseInternalHref(href + "?q=a%20b#caf%C3%A9", "/docs/")).toEqual({
      id, search: "?q=a%20b", hash: "#caf%C3%A9",
    });
  });

  it("uses the route ID for a version index returned by search", () => {
    expect(parseInternalHref("/docs/v1/index.html#intro", "/docs", routes)).toEqual({
      id: "v1/index", search: "", hash: "#intro",
    });
  });

  it("keeps a malformed fragment intact", () => {
    expect(parseInternalHref("/guide#bad%2", "/")).toEqual({ id: "guide", search: "", hash: "#bad%2" });
  });
});

describe("pathnameToPageId", () => {
  it("only strips the base at a path boundary", () => {
    const lookalike = { id: "docs-old/x", urlPath: "/docs-old/x" };
    expect(pathnameToPageId("/docs-old/x", "/docs", [lookalike])).toBe(lookalike.id);
  });

  const basePath = "/docs";

  it("resolves root path to index", () => {
    expect(pathnameToPageId("/docs/", basePath, routes)).toBe("index");
  });

  it("resolves root without trailing slash", () => {
    expect(pathnameToPageId("/docs", basePath, routes)).toBe("index");
  });

  it("resolves top-level page", () => {
    expect(pathnameToPageId("/docs/quickstart", basePath, routes)).toBe("quickstart");
  });

  it("resolves nested page", () => {
    expect(pathnameToPageId("/docs/reference/config", basePath, routes)).toBe("reference/config");
  });

  it("resolves deeply nested page", () => {
    expect(pathnameToPageId("/docs/guides/migration", basePath, routes)).toBe("guides/migration");
  });

  it("returns null for unknown page", () => {
    expect(pathnameToPageId("/docs/nonexistent", basePath, routes)).toBeNull();
  });

  it("strips /index.html suffix", () => {
    expect(pathnameToPageId("/docs/quickstart/index.html", basePath, routes)).toBe("quickstart");
  });

  it("strips .html suffix", () => {
    expect(pathnameToPageId("/docs/quickstart.html", basePath, routes)).toBe("quickstart");
  });

  it("strips trailing slash", () => {
    expect(pathnameToPageId("/docs/quickstart/", basePath, routes)).toBe("quickstart");
  });

  it("resolves versioned page", () => {
    expect(pathnameToPageId("/docs/v1/quickstart", basePath, routes)).toBe("v1/quickstart");
  });

  it("resolves versioned index", () => {
    // /docs/v1/ → strip basePath → /v1/ → strip leading / → v1/ → strip trailing / → v1
    // Route v1/index has urlPath "/v1/" — matches via URL-based resolution
    expect(pathnameToPageId("/docs/v1", basePath, routes)).toBe("v1/index");
  });

  describe("with empty basePath", () => {
    it("resolves root to index", () => {
      expect(pathnameToPageId("/", "", routes)).toBe("index");
    });

    it("resolves page at root", () => {
      expect(pathnameToPageId("/quickstart", "", routes)).toBe("quickstart");
    });

    it("resolves nested page at root", () => {
      expect(pathnameToPageId("/reference/config", "", routes)).toBe("reference/config");
    });
  });

  describe("with / basePath", () => {
    it("resolves top-level page", () => {
      expect(pathnameToPageId("/quickstart", "", routes)).toBe("quickstart");
    });
  });
});

// ── pageIdToPath ─────────────────────────────────────────

describe("pageIdToPath", () => {
  const basePath = "/docs";

  it("builds path for index", () => {
    expect(pageIdToPath("index", basePath, routes)).toBe("/docs/");
  });

  it("builds path for top-level page", () => {
    expect(pageIdToPath("quickstart", basePath, routes)).toBe("/docs/quickstart");
  });

  it("builds path for nested page", () => {
    expect(pageIdToPath("reference/config", basePath, routes)).toBe("/docs/reference/config");
  });

  it("builds path for versioned page", () => {
    expect(pageIdToPath("v1/quickstart", basePath, routes)).toBe("/docs/v1/quickstart");
  });

  it("falls back to basePath + id for unknown route", () => {
    expect(pageIdToPath("unknown-page", basePath, routes)).toBe("/docs/unknown-page");
  });

  describe("with empty basePath", () => {
    it("builds path for index", () => {
      expect(pageIdToPath("index", "", routes)).toBe("/");
    });

    it("builds path for page", () => {
      expect(pageIdToPath("quickstart", "", routes)).toBe("/quickstart");
    });
  });
});
