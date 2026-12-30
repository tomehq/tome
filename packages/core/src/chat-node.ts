import { createReadStream, realpathSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import type { RequestListener, ServerResponse } from "node:http";
import { extname, join, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { createHostedChat } from "./chat-host.js";
import { serveChatRequest } from "./chat-http.js";

export function createFileChat(directory: string, keyName = "TOME_AI_KEY") {
  const chat = createHostedChat();
  return (request: Request) => chat(request, process.env[keyName], async (file, signal) =>
    JSON.parse(await readFile(join(directory, "_tome", file), { encoding: "utf8", signal })),
  );
}

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
  ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm",
  ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml",
  ".png": "image/png", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".avif": "image/avif",
  ".woff": "font/woff", ".woff2": "font/woff2", ".pdf": "application/pdf", ".mp4": "video/mp4",
};

async function resolveFile(file: string) {
  try {
    return await realpath((await stat(file)).isDirectory() ? join(file, "index.html") : file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

async function serveFile(root: string, path: string, head: boolean, res: ServerResponse) {
  try {
    const decoded = decodeURIComponent(path);
    if (decoded.includes("\\") || decoded.split("/").some(part => part.startsWith("."))) {
      res.writeHead(404).end();
      return;
    }
    let file = await resolveFile(join(root, decoded));
    if (!file && !decoded.startsWith("/_tome/")) {
      file = await resolveFile(join(root, decoded.replace(/\/+$/, "") + ".html"));
    }
    if (!file && !extname(decoded) && !decoded.startsWith("/_tome/")) {
      file = await resolveFile(join(root, "404.html"));
      if (file) res.statusCode = 404;
      else file = await resolveFile(join(root, "index.html"));
    }
    if (!file || !file.startsWith(root + sep) || !(await stat(file)).isFile()) {
      res.writeHead(404).end();
      return;
    }
    const extension = extname(file);
    res.setHeader("Content-Type", types[extension] ?? "application/octet-stream");
    if (extension === ".html") res.setHeader("Cache-Control", "no-cache");
    else if (/^\/assets\/[^/]+-[\w-]{8}\.[^/]+$/.test(decoded)) {
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    }
    if (head) res.end();
    else await pipeline(createReadStream(file), res);
  } catch {
    if (!res.headersSent) res.writeHead(404).end();
    else res.destroy();
  }
}

/** Mount one build at its configured base path. Use one listener per process. */
export function createTomeServer({
  directory = "out", basePath = "", keyName = "TOME_AI_KEY", origin, perMinute = 10,
}: {
  directory?: string; basePath?: string; keyName?: string; origin?: string; perMinute?: number;
} = {}): RequestListener {
  const root = realpathSync(directory);
  const chat = createFileChat(root, keyName);
  const publicOrigin = origin ? new URL(origin).origin : undefined;
  const counts = new Map<string, number>();
  let resetAt = Date.now() + 60_000;

  function retryAfter(address: string) {
    const now = Date.now();
    if (now >= resetAt) {
      counts.clear();
      resetAt = now + 60_000;
    }
    const count = counts.get(address) ?? 0;
    if (count >= perMinute || (!count && counts.size >= 50_000)) {
      return Math.ceil((resetAt - now) / 1000);
    }
    counts.set(address, count + 1);
    return 0;
  }

  return (req, res) => {
    const path = req.url?.split("?")[0] ?? "";
    if (path === basePath + "/_tome/chat") {
      if (req.method === "POST") {
        const seconds = retryAfter(req.socket.remoteAddress ?? "unknown");
        if (seconds) {
          res.writeHead(429, { "Retry-After": seconds, "Cache-Control": "no-store" }).end();
          return;
        }
      }
      return serveChatRequest(req, res, chat, publicOrigin);
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    if (basePath && path === basePath) {
      res.writeHead(308, { Location: basePath + "/" }).end();
      return;
    }
    if (!path.startsWith(basePath + "/")) {
      res.writeHead(404).end();
      return;
    }
    return serveFile(root, path.slice(basePath.length), req.method === "HEAD", res);
  };
}
