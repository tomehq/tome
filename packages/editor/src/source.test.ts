// @vitest-environment jsdom
import { afterAll, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { applyTextEdit, canEditVisually, prepareVisual, splitSource } from "./source.js";
import { Editor } from "@tiptap/core";
import { parseBlocks } from "./blocks.js";
import { markdownOf, visualOptions, visualRoundTrip } from "./visual.js";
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
  it("mounts a checked page without converting its blocks again", () => {
    const body = "Same _word_\n\n<Thing />\n\nSame _word_";
    const { prepared } = prepareVisual(body)!;
    const options = visualOptions(body, "", "\n", prepared);
    const editor = new Editor({
      ...options,
      onBeforeCreate({ editor }) {
        const parse = vi.spyOn(editor.storage.markdown.parser, "parse");
        options.onBeforeCreate({ editor });
        expect(parse).not.toHaveBeenCalled();
        parse.mockRestore();
      },
    });
    try {
      expect(markdownOf(editor)).toBe(body);
      const pos = editor.state.doc.resolve(0).posAtIndex(2) + 1;
      editor.view.dispatch(editor.state.tr.insertText("New", pos, pos + 4));
      expect(markdownOf(editor)).toBe("Same _word_\n\n<Thing />\n\nNew *word*");
      editor.commands.undo();
      expect(markdownOf(editor)).toBe(body);
    } finally { editor.destroy(); }
  });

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
  it.each(["[`ai.apiKeyEnv`](/x)", "**`_redirects` file**", "Size < 1KB", "`<>{}`"])(
    "preserves inline formatting when editing %s", value => {
      const editor = new Editor(visualOptions("Before " + value));
      try {
        expect(editor.state.doc.firstChild?.type.name).toBe("paragraph");
        editor.commands.insertContentAt({ from: 1, to: 7 }, "After");
        expect(markdownOf(editor)).toBe("After " + value);
      } finally { editor.destroy(); }
    },
  );

  it("blocks accidental deletion, including a selection across locked source", () => {
    const body = "Start\n\n<Thing />\n\nNext";
    const editor = new Editor(visualOptions(body));
    try {
      expect(editor.state.doc.child(1).type.name).toBe("locked");
      editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize + 2);
      editor.commands.keyboardShortcut("Backspace");
      expect(markdownOf(editor)).toBe(body);
      editor.commands.selectAll();
      editor.commands.deleteSelection();
      expect(markdownOf(editor)).toBe(body);
    } finally { editor.destroy(); }
  });

  it("refuses a lossy edit without resetting the live text", () => {
    const editor = new Editor(visualOptions("Hello"));
    try {
      editor.view.dispatch(editor.state.tr.insertText("{expression}", 6));
      expect(() => markdownOf(editor)).toThrow();
      expect(editor.state.doc.textContent).toBe("Hello{expression}");
      editor.commands.undo();
      expect(markdownOf(editor)).toBe("Hello");
    } finally { editor.destroy(); }
  });

  it("saves toolbar insertions for code, images and tables", () => {
    const editor = new Editor(visualOptions("Hello"));
    try {
      editor.commands.setTextSelection("Hello".length + 1);
      editor.commands.splitBlock();
      editor.commands.setCodeBlock({ language: "ts" });
      editor.view.dispatch(editor.state.tr.insertText("const x = 1;"));
      expect(markdownOf(editor)).toContain("```ts\nconst x = 1;");
      editor.commands.exitCode();
      editor.chain().setImage({ src: "https://example.test/x.png" }).createParagraphNear().run();
      expect(markdownOf(editor)).toContain("![](https://example.test/x.png)");
      editor.commands.insertTable({ rows: 3, cols: 3, withHeaderRow: true });
      expect(markdownOf(editor)).toContain("| --- | --- | --- |");
    } finally { editor.destroy(); }
  });

  it("keeps mixed gaps, duplicate paragraphs and nested MDX intact through edit and undo", () => {
    const body = [
      "import X from './x'", "", "export const n = 3", "", "Same _text_", "",
      "<X>\n\nNested\n\n</X>", "", "{n}", "", "Same *text*", "", "Edit here\n```js\nlet x = {};\n```",
    ].join("\r\n");
    const editor = new Editor(visualOptions(body));
    try {
      expect(editor.state.doc.content.content.map(node => node.type.name)).toEqual([
        "locked", "locked", "paragraph", "locked", "locked", "paragraph", "paragraph", "codeBlock",
      ]);
      const pos = editor.state.doc.resolve(0).posAtIndex(6) + 1;
      editor.view.dispatch(editor.state.tr.insertText("Change", pos, pos + 4));
      expect(markdownOf(editor)).toBe(body.replace("Edit", "Change"));
      editor.commands.undo();
      expect(markdownOf(editor)).toBe(body);
    } finally { editor.destroy(); }
  });

  it("can wrap a paragraph without changing its neighbors", () => {
    const editor = new Editor(visualOptions("Hello\n\n\n_Stay_"));
    try {
      editor.commands.toggleBlockquote();
      expect(markdownOf(editor)).toBe("> Hello\n\n\n_Stay_");
      editor.commands.undo();
      editor.commands.toggleBulletList();
      expect(markdownOf(editor)).toMatch(/^- Hello\n\n\n_Stay_$/);
    } finally { editor.destroy(); }
  });

  it("opens malformed MDX in Source", () => {
    expect(canEditVisually("First\n\n<Unclosed>\n\nLast")).toBe(false);
    expect(canEditVisually("First\n\n{broken")).toBe(false);
  });

  describe("v3 docs corpus", () => {
    const root = resolve(import.meta.dirname, "../../docs/pages/v3");
    const paths = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(p => /\.mdx?$/.test(p));
    it("covers at least 44 visual pages", () => expect(paths.length).toBeGreaterThanOrEqual(44));
    let visual = 0, editable = 0, locked = 0;
    it.each(paths)("round trips, edits and undoes %s", path => {
      const source = readFileSync(resolve(root, path), "utf8");
      const allowed = canEditVisually(source);
      if (!allowed) {
        expect(applyTextEdit(source, source.replace(/\r\n/g, "\n")), path).toBe(source);
      }
      expect(allowed, path).toBe(true);
      visual++;
      const { rawBody, joinRaw } = splitSource(source);
      const editor = new Editor(visualOptions(rawBody));
      try {
        expect(joinRaw(markdownOf(editor)), path).toBe(source);
        let position = -1;
        editor.state.doc.forEach((node, offset) => {
          if (node.type.name === "locked") locked++;
          else editable++;
          if (position < 0 && node.type.name === "paragraph" && /^[a-z]+\b/i.test(node.firstChild?.text ?? "")) {
            position = offset + 1;
          }
        });
        expect(position, path).toBeGreaterThan(0);
        const word = editor.state.doc.resolve(position).nodeAfter!.text!.match(/^[a-z]+/i)![0];
        editor.view.dispatch(editor.state.tr.insertText("Replacement", position, position + word.length));
        const changed = joinRaw(markdownOf(editor));
        const index = editor.state.doc.resolve(position).index(0);
        const range = parseBlocks(rawBody)[index].position!;
        const before = rawBody.slice(0, range.start.offset);
        const after = rawBody.slice(range.end.offset);
        const edited = splitSource(changed).rawBody;
        expect(edited.startsWith(before) && edited.endsWith(after), path).toBe(true);
        expect(edited.slice(before.length, edited.length - after.length), path).toContain("Replacement");
        expect(joinRaw(edited), path).toBe(changed);
        editor.commands.undo();
        expect(joinRaw(markdownOf(editor)), path).toBe(source);
      } finally { editor.destroy(); }
    }, 30000);

    afterAll(() => {
      console.log("v3 pages", { visual, source: paths.length - visual, editable, locked });
      if (visual === paths.length) expect(editable / (editable + locked)).toBeGreaterThan(0.8);
    });
  });
});
