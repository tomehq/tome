// Run from the workspace root after building the Worker and building the
// dashboard with VITE_API_URL=http://127.0.0.1:8841. Set PLAYWRIGHT_PATH
// to an installed Playwright module. All Worker requests stay local.
const { createRequire } = require("node:module");
const r = createRequire(require.resolve("wrangler"));
const { Miniflare, convertV4MiniflareOptions } = r("miniflare");
const { unstable_splitSqlQuery } = require("wrangler");
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const { privateKey } = require("node:crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
const fs = require("node:fs"),
  http = require("node:http"),
  assert = require("node:assert/strict");
const original =
  "---\r\ntitle: 'Example' # keep\r\n---\r\n\r\n{expr}\r\n<script>window.hacked=true</script>\r\nHello world";
let file = original,
  sha = "source",
  writes = [],
  pulls = [],
  errors = [];
const json = (data) => Response.json(data);
const files = [
  { type: "blob", mode: "100644", path: "A.mdx", sha },
  { type: "blob", mode: "100644", path: "B.md", sha: "plain" },
];
async function outboundService(req) {
  const url = new URL(req.url),
    p = url.pathname;
  assert.equal(url.hostname, "api.github.com");
  if (p.endsWith("/installation")) return json({ id: 17 });
  if (p.endsWith("/access_tokens")) return json({ token: "local" });
  if (p.endsWith("/user/123")) return json({ login: "alice" });
  if (p.endsWith("/permission")) return json({ permission: "write", user: { id: 123 } });
  if (p.endsWith("/git/ref/heads/main")) return json({ object: { sha: "root" } });
  files[0].sha = sha;
  const folder = { path: "pages", type: "tree", sha: "folder" };
  if (p.endsWith("/trees/root"))
    return json({
      tree: url.search ? [folder, ...files.map((f) => ({ ...f, path: "pages/" + f.path }))] : [folder],
    });
  if (p.endsWith("/trees/folder")) return json({ tree: files });
  if (p.includes("/git/blobs/"))
    return json({
      encoding: "base64",
      content: Buffer.from(p.endsWith("/plain") ? "# Simple\n\nHi there\n" : file).toString("base64"),
    });
  if (p.endsWith("/git/refs")) return json({});
  if (p.endsWith("/pulls")) {
    pulls.push(await req.json());
    return json({ html_url: "https://github.com/example/test/pull/1" });
  }
  if (req.method === "PUT") {
    const data = await req.json();
    writes.push(data);
    assert.equal(data.sha, sha);
    if (data.branch === "main") {
      file = Buffer.from(data.content, "base64").toString();
      sha = "committed";
    }
    return json({ content: { sha: "committed" }, commit: { sha: "abc123" } });
  }
  throw new Error(p);
}
const server = http.createServer((req, res) => {
  const path = /^\/dashboard\/assets\/[\w.-]+$/.test(req.url)
    ? req.url.slice("/dashboard".length)
    : "/index.html";
  res.setHeader(
    "Content-Type",
    path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css" : "text/html"
  );
  res.end(fs.readFileSync("packages/dashboard/dist" + path));
});
(async () => {
  let mf, browser, page;
  try {
    const options = await convertV4MiniflareOptions({
      host: "127.0.0.1",
      port: 8841,
      modules: true,
      scriptPath: "packages/api/dist/index.js",
      compatibilityDate: "2025-01-01",
      d1Databases: ["TOME_DB"],
      r2Buckets: ["TOME_BUCKET"],
      bindings: {
        ENVIRONMENT: "test",
        GITHUB_APP_ID: "123",
        GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }),
      },
      outboundService,
    });
    mf = new Miniflare(options);
    await mf.ready;
    const db = await mf.getD1Database("TOME_DB");
    for (const f of fs.readdirSync("packages/api/migrations").sort())
      if (f.endsWith(".sql"))
        await db.batch(
          unstable_splitSqlQuery(fs.readFileSync("packages/api/migrations/" + f, "utf8")).map((s) =>
            db.prepare(s)
          )
        );
    await db
      .prepare(
        "INSERT INTO users(id,email,api_token,github_user_id) VALUES ('alice','a@example.test','test',123)"
      )
      .run();
    await db
      .prepare(
        "INSERT INTO projects(id,user_id,slug,name,github_repo,github_branch) VALUES ('p','alice','demo','demo','example/test','main')"
      )
      .run();
    server.listen(8842, "127.0.0.1");
    browser = await chromium.launch({ channel: "chrome", headless: true });
    page = await browser.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") console.error(m.text());
    });
    page.on("response", (r) => {
      if (r.status() >= 400) console.error(r.status(), r.url());
    });
    await page.addInitScript(() => localStorage.setItem("tome_token", "test"));
    await page.goto("http://127.0.0.1:8842/dashboard/project/demo/editor", { waitUntil: "domcontentloaded" });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const field = page.getByLabel("Page source");
    await field.waitFor();
    assert.equal(await field.inputValue(), original.replaceAll("\r", ""));
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    await field.fill(original.replaceAll("\r", "").replace("world", "reader"));
    await page.locator("aside").getByText("pages/B.md").click();
    await page.locator(".tiptap").waitFor();
    await page.getByLabel("Page description").fill('Quotes: "example" # here');
    await page.locator(".tiptap").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("New paragraph");
    await page.keyboard.press("Enter");
    page.once("dialog", (dialog) => dialog.accept("ts"));
    await button("Code block").click();
    await page.keyboard.type("const x = 1;");
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.route("https://images.example.test/**", (route) => route.fulfill({status: 200, contentType: "image/png", body: ""}));
    page.once("dialog", (dialog) => dialog.accept("https://images.example.test/example.png"));
    await button("Insert image").click();
    await page.locator(".tiptap img").waitFor();
    await button("Insert table").click();
    await page.locator(".tiptap table").waitFor();
    await button("Source").click();
    const visual = await field.inputValue();
    assert.match(visual, /description: "Quotes:/);
    assert.match(visual, /New paragraph/);
    assert.ok(visual.includes("```ts\nconst x = 1;"));
    assert.ok(visual.includes("https://images.example.test/example.png"), visual);
    assert.match(visual, /\|/);
    await page.locator("aside").getByText("pages/A.mdx").click();
    await field.waitFor();
    await page.reload({ waitUntil: "domcontentloaded" });
    await field.waitFor();
    await button("Publish").click();
    await page.getByText("Committed to GitHub", { exact: false }).waitFor();
    assert.equal(file, original.replace("world", "reader"));
    assert.equal(writes.length, 1);
    console.log("Chrome: source inert, table inserted, quick switch, reload, exact commit passed");
    await field.fill("mine");
    sha = "outside";
    file = "theirs";
    await button("Publish").click();
    await button("Keep mine as a pull request").click();
    await page.getByText("View pull request").waitFor();
    assert.equal(file, "theirs");
    assert.equal(pulls.length, 1);
    assert.equal(pulls[0].base, "main");
    assert.equal(writes[1].branch, pulls[0].head);
    assert.notEqual(pulls[0].head, "main");
    await button("History").click();
    const snapshots = page.getByRole("button", { name: /UTC$/ });
    await snapshots.nth(1).click();
    await button("Restore as draft").click();
    assert.equal(await field.inputValue(), original.replaceAll("\r", "").replace("world", "reader"));
    await button("Save now").click();
    await page.getByText("Saved", { exact: true }).waitFor();
    await button("Publish").click();
    page.once("dialog", (dialog) => dialog.accept());
    await button("Load theirs").click();
    await page.getByText("theirs", { exact: true }).waitFor();
    assert.equal(writes.length, 2);
    assert.deepEqual(errors, []);
    console.log("Chrome: conflict, PR and snapshot restore passed");
  } catch (e) {
    console.error(
      e,
      errors,
      page &&
        (await page
          .locator("body")
          .innerText({ timeout: 1500 })
          .catch(() => null))
    );
    process.exitCode = 1;
  } finally {
    await browser?.close();
    server.close();
    await mf?.dispose();
  }
})();
