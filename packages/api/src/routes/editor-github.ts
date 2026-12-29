import { checkRateLimit, githubRequest, type RepoGrant } from "../github-app.js";

export class EditorError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 | 413 | 500 = 500) {
    super(message);
  }
}

export function checkPageSize(bytes: number) {
  if (bytes > 1024 * 1024) throw new EditorError("Pages can be at most 1 MiB of UTF-8 text.", 413);
}

export function validPath(path: string) {
  return typeof path === "string" && !/[\\\x00-\x1f\x7f]/.test(path) &&
    path.split("/").every(part => part && part !== "." && part !== ".." && !/%(?:25|2e|2f|5c)/i.test(part));
}

export function pagePath(path: string) {
  return validPath(path) && /[^/]\.mdx?$/i.test(path) && path.split("/").slice(0, -1).includes("pages");
}

interface Entry { path: string; type: string; mode: string; sha: string; size?: number }
interface Tree { tree: Entry[]; truncated: boolean }
interface File { sha: string; source: string }

async function failure(response: Response, permission = "Contents") {
  const detail = await response.text();
  if (/protected branch|pull request|repository rule|GH006|GH013/i.test(detail) && permission === "Contents") {
    throw new EditorError("GitHub branch protection blocked this commit. Open a pull request instead.", 403);
  }
  if (response.status === 403 || response.status === 404) {
    throw new EditorError(`GitHub denied access. Check the branch and the Tome Deploy app’s ${permission} permission on this repository.`, 403);
  }
  throw new EditorError(`GitHub rejected the request (${response.status}). Check the branch rules and try again.`);
}

/** All reads in one operation refer to an immutable commit on the connected branch. */
export class EditorRepository {
  private readonly base: string;

  constructor(private grant: RepoGrant, readonly branch: string, private signal?: AbortSignal) {
    this.base = `/repos/${grant.owner}/${grant.repo}`;
    if (!validPath(branch)) throw new EditorError("Invalid GitHub branch.", 400);
  }

  private async request<T>(path: string, body?: unknown): Promise<T> {
    const response = await githubRequest(this.grant.token, this.base + path,
      body ? { method: "POST", body } : { signal: this.signal });
    if (this.signal) await checkRateLimit(response);
    if (!response.ok) await failure(response, path === "/pulls" ? "Pull requests" : "Contents");
    return response.json() as Promise<T>;
  }

  private async head() {
    const name = this.branch.split("/").map(encodeURIComponent).join("/");
    const ref = await this.request<{ object: { sha: string } }>(`/git/ref/heads/${name}`);
    if (!ref.object?.sha) throw new EditorError("GitHub returned no branch head.");
    return ref.object.sha;
  }

  private async tree(sha: string, recursive = false) {
    const result = await this.request<Tree>(`/git/trees/${encodeURIComponent(sha)}${recursive ? "?recursive=1" : ""}`);
    if (!Array.isArray(result.tree) || (result.truncated && !recursive)) {
      throw new EditorError("GitHub returned an incomplete directory.");
    }
    return result;
  }

  private async entries(sha: string, prefix = ""): Promise<Entry[]> {
    const result = await this.tree(sha, true);
    if (!result.truncated) return result.tree.map(entry => ({ ...entry, path: prefix + entry.path }));
    // Discard the partial response. Descend by tree SHA, never by a moving branch name.
    const entries: Entry[] = [];
    for (const entry of (await this.tree(sha)).tree) {
      const path = prefix + entry.path;
      entries.push({ ...entry, path });
      if (entry.type === "tree") {
        for (const child of await this.entries(entry.sha, path + "/")) entries.push(child);
      }
    }
    return entries;
  }

