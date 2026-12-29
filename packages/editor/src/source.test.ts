// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { applyTextEdit, canEditVisually, splitSource } from "./source.js";
import { visualRoundTrip } from "./visual.js";
import { parse } from "yaml";

const unusual = "---\r\n# keep\r\ndate: 2025-01-02\r\ntitle: 'A' # title\r\ntags: [one, two]\r\n---\r\n\r\nHello world";
const fixtures = [
  "import Test from './Test'\n\n<Test />",
  "<Steps>\n<Callout>Hi</Callout>\n</Steps>", "Text {expression}", "<!-- keep -->",
  "| A | B |\n|---|---|\n| 1 | 2 |", "- a\n  - b\n    - c", "<b>hello</b>",
  "\`\`\`js title=custom\nx()\n\`\`\`", "# Title\r\n\r\nHello world\r\n", "Hello world", unusual,
];

function check(source: string) {
  if (!canEditVisually(source)) {
    expect(applyTextEdit(source, source.replace(/\r\n/g, "\n"))).toBe(source);
    return false;
  }
  const { body, join } = splitSource(source);
  expect(join(visualRoundTrip(body))).toBe(source);
  return true;
}

describe("editor source", () => {
  it.each(fixtures)("checks %s", source => {
    const visual = check(source);
    if (/[<{]|title=custom/.test(source)) expect(visual).toBe(false);
    if (source.includes("Hello world")) expect(visual).toBe(true);
  });
  it("changes only the edited scalar and quotes multiline values safely", () => {
    const changed = splitSource(unusual).change("title", 'x: "a" # b');
    expect(changed).toBe(unusual.replace("'A'", '"x: \\"a\\" # b"'));
    const description = "a\nb: # c";
    const result = splitSource(changed).change("description", description);
    expect(parse(result.split("---")[1])).toMatchObject({ description, title: 'x: "a" # b' });
    expect(result.endsWith("Hello world")).toBe(true);
  });
  it.each(["", "\r\n"])("retains the original ending on a visual edit (%j)", ending => {
    const file = unusual + ending;
    expect(canEditVisually(file)).toBe(true);
    const doc = splitSource(file);
    expect(doc.join(visualRoundTrip(doc.body.replace("world", "reader")))).toBe(file.replace("world", "reader"));
  });

  it("preserves mixed endings around a one-word edit", () => {
    expect(applyTextEdit("a\r\nb\nc", "a\nB\nc")).toBe("a\r\nB\nc");
  });
  it("round trips the complete v3 docs corpus", () => {
    const root = resolve(import.meta.dirname, "../../docs/pages/v3");
    const paths = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(p => /\.mdx?$/.test(p));
    expect(paths.length).toBeGreaterThan(0);
    const visual = paths.filter(path => check(readFileSync(resolve(root, path), "utf8"))).length;
    console.log("v3 pages", { visual, source: paths.length - visual });
  }, 30000);
});
