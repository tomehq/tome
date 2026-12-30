import { checkRateLimit, githubRequest, type RepoGrant } from "../github-app.js";
import { pagePath, validPath } from "../routes/editor-github.js";
import { type Job, Stop, Temporary } from "./job.js";
import type { Change } from "./pages.js";

interface Pull {
  number: number;
  state: string;
  title: string;
  body: string | null;
  merged: boolean;
  changed_files: number;
  head: { ref: string; sha: string };
  base: { ref: string };
}
interface File { filename: string; previous_filename?: string; patch?: string }

function ignore(path: string) {
  return !validPath(path) || pagePath(path) ||
    /(^|\/)(node_modules|vendors?|third[-_.]?party|dist|coverage|build|out|generated|__generated__|\.next|\.git|\.ssh|\.aws|\.gnupg)(\/|$)/i.test(path) ||
    /(^|\/)(\.env[^/]*|\.npmrc|\.netrc|\.pypirc|\.htpasswd|\.git-credentials|keys?(\..*)?|certs?(\..*)?|id_(rsa|dsa|ed25519|ecdsa).*|[^/]*(password|credential|secret|(?:api|private|access)[-_.]?key)[^/]*|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|bun\.lockb?|go\.sum|[^/]*\.lock)$/i.test(path) ||
    /\.(min|generated|gen|bundle|g)\.|\.(map|pem|key|crt|cer|cert|der|p12|pfx|jks|keystore|asc|gpg|pub|png|jpg|jpeg|gif|webp|pdf|zip|gz|wasm|woff2?|exe|bin)$/i.test(path);
}

