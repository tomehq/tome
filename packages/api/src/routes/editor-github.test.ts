/**
 * Tests for GitHub sync module (syncToGitHub).
 *
 * Mocks fetch to validate:
 * - Correct Contents API calls for creating and updating files
 * - Base64 encoding of content
 * - SHA inclusion when updating existing files
 * - Conflicts and API errors
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { syncToGitHub } from "./editor-github.js";

const baseOptions = {
  grant: { owner: "tomehq", repo: "docs", installationId: 42, token: "ghs_mock_token_123" },
  branch: "main",
  lastPublishedSha: null,
  filePath: "docs/getting-started.md",
  content: "# Getting Started\n\nHello world.",
  commitMessage: "Update getting-started.md via Tome editor",
};

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("syncToGitHub", () => {
  it("encodes the file path and branch in the URL", async () => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ content: { sha: "sha" } }) });
    vi.stubGlobal("fetch", mockFetch);

    await syncToGitHub({ ...baseOptions, branch: "docs&more", filePath: "pages/what?#1.md" });

    const contentsUrl = "https://api.github.com/repos/tomehq/docs/contents/pages/what%3F%231.md";
    expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([`${contentsUrl}?ref=docs%26more`, contentsUrl]);
  });

  it.each([null, "deleted-blob"])("creates a missing file without sending the previous SHA (%s)", async (lastPublishedSha) => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 404 }) // GET — not found
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ content: { sha: "new_sha_456" } }),
      });
    vi.stubGlobal("fetch", mockFetch);

    const result = await syncToGitHub({ ...baseOptions, lastPublishedSha });

    expect(result).toEqual({ status: "success", blobSha: "new_sha_456" });

    // Verify PUT call
    const putCall = mockFetch.mock.calls[1];
    expect(putCall[0]).toContain("/contents/docs/getting-started.md");
    expect(putCall[1].method).toBe("PUT");

    const body = JSON.parse(putCall[1].body);
    expect(body.message).toBe(baseOptions.commitMessage);
    expect(body.branch).toBe("main");
    // Should NOT have sha for new file
    expect(body.sha).toBeUndefined();
  });

  it("includes SHA in PUT body when the file matches the last publish", async () => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ type: "file", sha: "existing_sha_789" }),
      }) // GET — found
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ content: { sha: "updated_sha_012" } }),
      }); // PUT — updated
    vi.stubGlobal("fetch", mockFetch);

    const result = await syncToGitHub({ ...baseOptions, lastPublishedSha: "existing_sha_789" });

    expect(result).toEqual({ status: "success", blobSha: "updated_sha_012" });

    const putCall = mockFetch.mock.calls[1];
    const body = JSON.parse(putCall[1].body);
    expect(body.sha).toBe("existing_sha_789");
  });

  it("base64 encodes the content in the PUT body", async () => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ content: { sha: "sha_b64" } }),
      });
    vi.stubGlobal("fetch", mockFetch);

    await syncToGitHub(baseOptions);

    const putCall = mockFetch.mock.calls[1];
    const body = JSON.parse(putCall[1].body);

    // Decode the base64 content and verify it matches original
    const decoded = decodeURIComponent(escape(atob(body.content)));
    expect(decoded).toBe(baseOptions.content);
  });

  it.each([
    ["forbidden", () => new Response(null, { status: 403 })],
    ["server error", () => new Response(null, { status: 500 })],
    ["missing entry", () => Response.json({})],
    ["missing SHA", () => Response.json({ type: "file" })],
    ["network error", () => { throw new TypeError("fetch failed"); }],
  ])("does not write after a failed GET (%s)", async (_reason, response) => {
    const mockFetch = vi.fn().mockImplementationOnce(response);
    vi.stubGlobal("fetch", mockFetch);

    expect(await syncToGitHub(baseOptions)).toEqual({ status: "error" });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    { entry: [], reason: "directory" },
    { entry: { type: "symlink", sha: "same" }, reason: "symlink" },
    { entry: { type: "submodule", sha: "same" }, reason: "submodule" },
    { entry: { type: "file", sha: "same", submodule_git_url: "git://example.test" }, reason: "legacy submodule" },
  ])("refuses to overwrite a $reason even if the SHA matches", async ({ entry }) => {
    const mockFetch = vi.fn().mockResolvedValueOnce(Response.json(entry));
    vi.stubGlobal("fetch", mockFetch);

    const result = await syncToGitHub({ ...baseOptions, lastPublishedSha: "same" });

    expect(result.status).toBe("conflict");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each([409, 422])("reports an update race after a %i without retrying the PUT", async (status) => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ type: "file", sha: "old" }))
      .mockResolvedValueOnce(new Response(null, { status }))
      .mockResolvedValueOnce(Response.json({ type: "file", sha: "new" }));
    vi.stubGlobal("fetch", mockFetch);

    const result = await syncToGitHub({ ...baseOptions, lastPublishedSha: "old" });

    expect(result).toMatchObject({ status: "conflict", message: expect.stringContaining("changed in GitHub") });
    expect(mockFetch.mock.calls.map(([, init]) => init.method)).toEqual(["GET", "PUT", "GET"]);
    expect(mockFetch.mock.calls[2][0]).toBe(mockFetch.mock.calls[0][0]);
  });

  it.each([409, 422])("reports a competing create when the path appears after a %i", async (status) => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ message: 'Invalid request.\n\n"sha" wasn\'t supplied.' }, { status }))
      .mockResolvedValueOnce(Response.json({ type: "file", sha: "someone-else" }));
    vi.stubGlobal("fetch", mockFetch);

    const result = await syncToGitHub(baseOptions);

    expect(result).toMatchObject({ status: "conflict", message: expect.stringContaining("already exists") });
    expect(mockFetch.mock.calls.map(([, init]) => init.method)).toEqual(["GET", "PUT", "GET"]);
    expect(mockFetch.mock.calls[2][0]).toBe(mockFetch.mock.calls[0][0]);
  });

  it.each([409, 422])("returns an error for a rejected create when the path is still missing (%i)", async (status) => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 404 }) // GET
      .mockResolvedValueOnce({
        ok: false,
        status,
        text: async () => "Unprocessable Entity",
      }) // PUT fails
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", mockFetch);

    const result = await syncToGitHub(baseOptions);
    expect(result).toEqual({ status: "error" });
    expect(mockFetch.mock.calls.map(([, init]) => init.method)).toEqual(["GET", "PUT", "GET"]);
  });

  it.each([409, 422])("returns an error for a rejected update when the file is unchanged (%i)", async (status) => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ type: "file", sha: "old" }))
      .mockResolvedValueOnce(Response.json({ message: "Commits must have verified signatures" }, { status }))
      .mockResolvedValueOnce(Response.json({ type: "file", sha: "old" }));
    vi.stubGlobal("fetch", mockFetch);

    expect(await syncToGitHub({ ...baseOptions, lastPublishedSha: "old" })).toEqual({ status: "error" });
    expect(mockFetch.mock.calls.map(([, init]) => init.method)).toEqual(["GET", "PUT", "GET"]);
  });

  it.each([409, 422])("returns an error if the lookup after a %i fails", async (status) => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", mockFetch);

    expect(await syncToGitHub(baseOptions)).toEqual({ status: "error" });
    expect(mockFetch.mock.calls.map(([, init]) => init.method)).toEqual(["GET", "PUT", "GET"]);
  });

  it("recognizes a submodule that replaced the file during the write", async () => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ type: "file", sha: "old" }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ type: "file", sha: "old", submodule_git_url: "git://example.test" }));
    vi.stubGlobal("fetch", mockFetch);

    const result = await syncToGitHub({ ...baseOptions, lastPublishedSha: "old" });
    expect(result).toMatchObject({ status: "conflict", message: expect.stringContaining("not a regular file") });
  });

  it("sends correct headers including User-Agent and API version", async () => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ content: { sha: "sha_hdr" } }),
      });
    vi.stubGlobal("fetch", mockFetch);

    await syncToGitHub(baseOptions);

    // Check GET call headers
    const getHeaders = mockFetch.mock.calls[0][1].headers;
    expect(getHeaders.Authorization).toBe("Bearer ghs_mock_token_123");
    expect(getHeaders["User-Agent"]).toBe("Tome-Deploy-Bot");
    expect(getHeaders["X-GitHub-Api-Version"]).toBe("2022-11-28");

    // Check PUT call headers
    const putHeaders = mockFetch.mock.calls[1][1].headers;
    expect(putHeaders.Authorization).toBe("Bearer ghs_mock_token_123");
    expect(putHeaders["Content-Type"]).toBe("application/json");
  });
});
