import { describe, expect, it, vi } from "vitest";
import { MigrationOutput } from "./scaffold.js";
import { existsSync, symlinkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { migrateFromMintlify } from "./migrate-mintlify.js";
import { migrateFromGitbook } from "./migrate-gitbook.js";
import { migrateFromVitepress } from "./migrate-vitepress.js";
import { migrateFromDocusaurus } from "./migrate-docusaurus.js";

describe.each([
  { name: "Mintlify", migrate: migrateFromMintlify, config: "docs.json", settings: '{"name":"River"}', assets: "images" },
  { name: "GitBook", migrate: migrateFromGitbook, config: ".gitbook.yaml", settings: "title: River", assets: "images" },
  { name: "VitePress", migrate: migrateFromVitepress, config: ".vitepress/config.ts", settings: 'export default { title: "River" }', assets: "public" },
  { name: "Docusaurus", migrate: migrateFromDocusaurus, config: "docusaurus.config.js", settings: 'module.exports = { title: "River" }', assets: "static" },
])("$name migration", ({ migrate, config, settings, assets }) => {
  it.each([true, false])("checks every file before writing (dry run %s)", async dryRun => {
    const root = mkdtempSync(join(tmpdir(), "import-output-"));
    try {
      const src = join(root, "source");
      const out = join(root, "out");
      mkdirSync(dirname(join(src, config)), { recursive: true });
      writeFileSync(join(src, config), settings);
      writeFileSync(join(src, "start.md"), "# Start");
      mkdirSync(join(src, assets));
      writeFileSync(join(src, assets, "logo.png"), "new");
      await expect(migrate(src, src, { dryRun })).rejects.toThrow(/same directory/);

      const asset = assets === "public" ? "public/logo.png" : "public/" + assets + "/logo.png";
      const ext = config === "docs.json" ? ".mdx" : ".md";
      const paths = [asset, "pages/start" + ext, "pages/index" + ext, "tome.config.js", "package.json", ".tome/entry.tsx"];
      for (const path of paths) {
        mkdirSync(dirname(join(out, path)), { recursive: true });
        writeFileSync(join(out, path), "original");
      }
      const error = await migrate(src, out, { dryRun }).catch(err => err);
      expect(error).toBeInstanceOf(Error);
      for (const path of paths) {
        expect(error.message).toContain(path);
        expect(readFileSync(join(out, path), "utf8")).toBe("original");
      }
      expect(() => readFileSync(join(out, "index.html"))).toThrow(/ENOENT/);

      const clean = join(root, "clean");
      symlinkSync(join(src, assets, "logo.png"), join(src, assets, "alias.png"));
      const result = await migrate(src, clean);
      expect(result.warnings.filter(w => w.includes("alias.png"))).toHaveLength(1);
      expect(existsSync(join(clean, dirname(asset), "alias.png"))).toBe(false);
      expect(readFileSync(join(clean, "index.html"), "utf8")).toContain("<title>River</title>");
      expect(readFileSync(join(clean, asset), "utf8")).toBe("new");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

vi.mock("node:fs", { spy: true });

describe("migration writes", () => {
  it("rejects paths outside the output folder", () => {
    const plan = new MigrationOutput(tmpdir(), join(tmpdir(), "test-site"));
    expect(() => plan.add("../test-site-other/index.md", "text")).toThrow("Invalid output path");
  });

  it("names an existing file blocking the pages folder", () => {
    const root = mkdtempSync(join(tmpdir(), "write-pages-"));
    try {
      writeFileSync(join(root, "pages"), "original");
      const plan = new MigrationOutput(tmpdir(), root);
      expect(() => plan.finish(false, "Test", [])).toThrow("Cannot overwrite existing files: pages");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(["page", "asset"])("protects each %s created after preflight", kind => {
    const root = mkdtempSync(join(tmpdir(), "write-race-"));
    try {
      const target = join(root, "target");
      const source = join(root, "source");
      writeFileSync(source, "replacement");
      const plan = new MigrationOutput(tmpdir(), root);
      plan.add("target", kind === "page" ? "replacement" : { source });
      vi.mocked(mkdirSync).mockImplementationOnce(() => {
        writeFileSync(target, "original");
        return undefined;
      });
      expect(() => plan.finish(false, "Test", [])).toThrow(/EEXIST/);
      expect(readFileSync(target, "utf8")).toBe("original");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([
    [migrateFromGitbook, "start.md", "{% hint style=\"info\" %}", "{% endhint %}"],
    [migrateFromVitepress, "start.md", "::: info", ":::"],
    [migrateFromDocusaurus, "docs/start.md", ":::note", ":::"],
  ] as const)("keeps prose literal in converted MDX from %s", async (migrate, file, start, end) => {
    const root = mkdtempSync(join(tmpdir(), "write-prose-"));
    try {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), [start, "/users/{id} x<y", end, "", "`{code}`"].join("\n"));
      const out = join(root, "site");
      await migrate(root, out);
      const body = readFileSync(join(out, "pages/start.mdx"), "utf8");
      expect(body).toContain("<Callout");
      expect(body).toContain("/users/&#123;id&#125; x&#60;y");
      expect(body).toContain("`{code}`");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps working components and expressions in Docusaurus MDX", async () => {
    const root = mkdtempSync(join(tmpdir(), "write-mdx-"));
    try {
      const body = "export const Red = ({ children }) => <b style={{ color: 'red' }}>{children}</b>;\n\n{/* note */}\n\n<Red>{1 + 1}</Red>";
      mkdirSync(join(root, "docs"));
      writeFileSync(join(root, "docs/start.mdx"), body);
      const out = join(root, "site");
      const { warnings } = await migrateFromDocusaurus(root, out);
      expect(readFileSync(join(out, "pages/start.mdx"), "utf8")).toContain(body);
      expect(warnings.join()).not.toContain("Could not parse");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("removes files written before a later copy fails", () => {
    const root = mkdtempSync(join(tmpdir(), "write-error-"));
    try {
      const out = join(root, "site");
      const plan = new MigrationOutput(root, out);
      plan.add("pages/index.md", "Home");
      plan.add("public/missing", { source: join(root, "missing") });
      expect(() => plan.finish(false, "Test", ["index.md"])).toThrow(/ENOENT/);
      expect(existsSync(join(out, "pages/index.md"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([true, false])("refuses a symlinked output folder (dry run %s)", dry => {
    const root = mkdtempSync(join(tmpdir(), "write-link-"));
    try {
      const out = join(root, "site");
      mkdirSync(out);
      symlinkSync(root, join(out, "pages"), "dir");
      const plan = new MigrationOutput(root, out);
      plan.add("pages/index.md", "Home");
      expect(() => plan.finish(dry, "Test", ["index.md"])).toThrow(/pages/);
      expect(existsSync(join(root, "index.md"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports both spellings of a case collision before writing", () => {
    const plan = new MigrationOutput(tmpdir(), join(tmpdir(), "case-test"));
    plan.add("pages/Index.mdx", "A");
    expect(() => plan.add("pages/index.mdx", "B")).toThrow(/Index\.mdx.*index\.mdx/);
  });
});
