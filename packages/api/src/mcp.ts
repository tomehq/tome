import { createMcpHandler, type McpManifest } from "@tomehq/core/mcp-handler";
import { activeFile } from "./active-file.js";
import type { Env } from "./types.js";

const maxBytes = 10 * 1024 * 1024;

// Uploaded files are untrusted. Reject overlapping ranges before expanding
// the section list so malformed offsets can't multiply the size of a page.
function validManifest(manifest: McpManifest) {
  if (typeof manifest?.name !== "string" || typeof manifest.version !== "string" ||
      !Array.isArray(manifest.pages)) return false;
  return manifest.pages.every(page => {
    if (typeof page?.title !== "string" || typeof page.url !== "string" || !page.url.startsWith("/") ||
        typeof page.description !== "string" || (page.content !== undefined && typeof page.content !== "string") ||
        ![page.headings, page.tags].every(items => Array.isArray(items) && items.every(item => typeof item === "string"))) {
      return false;
    }
    if (page.offsets === undefined) return true;
    let previous = 0;
    return Array.isArray(page.offsets) && page.offsets.every(range => {
      if (!Array.isArray(range)) return false;
      const [start, end, anchor] = range;
      if (!Number.isInteger(start) || !Number.isInteger(end) || typeof anchor !== "string" ||
          start < previous || start >= end || end > (page.content?.length ?? 0)) return false;
      previous = end;
      return true;
    });
  });
}

export function isMcpRequest(request: Request) {
  if (request.method !== "GET" && request.method !== "HEAD") return true;
  return request.headers.has("mcp-protocol-version") || request.headers.has("mcp-session-id") ||
    request.headers.get("accept")?.includes("text/event-stream");
}

function unavailable(status = 404) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

export async function hostedMcp(request: Request, env: Env, slug: string, preview: boolean) {
  if (preview) return unavailable();
  const project = await env.TOME_DB.prepare(
    `SELECT p.id, d.id AS deployment_id FROM projects p JOIN deployments d ON d.id = p.active_deployment_id
     WHERE p.slug = ? AND p.password_required = 0 AND p.sso_enabled = 0
     AND d.project_id = p.id AND d.status = 'live' AND d.branch_slug IS NULL`
  ).bind(slug).first<{ id: string; deployment_id: string }>();
  if (!project) return unavailable();
  try {
    const ip = request.headers.get("CF-Connecting-IP");
    if (!ip || !env.MCP_RATE_LIMIT) return unavailable(503);
    if (!(await env.MCP_RATE_LIMIT.limit({ key: project.id + ":" + ip })).success) return unavailable(429);

    const file = await activeFile(env, slug, "mcp.json", { deploymentId: project.deployment_id });
    if (!file) return unavailable();
    if (file.size > maxBytes) {
      await file.body.cancel();
      return unavailable();
    }
    const manifest = await file.json<McpManifest>();
    if (!validManifest(manifest)) return unavailable();
    return await createMcpHandler({
      manifest,
      // Public sites accept HTTPS browser clients without cookies or credentials.
      allowOrigin: origin => origin.startsWith("https://"),
    })(request);
  } catch (error) {
    if (error instanceof SyntaxError) return unavailable();
    console.error("MCP request failed", slug);
    return unavailable(503);
  }
}

// Only the Worker knows the verified host, access settings and live file set.
export async function addMcpAddress(response: Response, env: Env, slug: string,
  deploymentId: string, origin: string) {
  if (!response.ok || !response.body || response.headers.get("content-type")?.includes("text/html")) return response;
  const file = await activeFile(env, slug, "mcp.json", { deploymentId, head: true });
  if (!file || file.size > maxBytes) return response;
  const headers = new Headers(response.headers);
  headers.delete("ETag");
  headers.delete("Content-Length");
  const body = response.body.pipeThrough(new TransformStream({
    flush(controller) {
      controller.enqueue(new TextEncoder().encode("\n\nMCP server: " + origin + "/mcp\n"));
    },
  }));
  return new Response(body, { headers });
}
