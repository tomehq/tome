import { createReadStream, realpathSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import type { RequestListener, ServerResponse } from "node:http";
import { extname, join, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { createHostedChat } from "./chat-host.js";
import { serveChatRequest } from "./chat-http.js";

export function createFileChat(directory: string, keyName = "TOME_AI_KEY") {
  const handle = fileHandler(directory, keyName);
  return (request: Request) => handle(request);
}

function fileHandler(directory: string, keyName: string) {
  const chat = createHostedChat();
  return (request: Request, beforeProvider?: () => boolean) =>
    chat(request, process.env[keyName], async (file, signal) =>
      JSON.parse(await readFile(join(directory, "_tome", file), { encoding: "utf8", signal })),
    beforeProvider);
}

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
  ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm",
  ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml",
  ".png": "image/png", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".avif": "image/avif",
  ".woff": "font/woff", ".woff2": "font/woff2", ".pdf": "application/pdf", ".mp4": "video/mp4",
};

async function serveFile(root: string, path: string, head: boolean, res: ServerResponse) {
  try {
    const decoded = decodeURIComponent(path);
    if (decoded.includes("\\") || decoded.split("/").some(part => part.startsWith("."))) {
      res.writeHead(404).end();
      return;
    }
    let file = join(root, decoded);
    if ((await stat(file)).isDirectory()) file = join(file, "index.html");
    file = await realpath(file);
    if (!file.startsWith(root + sep) || !(await stat(file)).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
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
  const chat = fileHandler(root, keyName);
  const publicOrigin = origin ? new URL(origin).origin : undefined;
  const counts = new Map<string, number>();
  let resetAt = Date.now() + 60_000;

  function allow(address: string) {
    if (Date.now() >= resetAt) {
      counts.clear();
      resetAt = Date.now() + 60_000;
    }
    const count = counts.get(address) ?? 0;
    if (count >= perMinute || (!count && counts.size >= 50_000)) return false;
    counts.set(address, count + 1);
    return true;
  }

  return (req, res) => {
    const path = req.url?.split("?")[0] ?? "";
    if (path === basePath + "/_tome/chat") {
      const address = req.socket.remoteAddress ?? "unknown";
      return serveChatRequest(req, res, request => chat(request, () => allow(address)), publicOrigin);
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
