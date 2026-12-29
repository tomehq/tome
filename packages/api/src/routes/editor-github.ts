/**
 * GitHub sync for the WYSIWYG editor.
 * When a page is published and the project has a connected GitHub repo,
 * this module commits the markdown file back to the repo.
 */

import { githubRequest, type RepoGrant } from "../github-app.js";

interface GitHubSyncOptions {
  grant: RepoGrant;
  branch: string;
  filePath: string;
  lastPublishedSha: string | null;
  content: string;
  commitMessage: string;
}

type GitHubSyncResult =
  | { status: "success"; blobSha: string; commitSha?: string }
  | { status: "conflict"; message: string }
  | { status: "error" };

const EXISTING_FILE = "A file already exists at this path in GitHub. This editor did not create it. Use another path or make the change in GitHub.";
const CHANGED_FILE = "The file changed in GitHub since you last published. Make the change in GitHub or use another path.";
const NON_FILE = "This path in GitHub is not a regular file. Use another path.";

type GitHubEntry =
  | { kind: "missing"; sha?: undefined }
  | { kind: "file"; sha: string }
  | { kind: "other" };

async function lookupEntry(token: string, path: string): Promise<GitHubEntry> {
  const response = await githubRequest(token, path);
  if (response.status === 404) return { kind: "missing" };
  if (!response.ok) throw new Error(`GitHub answered ${response.status} to the file lookup`);

  const entry = await response.json() as { type?: string; sha?: string } | unknown[];
  if (Array.isArray(entry)) return { kind: "other" };
  if (!entry.type) throw new Error("GitHub returned no entry type");
  // The Contents API can also report a submodule as type "file".
  if (entry.type !== "file" || "submodule_git_url" in entry) return { kind: "other" };
  if (typeof entry.sha !== "string" || !entry.sha) throw new Error("GitHub returned no file SHA");
  return { kind: "file", sha: entry.sha };
}

/** Only replace the exact blob this page last published. */
export async function syncToGitHub(options: GitHubSyncOptions): Promise<GitHubSyncResult> {
  const { grant: { owner, repo, token }, branch, filePath, content, commitMessage } = options;
  const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
  const contentsPath = `/repos/${owner}/${repo}/contents/${encodedPath}`;
  const lookupPath = `${contentsPath}?ref=${encodeURIComponent(branch)}`;
  const conflictMessage = options.lastPublishedSha ? CHANGED_FILE : EXISTING_FILE;

  try {
    const before = await lookupEntry(token, lookupPath);
    if (before.kind === "other") return { status: "conflict", message: NON_FILE };
    if (before.kind === "file" && before.sha !== options.lastPublishedSha) {
      return { status: "conflict", message: conflictMessage };
    }

    const putRes = await githubRequest(token, contentsPath, {
      method: "PUT",
      body: {
        message: commitMessage,
        content: btoa(unescape(encodeURIComponent(content))), // UTF-8 safe base64
        branch,
        sha: before.sha,
      },
    });

    if (!putRes.ok) {
      // Branch rules and unrelated commits can also cause a 409 or 422.
      if (putRes.status === 409 || putRes.status === 422) {
        const after = await lookupEntry(token, lookupPath);
        if (after.kind === "other") return { status: "conflict", message: NON_FILE };
        if (before.sha !== after.sha) {
          return { status: "conflict", message: conflictMessage };
        }
      }
      const err = await putRes.text();
      console.error(`GitHub sync failed (${putRes.status}): ${err}`);
      return { status: "error" };
    }

    const result = await putRes.json() as { content?: { sha?: string }; commit?: { sha?: string } };
    const blobSha = result.content?.sha;
    if (typeof blobSha !== "string" || !blobSha) throw new Error("GitHub returned no published file SHA");
    const commitSha = result.commit?.sha;
    return { status: "success", blobSha, commitSha: typeof commitSha === "string" && commitSha ? commitSha : undefined };
  } catch (err) {
    console.error("GitHub sync error:", err);
    return { status: "error" };
  }
}