  async list() {
    const head = await this.head();
    const entries = await this.entries(head);
    const roots = new Set(entries.filter(e => e.type === "tree" && /(^|\/)pages$/.test(e.path) && validPath(e.path))
      .map(e => e.path));
    const configs = entries.filter(e => regular(e) && /(^|\/)tome\.config\.[cm]?[jt]s$/.test(e.path))
      .map(e => e.path.slice(0, e.path.lastIndexOf("/") + 1) + "pages").filter(validPath);
    const folders = configs.length ? [...new Set(configs)] : roots.size ? [...roots] : ["pages"];
    const files = entries.filter(e => regular(e) && pagePath(e.path) && folders.some(root => e.path.startsWith(root + "/")));
    return { head, folders, files: files.map(e => e.path) };
  }

  async read(head: string, path: string): Promise<File | null> {
    if (!pagePath(path)) throw new EditorError("Invalid page path.", 400);
    // Contents can follow symlinks. Walk actual trees and only read regular blobs.
    const parts = path.split("/");
    let sha = head;
    for (const [index, name] of parts.entries()) {
      const entry = (await this.tree(sha)).tree.find(e => e.path === name);
      if (!entry) return null;
      if (index === parts.length - 1 ? !regular(entry) : entry.type !== "tree") {
        throw new EditorError("This path in GitHub is not a regular file. Use another path.", 409);
      }
      if (!entry.sha) throw new EditorError("GitHub returned no object SHA.");
      if (entry.size != null && index === parts.length - 1) checkPageSize(entry.size);
      sha = entry.sha;
    }
    const blob = await this.request<{ encoding: string; content: string }>(`/git/blobs/${encodeURIComponent(sha)}`);
    if (blob.encoding !== "base64" || typeof blob.content !== "string") throw new EditorError("Cannot read this file.");
    try {
      const bytes = Uint8Array.from(atob(blob.content), ch => ch.charCodeAt(0));
      checkPageSize(bytes.byteLength);
      const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
      if (!source.includes("\0")) return { source, sha };
    } catch (error) {
      if (error instanceof EditorError) throw error;
      // Never replace invalid bytes with a replacement character.
    }
    throw new EditorError("The editor needs a UTF-8 text file.", 400);
  }

  async publish(path: string, source: string, baseSha: string | null, options: {
    pull?: boolean; reviewed?: string | null; head?: string; needsReview?: boolean;
  } = {}) {
    const { pull, reviewed, needsReview } = options;
    const head = options.head ?? await this.head();
    const current = await this.read(head, path);
    const sha = current?.sha ?? null;
    if ((sha !== baseSha || (needsReview && current?.source !== source)) && !(pull && reviewed === sha)) {
      return { conflict: current } as const;
    }
    if (current?.source === source) return { unchanged: true, sha } as const;

    const branch = pull ? `tome/edit-${crypto.randomUUID()}` : this.branch;
    if (pull) await this.request("/git/refs", { ref: `refs/heads/${branch}`, sha: head });
    const title = `docs: update ${path}`;
    const encoded = path.split("/").map(encodeURIComponent).join("/");
    const response = await githubRequest(this.grant.token, `${this.base}/contents/${encoded}`, {
      method: "PUT",
      body: { branch, message: title, content: btoa(unescape(encodeURIComponent(source))), sha: current?.sha },
    });
    if (!response.ok) {
      if (!pull && [409, 422].includes(response.status)) {
        const latest = await this.read(await this.head(), path);
        if (latest?.sha !== current?.sha) return { conflict: latest } as const;
      }
      await failure(response);
    }
    const result = await response.json() as { content?: { sha?: string }; commit?: { sha?: string } };
    if (!result.content?.sha) throw new EditorError("GitHub returned no published file SHA.");
    if (pull) {
      const pr = await this.request<{ html_url: string }>("/pulls", { base: this.branch, head: branch, title });
      if (!pr.html_url?.startsWith("https://github.com/")) throw new EditorError("Missing GitHub pull request URL.");
      return { pullRequest: pr.html_url } as const;
    }
    return { sha: result.content.sha, commitSha: result.commit?.sha } as const;
  }
}

function regular(entry: Entry) {
  return entry.type === "blob" && (entry.mode === "100644" || entry.mode === "100755");
}
