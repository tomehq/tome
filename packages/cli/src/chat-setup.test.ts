import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tome-setup-"));
  writeFileSync(join(root, "tome.config.mjs"), `export default {
    name: "Example", basePath: "/product/docs/", ai: { enabled: true, provider: "openai" },
  }`);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(...args: string[]) {
  return execFileSync(join(import.meta.dirname, "../../../node_modules/.bin/tsx"), [
    join(import.meta.dirname, "cli.ts"), "chat:setup", ...args,
  ], {
    cwd: root, encoding: "utf8", stdio: "pipe",
    env: { ...process.env, TOME_AI_KEY: "must-never-appear" },
  });
}

function read(path: string) {
  const content = readFileSync(join(root, path), "utf8");
  expect(content).not.toContain("must-never-appear");
  return content;
}

const path = "/product/docs/_tome/chat";
const { version } = JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf8"));

it.each([
  ["package-lock.json", "npm install --save-exact"],
  ["pnpm-lock.yaml", "pnpm add --save-exact"],
  ["yarn.lock", "yarn add --exact"],
  ["bun.lock", "bun add --exact"],
])("prints the matching core install command for %s", (lockfile, command) => {
  writeFileSync(join(root, lockfile), "");
  expect(run("node")).toContain(`${command} @tomehq/core@${version}`);
});

it("prefers the declared package manager and skips installation if core is listed", () => {
  const manifest = join(root, "package.json");
  writeFileSync(manifest, JSON.stringify({ packageManager: "yarn@4.0.0" }));
  expect(run("node")).toContain(`yarn add --exact @tomehq/core@${version}`);
  writeFileSync(manifest, JSON.stringify({ dependencies: { "@tomehq/core": version } }));
  expect(run("node", "--force")).not.toContain("@tomehq/core");
});

it("rewrites the Vercel URL to a public function and includes the built files", () => {
  const output = run("vercel");
  expect(output).toContain("TOME_AI_KEY");
  expect(output).toContain("ai.provider");
  expect(output).not.toContain("must-never-appear");
  const config = JSON.parse(read("vercel.json"));
  expect(config.rewrites).toEqual([{ source: path, destination: "/api/tome-chat" }]);
  expect(config.buildCommand).toContain("cp out/product/docs/404.html out/404.html");
  expect(config.functions["api/tome-chat.mjs"]).toEqual({
    includeFiles: "out/product/docs/_tome/chat-*.json", supportsCancellation: true,
  });
  expect(read("api/tome-chat.mjs")).toContain('fetch: createFileChat("out/product/docs"');
});

it("configures a rate limited Netlify function at the chat path", () => {
  run("netlify");
  const source = read("netlify/functions/tome-chat.mjs");
  expect(source).toContain(`path: "${path}"`);
  expect(source).toContain("rateLimit:");
  expect(read("netlify.toml")).toContain('included_files = ["out/product/docs/_tome/chat-*.json"]');
  expect(read("netlify.toml")).toContain("cp out/product/docs/404.html out/404.html");
});

it("routes chat before Cloudflare static assets", () => {
  run("cloudflare");
  const config = JSON.parse(read("wrangler.jsonc"));
  expect(config.assets.run_worker_first).toEqual([path]);
  expect(config.assets.not_found_handling).toBe("none");
  expect(config.build.command).toContain("--outDir out/product/docs");
  expect(config.compatibility_flags).toContain("fetch_redirect_error");
  expect(config.ratelimits[0].name).toBe("CHAT_LIMIT");
  expect(read(config.main)).toContain('createChatWorker("/product/docs"');
});

it("uses the Node server at the requested base and supports root and a custom key name", () => {
  run("node");
  expect(read("tome-server.mjs")).toContain('basePath: "/product/docs"');
  writeFileSync(join(root, "tome.config.mjs"),
    'export default { name: "Site", basePath: "/", ai: { apiKeyEnv: "MY_KEY" } }');
  expect(run("node", "--force")).toContain("MY_KEY");
  expect(read("tome-server.mjs")).toContain('basePath: "", keyName: "MY_KEY"');
});

it("checks for collisions before writing anything", () => {
  writeFileSync(join(root, "vercel.json"), "{}");
  expect(() => run("vercel")).toThrow(/vercel.json exists/);
  expect(read("vercel.json")).toBe("{}");
  expect(existsSync(join(root, "api"))).toBe(false);
});

it("rejects unknown hosts and unsafe paths in build commands", () => {
  expect(() => run("pages")).toThrow(/Choose vercel/);
  writeFileSync(join(root, "tome.config.mjs"), 'export default {name:"Site", basePath:"/docs/../oops"}');
  expect(() => run("netlify")).toThrow(/basePath/);
  expect(existsSync(join(root, "netlify.toml"))).toBe(false);
});
