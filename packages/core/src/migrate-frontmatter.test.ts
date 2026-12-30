import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { migrateFromDocusaurus } from "./migrate-docusaurus.js";
import { migrateFromGitbook } from "./migrate-gitbook.js";
import { migrateFromMintlify } from "./migrate-mintlify.js";
import { migrateFromVitepress } from "./migrate-vitepress.js";

it.each([
  ["Docusaurus", migrateFromDocusaurus, "docs/guide.md"],
  ["GitBook", migrateFromGitbook, "guide.md"],
  ["Mintlify", migrateFromMintlify, "guide.mdx"],
  ["VitePress", migrateFromVitepress, "guide.md"],
] as const)("%s names the file and never runs JavaScript frontmatter", async (_, migrate, file) => {
  const root = mkdtempSync(join(tmpdir(), "tome-frontmatter-"));
  const marker = "__tomeFrontmatterRan";
  try {
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "mint.json"), JSON.stringify({
      name: "Docs", navigation: [{ group: "Start", pages: ["guide"] }],
    }));
    writeFileSync(join(root, file), `---js\n(globalThis.${marker} = true, {title: "Guide"})\n---\n# Guide`);
    await expect(migrate(root, join(root, "output"), { dryRun: true }))
      .rejects.toThrow(/JavaScript frontmatter.*guide\.mdx?\b/);
    expect(Reflect.has(globalThis, marker)).toBe(false);
  } finally {
    Reflect.deleteProperty(globalThis, marker);
    rmSync(root, { recursive: true, force: true });
  }
});
