import { createRequire } from "node:module";
import { expect, it, onTestFinished } from "vitest";
import { generateAnalyticsScript, providerScript } from "@tomehq/core/analytics-client";
import { migrateLocalDb } from "./test-support/local-env.js";

// Use Wrangler's own bundler and runtime. Always bundle the current Worker source.
const require = createRequire(import.meta.url);
const fromWrangler = createRequire(require.resolve("wrangler"));
const { Miniflare, convertV4MiniflareOptions } = fromWrangler("miniflare");
const { build } = fromWrangler("esbuild");

it("injects analytics once on paid HTML and respects the active deployment's opt-out", async () => {
  const bundle = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        import app from "./index.ts";
        export default {
          fetch(request, env, ctx) {
            // Miniflare uses a loopback Host and blocks external Origin headers.
            const headers = new Headers(request.headers);
            headers.set("Host", new URL(request.url).host);
            if (headers.has("X-Test-Origin")) headers.set("Origin", headers.get("X-Test-Origin"));
            return app.fetch(new Request(request, { headers }), env, ctx);
          }
        };
      `,
    },
    bundle: true, write: false, format: "esm", platform: "browser", conditions: ["workerd", "worker"],
  });
  const worker = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.outputFiles[0].text,
    compatibilityDate: "2025-01-01",
    compatibilityFlags: ["enable_request_signal", "fetch_redirect_error"],
    d1Databases: ["TOME_DB"], r2Buckets: ["TOME_BUCKET"],
    bindings: { SSO_SESSION_SECRET: "test" },
  }));
  onTestFinished(() => worker.dispose());
  const db: D1Database = await worker.getD1Database("TOME_DB");
  await migrateLocalDb(db);
  const api = await worker.getWorker();
  await db.prepare(`INSERT INTO users (id, email, plan, api_token) VALUES
    ('a','a@example.test','cloud','alice'), ('b','b@example.test','community','bob')`).run();

  const html = '<!doctype html><html><head><title>Guide</title></head><body>Start here</body></html>';
  const nested = "guide/start/index.html";
  const plausible = html.replace("</head>", providerScript({ provider: "plausible", key: "pa-docs" }) + "</head>");
  async function publish(slug: string, files: Record<string, string>, preview = false) {
    async function post(path: string, body: string, headers = {}) {
      const response = await api.fetch("https://api.tome.center/api/deploy/" + path, {
        method: "POST", body,
        headers: { Authorization: "Bearer " + (slug === "free" ? "bob" : "alice"), ...headers },
      });
      expect(response.status).toBe(200);
      return response.json();
    }
    const manifest = Object.fromEntries(Object.keys(files).map(file => [file, "hash-" + file]));
    const { deploymentId, needed } = await post("start", JSON.stringify({
      slug, files: manifest, preview, branch: "draft",
    }));
    for (const path of needed) {
      await post("upload", files[path], {
        "X-Deployment-Id": deploymentId, "X-File-Path": path, "X-File-Hash": manifest[path],
      });
    }
    await post("finalize", JSON.stringify({ deploymentId }));
    return deploymentId;
  }

  async function page(site: string, path = "/guide/start") {
    const response = await api.fetch("https://" + site + ".tome.center" + path);
    const body = await response.text();
    expect(response.status, body).toBe(200);
    return body;
  }
  const script = generateAnalyticsScript({ endpoint: "/_tome/events" });
  expect(script).toContain('endpoint="/_tome/events"');
  const tracked = html.replace("</head>", script + "</head>");
  await publish("docs", { [nested]: html, "file.txt": html, "provider.html": plausible });
  expect(await page("docs")).toBe(tracked);
  expect(await page("docs", "/file.txt")).toBe(html);
  expect(await page("docs", "/provider.html")).toBe(plausible);
  await publish("free", { [nested]: html });
  expect(await page("free")).toBe(html);
  await publish("docs", { [nested]: html }, true);
  expect(await page("docs--draft")).toBe(html);

  const origin = "https://docs.tome.center";
  async function event(url: string) {
    const response = await api.fetch(url, {
      method: "POST", headers: { "X-Test-Origin": origin }, body: JSON.stringify({ type: "pageview", siteId: "docs" }),
    });
    return response.status;
  }
  const off = await publish("docs", { [nested]: html, "_tome/analytics-off": "off" });
  expect(await page("docs")).toBe(html);
  expect(await event(origin + "/_tome/events")).toBe(403);
  expect(await event("https://api.tome.center/api/analytics/event")).toBe(403);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM analytics_events").first()).toEqual({ n: 0 });

  await publish("docs", { [nested]: html });
  expect(await page("docs")).toBe(tracked);
  expect(await event(origin + "/_tome/events")).toBe(200);
  expect(await event("https://api.tome.center/api/analytics/event")).toBe(200);

  // The setting belongs to the deployment, so a restore brings it back.
  const restored = await api.fetch(`https://api.tome.center/api/deploy/projects/docs/deployments/${off}/restore`, {
    method: "POST", headers: { Authorization: "Bearer alice" },
  });
  expect(restored.status).toBe(200);
  expect(await page("docs")).toBe(html);
  expect(await event(origin + "/_tome/events")).toBe(403);
}, 15000);
