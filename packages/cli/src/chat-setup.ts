import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TomeConfig } from "@tomehq/core";

function json(value: unknown) {
  return JSON.stringify(value, null, 2) + "\n";
}

function template(host: string, base: string, key: string, name: string): { files: Record<string, string>; steps: string } {
  const path = base + "/_tome/chat";
  const directory = "out" + base;
  const build = "npx tome build" + (base ? " --outDir " + directory : "");
  const handler = `import { createFileChat } from "@tomehq/core/node-chat";\n`;
  const chat = `createFileChat("${directory}", "${key}")`;

  switch (host) {
    case "vercel":
      return {
        files: {
          "api/tome-chat.mjs": handler + `export default { fetch: ${chat} };\n`,
          "vercel.json": json({
            buildCommand: build, outputDirectory: "out",
            functions: { "api/tome-chat.mjs": {
              includeFiles: directory + "/_tome/chat-*.json", supportsCancellation: true,
            } },
            rewrites: [{ source: path, destination: "/api/tome-chat" }],
          }),
        },
        steps: `Vercel → Project → Settings → Environment Variables → add ${key} for Production. Deploy the project with Vercel. Rate limit both ${path} and /api/tome-chat in Firewall.`,
      };
    case "netlify":
      return {
        files: {
          "netlify/functions/tome-chat.mjs": handler + `export default ${chat};
export const config = {
  path: "${path}",
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
`,
          "netlify.toml": `[build]
command = "${build}"
publish = "out"

[functions."tome-chat"]
included_files = ["${directory}/_tome/chat-*.json"]
`,
        },
        steps: `Netlify → Project configuration → Environment variables → add ${key} for Functions in Production. Deploy the project with Netlify.`,
      };
    case "cloudflare":
      return {
        files: {
          "tome-worker.mjs": `import { createChatWorker } from "@tomehq/core/chat-host";
export default createChatWorker("${base}", "${key}");
`,
          "wrangler.jsonc": json({
            name: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 63).replace(/^-|-$/g, "") || "tome-docs",
            main: "tome-worker.mjs", compatibility_date: "2026-11-17",
            compatibility_flags: ["fetch_redirect_error"],
            build: { command: build },
            assets: { directory: "./out", binding: "ASSETS", run_worker_first: [path] },
            ratelimits: [{ name: "CHAT_LIMIT", namespace_id: "1001", simple: { limit: 10, period: 60 } }],
          }),
        },
        steps: `Check the Worker name in wrangler.jsonc. Run npx wrangler deploy, then npx wrangler secret put ${key} and enter the key when prompted.`,
      };
    case "node":
      return {
        files: {
          "tome-server.mjs": `import { createServer } from "node:http";
import { createTomeServer } from "@tomehq/core/node-chat";

const handler = createTomeServer({ basePath: "${base}", keyName: "${key}", origin: process.env.TOME_ORIGIN });
createServer(handler).listen(Number(process.env.PORT || 3000));
`,
        },
        steps: `Run npx tome build. Set ${key} in the server environment, then run node tome-server.mjs (PORT defaults to 3000). Behind TLS termination set TOME_ORIGIN to your public HTTPS origin.`,
      };
    default:
      throw new Error("Choose vercel, netlify, cloudflare or node.");
  }
}

export function setupChat(root: string, host: string, config: TomeConfig, force: boolean) {
  const base = (config.basePath ?? "").replace(/\/$/, "");
  const key = config.ai?.apiKeyEnv ?? "TOME_AI_KEY";
  if (!/^(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)*$/.test(base)) {
    throw new Error("Use a basePath like /docs/ with letters, digits, underscores, dots and hyphens.");
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error("Invalid ai.apiKeyEnv variable name.");
  const { files, steps } = template(host, base, key, config.name);
  // Check the whole set before writing, including parent directories and dangling links.
  for (const file of Object.keys(files)) {
    let path = root;
    for (const part of file.split("/")) {
      path = join(path, part);
      const info = lstatSync(path, { throwIfNoEntry: false });
      if (!info) break;
      if (info.isSymbolicLink()) throw new Error(`Refusing to write through a symlink: ${path}`);
      if (path === join(root, file)) {
        if (!force || !info.isFile()) throw new Error(`${file} exists. Back it up before replacing generated files with --force.`);
      } else if (!info.isDirectory()) throw new Error(`${path} must be a directory.`);
    }
  }
  for (const [file, content] of Object.entries(files)) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, { flag: force ? "w" : "wx" });
  }
  return [
    "Created " + Object.keys(files).join(", "),
    'In tome.config.js set ai.enabled to true. Choose ai.provider ("anthropic" or "openai") and optionally ai.model.',
    "If @tomehq/core is missing from dependencies, run npm install @tomehq/core.",
    "Set a monthly spending limit with your provider and check host rate limiting before sharing the site.",
    steps,
    `Check GET ${base}/_tome/chat for {"available":true}.`,
  ].join("\n");
}
