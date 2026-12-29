import { describe, it, expect, vi, afterEach } from "vitest";
import { EditorRepository } from "./editor-github.js";

const grant = { owner: "tomehq", repo: "docs", installationId: 42, token: "ghs_mock_token_123" };
const repo = new EditorRepository(grant, "main");
const path = "pages/getting-started.md";
const source = "# Getting Started\n\nHello 🌎.";
const root = "https://api.github.com/repos/tomehq/docs";
const write = (sha: string | null = null) => repo.publish(path, source, sha);
const ref = () => Response.json({ object: { sha: "head" } });
const folder = () => Response.json({ tree: [{ path: "pages", type: "tree", sha: "dir" }] });
const created = () => Response.json({ content: { sha: "new_sha_456" } });
const missing = () => [ref(), folder(), Response.json({ tree: [] })];
const entry = (sha: string, mode = "100644", type = "blob") => Response.json({
  tree: [{ path: "getting-started.md", type, mode, sha }],
});
const file = (sha: string) => [ref(), folder(), entry(sha), Response.json({ encoding: "base64", content: btoa("Old") })];
function github(...responses: Response[]) {
  const fetch = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error("Unexpected GitHub call");
    return next;
  });
  vi.stubGlobal("fetch", fetch);
  return fetch.mock.calls as unknown as [string, { method: string; body: string; headers: Record<string, string> }][];
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("editor GitHub sync", () => {
  it("encodes branch and file names and sends the correct credentials and API version", async () => {
    const calls = github(...missing(), created());
    await new EditorRepository(grant, "docs&more").publish("pages/what?#1.md", source, null);
    expect(calls.map(([url]) => url)).toEqual([
      root + "/git/ref/heads/docs%26more", root + "/git/trees/head", root + "/git/trees/dir",
      root + "/contents/pages/what%3F%231.md",
    ]);
    for (const [, init] of calls) expect(init.headers).toMatchObject({
      Authorization: "Bearer ghs_mock_token_123", "User-Agent": "Tome-Deploy-Bot", "X-GitHub-Api-Version": "2022-11-28",
    });
    expect(calls[3][1].headers["Content-Type"]).toBe("application/json");
  });

  it("creates a missing file with exact base64 content and no SHA", async () => {
    const calls = github(...missing(), created());
    expect(await write()).toEqual({ sha: "new_sha_456" });
    expect(calls[3][0]).toBe(root + "/contents/" + path);
    expect(calls[3][1].method).toBe("PUT");
    const body = JSON.parse(calls[3][1].body);
    expect(body).toEqual({ message: "docs: update " + path, branch: "main", content: Buffer.from(source).toString("base64") });
    expect(body.sha).toBeUndefined();
  });

  it("treats a deletion as a conflict instead of silently recreating the page", async () => {
    const calls = github(...missing());
    expect(await write("deleted-blob")).toEqual({ conflict: null });
    expect(calls.every(([, init]) => init.method === "GET")).toBe(true);
  });

  it("asks for review before replacing reconstructed legacy frontmatter even on a matching SHA", async () => {
    const calls = github(...file("old"));
    expect(await repo.publish(path, source, "old", { needsReview: true })).toEqual({ conflict: { sha: "old", source: "Old" } });
    expect(calls.every(([, init]) => init.method === "GET")).toBe(true);
  });

  it("includes the original SHA when updating", async () => {
    const calls = github(...file("old"), created());
    expect(await write("old")).toEqual({ sha: "new_sha_456" });
    expect(JSON.parse(calls[4][1].body).sha).toBe("old");
  });

  it.each([
    ["forbidden", new Response(null, { status: 403 })],
    ["server error", new Response(null, { status: 500 })],
    ["missing entry", Response.json({})],
    ["missing SHA", Response.json({ object: {} })],
  ] as const)("does not write after a failed GET (%s)", async (_, response) => {
    const calls = github(response);
    await expect(write()).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it("does not write on a network error", async () => {
    const fetch = vi.fn().mockRejectedValue(new Error("network"));
    vi.stubGlobal("fetch", fetch);
    await expect(write()).rejects.toThrow("network");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([["tree", "040000"], ["blob", "120000"], ["commit", "160000"], ["blob", "160000"]])
    ("refuses non-files even when the SHA matches (%s %s)", async (type, mode) => {
      const calls = github(ref(), folder(), entry("same", mode, type));
      await expect(write("same")).rejects.toMatchObject({ status: 409, message: expect.stringContaining("not a regular file") });
      expect(calls).toHaveLength(3);
    });

  for (const status of [409, 422]) {
    it.each([null, "old"])("checks for competing writes after " + status + " with SHA %s", async sha => {
      const before = sha ? file(sha) : missing();
      const calls = github(...before, new Response(null, { status }), ...file("new"));
      expect(await write(sha)).toEqual({ conflict: { sha: "new", source: "Old" } });
      expect(calls.map(([, init]) => init.method)).toEqual([...before.map(() => "GET"), "PUT", "GET", "GET", "GET", "GET"]);
      expect(calls[before.length + 1][0]).toBe(calls[0][0]);
    });
    it.each([null, "old"])("reports a rejected write when unchanged after " + status + " with SHA %s", async sha => {
      const read = () => sha ? file(sha) : missing();
      const calls = github(...read(), new Response(null, { status }), ...read());
      await expect(write(sha)).rejects.toThrow("GitHub rejected");
      const gets = read().map(() => "GET");
      expect(calls.map(([, init]) => init.method)).toEqual([...gets, "PUT", ...gets]);
    });
    it("reports lookup failure after " + status, async () => {
      const calls = github(...missing(), new Response(null, { status }), new Response(null, { status: 503 }));
      await expect(write()).rejects.toThrow("503");
      expect(calls.map(([, init]) => init.method)).toEqual(["GET", "GET", "GET", "PUT", "GET"]);
    });
  }

  it("detects a submodule replacing a file during a write", async () => {
    github(...file("old"), new Response(null, { status: 409 }), ref(), folder(), entry("old", "160000", "commit"));
    await expect(write("old")).rejects.toMatchObject({ status: 409, message: expect.stringContaining("not a regular file") });
  });
});