function redact(text: string) {
  return text
    .replace(/-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\n]*PRIVATE KEY-----|$)/g, "[redacted]")
    .replace(/\b(?:github_pat_|gh[pousr]_|sk-)[\w-]{16,}/g, "[redacted]")
    .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:[prs]k_(?:live|test|org)_|whsec_|xox[baprs]-|xapp-)[\w-]+/g, "[redacted]")
    .replace(/\b[a-z][\w+.-]*:\/\/[^\s/@:]*:[^\s/]*@[^\s]+/gi, "[redacted]")
    .replace(/(?:\b|_)(?:api[_-]?key|access[_-]?(?:token|key(?:_id)?)|session[_-]?token|secret|password)["']?\s*[:=]\s*[^\n]+/gi, "[redacted]");
}

function plain(text: string) {
  return text.replace(/[^\p{L}\p{N} .,_'’/()-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 180)
    .replace(/www\./gi, "www\\.");
}

export class GitHub {
  readonly branch: string;
  constructor(private job: Job, private grant: RepoGrant) {
    this.branch = "tome/docs-" + job.run.pr;
    if (this.branch === job.run.branch) throw new Stop("The update branch is the connected branch.", "skipped");
  }

  private async request<T>(path: string, body?: unknown, missing?: T): Promise<T> {
    this.job.signal.throwIfAborted();
    const { token, owner, repo } = this.grant;
    const response = await githubRequest(token, `/repos/${owner}/${repo}${path}`, {
      signal: this.job.signal, method: body ? "POST" : "GET", body,
    });
    if (response.ok) return response.json() as Promise<T>;
    await checkRateLimit(response);
    void response.body?.cancel();
    if (response.status === 404 && missing !== undefined) return missing;
    if (response.status === 404 && path === "/pulls/" + this.job.run.pr) {
      throw new Stop("GitHub could not find that pull request. Check the number and repository.");
    }
    if (response.status === 422 && path === "/git/refs") {
      throw new Temporary("GitHub could not create the update branch. It may already exist.");
    }
    if (response.status >= 500 || response.status === 408) throw new Temporary("GitHub was unavailable.");
    throw new Stop(`GitHub rejected the request (${response.status}). Check the app permissions and branch rules.`);
  }

  async source() {
    const { pr, branch } = this.job.run;
    const pull = await this.request<Pull>("/pulls/" + pr);
    if (!pull.merged || pull.base.ref !== branch || pull.head.ref.startsWith("tome/")) {
      throw new Stop("Only pull requests merged into the connected branch qualify. Tome branches are excluded.", "skipped");
    }
    const patches: { path: string; patch: string }[] = [];
    let remaining = 32_000;
    let truncated = pull.changed_files > 300 || pull.title.length > 256 || (pull.body?.length ?? 0) > 4000;
    for (let page = 1; page <= 3 && remaining > 0; page++) {
      const files = await this.request<File[]>(`/pulls/${pr}/files?per_page=100&page=${page}`);
      for (const file of files) {
        if (ignore(file.filename) || (file.previous_filename && ignore(file.previous_filename)) ||
            !file.patch?.trim() || /\0|@generated|code generated|do not edit|BEGIN [\w ]*PRIVATE KEY/i.test(file.patch) ||
            file.patch.split("\n").some(line => line.length > 3000)) {
          truncated = true;
          continue;
        }
        const path = redact(file.filename);
        remaining -= path.length;
        if (remaining < 1) { truncated = true; break; }
        const patch = redact(file.patch).slice(0, remaining);
        patches.push({ path, patch });
        remaining -= patch.length;
        if (!remaining) { truncated = true; break; }
      }
      if (files.length < 100 || page * 100 >= pull.changed_files) break;
    }
    if (!patches.length) throw new Stop("No readable code changes after filtering.", "skipped");
    return { title: redact(pull.title).slice(0, 256), description: redact(pull.body ?? "").slice(0, 4000), patches, truncated };
  }

  private ref() {
    return this.request<{ object: { sha: string } } | null>("/git/ref/heads/" + this.branch, undefined, null);
  }

  async existing() {
    const head = encodeURIComponent(this.grant.owner + ":" + this.branch);
    const pulls = await this.request<Pull[]>("/pulls?state=all&head=" + head);
    const { run } = this.job;
    if (pulls.length) {
      if (!run.commit_sha) throw new Stop("There is already a pull request for this update branch.", "skipped");
      const pull = pulls[0];
      if (pull.state === "open" && pull.head.sha === run.commit_sha && pull.base.ref === run.branch) return pull.number;
      throw new Stop("Someone changed or closed the pull request. Tome left it alone.", "skipped");
    }
    const sha = (await this.ref())?.object.sha ?? null;
    if (!sha && run.commit_sha) await this.createRef(run.commit_sha);
    else if (sha !== run.commit_sha) throw new Stop("The update branch changed or is already in use.", "skipped");
    return null;
  }

  async createBranch(head: string, changes: Change[], reason: string) {
    const { run } = this.job;
    await this.job.current();
    const parent = await this.request<{ tree: { sha: string } }>("/git/commits/" + head);
    const tree = await this.request<{ sha: string }>("/git/trees", {
      base_tree: parent.tree.sha,
      tree: changes.map(({ path, source }) => ({ path, mode: "100644", type: "blob", content: source })),
    });
    const commit = await this.request<{ sha: string }>("/git/commits", {
      message: "Update docs for #" + run.pr, parents: [head], tree: tree.sha,
    });
    if (!commit.sha) throw new Stop("GitHub returned no commit.");
    const lines = changes.map(({ path, why }) => "- `" + plain(path) + "` — " + (plain(why) || "Update for this change."));
    const body = [
      `Source pull request: https://github.com/${run.repository}/pull/${run.pr}`,
      lines.join("\n"), "Please review the edits before merging.",
    ].join("\n\n");

    // Save the commit first so a retry can create the missing ref without repeating the edits.
    await this.job.current();
    const saved = await this.job.env.TOME_DB.prepare(`UPDATE docs_runs SET commit_sha = ?, pull_body = ?, dropped = ?
      WHERE id = ? AND lease = ? AND commit_sha IS NULL`).bind(commit.sha, body, reason, run.id, run.lease).run();
    if (!saved.meta.changes) throw new Stop("The check is no longer active.", "skipped");
    run.commit_sha = commit.sha;
    run.pull_body = body;
    await this.createRef(commit.sha);
  }

  private async createRef(sha: string) {
    await this.job.current();
    await this.request("/git/refs", { ref: "refs/heads/" + this.branch, sha });
  }

  async open() {
    const { run } = this.job;
    await this.job.current();
    const ref = await this.ref();
    if (!ref) throw new Temporary("GitHub could not find the update branch.");
    if (ref.object.sha !== run.commit_sha) throw new Stop("The update branch changed.", "skipped");
    const pull = await this.request<Pull>("/pulls", {
      title: "Update the docs for #" + run.pr, base: run.branch, head: this.branch, body: run.pull_body,
    });
    if (!Number.isSafeInteger(pull.number)) throw new Temporary("GitHub did not return a pull request number.");
    return pull.number;
  }
}
