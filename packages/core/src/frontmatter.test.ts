import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";
import { expect, it } from "vitest";
import { firstHeading, readFrontmatter } from "./frontmatter.js";
import { notionBlocksToMarkdown } from "./content-source.js";

it.each([
  "tags:\n\t- first", "tags: [\none,\ntwo\n]",
  'title: "one\ntwo"', "title: 'one\ntwo'", "title: 08", "title: 012",
  "title: 1:20", "title: .inf", "title: 0o10", "date: 2024-01-01",
  "title: 1e3", "title: yes", "title: !!str 123", "title: |\n  one\n  two",
  "tags: &list [a, b]\nalso: *list", "title: # empty", "title: >-\n  folded",
])("reads YAML like gray-matter for %s", fields => {
  const source = "---\n" + fields + "\n---\nBody";
  expect(readFrontmatter(source)).toEqual({ data: matter(source).data, content: "Body" });
});

it("matches gray-matter throughout Tome's docs", () => {
  const cwd = fileURLToPath(new URL("../../docs/pages", import.meta.url));
  const files = globSync("**/*.{md,mdx}", { cwd });
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const source = readFileSync(join(cwd, file), "utf8");
    const page = readFrontmatter(source, file);
    const { data, content } = matter(source);
    expect(page, file).toEqual({ data, content });
  }
});

it.each([
  ["Intro\n\n#  Getting started \n# Second", "Getting started"],
  ["#\t`tome` CLI\r\nText", "`tome` CLI"],
  ["# \n\nText\n# Real title", "Real title"],
  ["# \u00a0\n\n# Real title", "Real title"],
  ["#\n\nText", undefined],
  ["# \u00a0Pasted title", "Pasted title"],
  ["## Section\n#hashtag", undefined],
])("reads the first top-level heading of %j", (content, title) => {
  expect(firstHeading(content)).toBe(title);
});

it("keeps the API alias limit", () => {
  expect(() => readFrontmatter("---\ntitle: &a Hello\nother: *a\n---", "page", { maxAliasCount: 0 })).toThrow();
});

it.each(["Notes: May", 'A "quote"\n---', "08", "null", "One # two"])("preserves Notion title %s", title => {
  expect(readFrontmatter(notionBlocksToMarkdown(title, [])).data.title).toBe(title);
});
