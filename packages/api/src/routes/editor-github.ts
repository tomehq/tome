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
  content: string;
  commitMessage: string;
}

/**
 * Create or update a file in a GitHub repository.
 * Uses the GitHub Contents API to create a commit.
 */
export async function syncToGitHub(options: GitHubSyncOptions): Promise<{ sha: string } | null> {
  const { grant: { owner, repo, token }, branch, filePath, content, commitMessage } = options;
  const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
  const contentsPath = `/repos/${owner}/${repo}/contents/${encodedPath}`;

  try {
    const getRes = await githubRequest(token, `${contentsPath}?ref=${encodeURIComponent(branch)}`);
    let existingSha: string | undefined;
    if (getRes.ok) {
      const { sha } = await getRes.json() as { sha?: string };
      if (typeof sha !== "string" || !sha) throw new Error("GitHub returned no file SHA");
      existingSha = sha;
    } else if (getRes.status !== 404) {
      throw new Error(`GitHub answered ${getRes.status} to the file lookup`);
    }

    const putRes = await githubRequest(token, contentsPath, {
      method: "PUT",
      body: {
        message: commitMessage,
        content: btoa(unescape(encodeURIComponent(content))), // UTF-8 safe base64
        branch,
        sha: existingSha,
      },
    });

    if (!putRes.ok) {
      const err = await putRes.text();
      console.error(`GitHub sync failed (${putRes.status}): ${err}`);
      return null;
    }

    const result = await putRes.json() as { content: { sha: string } };
    return { sha: result.content.sha };
  } catch (err) {
    console.error("GitHub sync error:", err);
    return null;
  }
}
