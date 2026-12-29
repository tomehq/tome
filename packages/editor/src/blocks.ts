import { createDocument, type Editor, Node } from "@tiptap/core";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMdx from "remark-mdx";

const markdown = unified().use(remarkParse).use(remarkGfm);
const mdx = markdown().use(remarkMdx);
type Block = ReturnType<typeof markdown.parse>["children"][number];

export function parseBlocks(source: string) {
  // MDX groups a whole component, including any Markdown inside it. Plain
  // Markdown also allows literal comparisons like "< 1KB" and HTML comments.
  try {
    return mdx.parse(source).children;
  } catch (error) {
    const blocks = markdown.parse(source).children;
    if (blocks.some(needsMdx)) throw error;
    return blocks;
  }
}

function needsMdx(node: Block): boolean {
  if (node.type === "html") return /<[A-Z]|[{}]/.test(node.value) && !node.value.startsWith("<!--");
  if (node.type === "text") return /[{}]|^(import|export)\s|<[A-Za-z/]/m.test(node.value);
  return "children" in node && node.children.some(needsMdx);
}

function lockReason(node: Block): string | undefined {
  if (node.type === "html" || node.type.startsWith("mdx")) return "HTML and MDX are read-only here.";
  if (node.type === "code" && node.meta) return "This code block has extra settings.";
  if ("children" in node) {
    for (const child of node.children) {
      const reason = lockReason(child);
      if (reason) return reason;
    }
  }
}

// Positions and list spacing describe the spelling, not the contents. Keep
// everything else, including links, code metadata, list starts and alignment.
function meaning(block: Block) {
  return JSON.stringify(block, (key, value) =>
    key === "position" || key === "spread" || key === "estree" ? undefined :
    typeof value === "string" ? value.replace(/\r\n/g, "\n") : value);
}

function locks(doc: ProseNode) {
  const result: ProseNode[] = [];
  doc.forEach(node => { if (node.type.name === "locked") result.push(node); });
  return result;
}

export const Locked = Node.create({
  name: "locked",
  group: "block",
  atom: true,
  isolating: true,
  draggable: false,
  selectable: false,
  addAttributes: () => ({
    source: { default: "", rendered: false },
    reason: { default: "", rendered: false },
  }),
  addGlobalAttributes: () => [{
    types: ["paragraph", "heading", "blockquote", "bulletList", "orderedList", "table",
      "image", "horizontalRule", "codeBlock", "locked"],
    attributes: {
      // A split creates a new block. Undo restores the original attribute.
      origin: { default: null, rendered: false, keepOnSplit: false, parseHTML: () => null },
    },
  }],
  renderHTML({ node }) {
    return ["div", { class: "tome-locked", contenteditable: "false" },
      ["span", node.attrs.reason + " Edit it in Source mode."],
      ["pre", node.attrs.source]];
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      // Source mode is the explicit way to remove or move locked content.
      // Also guard multi-block selections, joins, paste and drag operations.
      filterTransaction(tr, state) {
        if (!tr.docChanged) return true;
        const before = locks(state.doc);
        const after = locks(tr.doc);
        return before.length === after.length && before.every((node, i) => node.eq(after[i]));
      },
    })];
  },
});

function readBlock(editor: Editor, text: string) {
  const html = editor.storage.markdown.parser.parse(text);
  const doc = createDocument(html, editor.schema, { preserveWhitespace: true });
  return doc.childCount === 1 ? doc.firstChild : null;
}

// Wrapping a paragraph in a quote or list moves its origin into a child.
// Origins guide source reuse and are never part of the Markdown itself.
function editorContent(node: ProseNode) {
  return JSON.stringify(node.toJSON(), (key, value) => key === "origin" ? undefined : value);
}

function writeBlock(editor: Editor, node: ProseNode): string {
  const doc = editor.schema.topNodeType.create(null, node);
  const text: string = editor.storage.markdown.serializer.serialize(doc).replace(/\n+$/, "");
  // Leave literal entities in code alone. The comparison form is safe only
  // when it parses to the exact same editor content.
  const literal = text.replace(/&lt;(?=\s)/g, "<");
  if (literal === text) return text;
  const parsed = readBlock(editor, text);
  return parsed && readBlock(editor, literal)?.eq(parsed) ? literal : text;
}

function openBlock(editor: Editor, block: Block, source: string, expected: string) {
  const reason = lockReason(block);
  if (!reason) {
    try {
      const node = readBlock(editor, source);
      if (node) {
        const roundTrip = parseBlocks(writeBlock(editor, node));
        if (roundTrip.length === 1 && meaning(roundTrip[0]) === expected) {
          return node;
        }
      }
    } catch {
      // A failure in one Tiptap conversion need not lock the rest of the page.
    }
  }
  return editor.schema.nodes.locked.create({
    source, reason: reason ?? "Visual editing could change this block.",
  });
}

export interface PreparedBody {
  body: string;
  tree: Block[];
  content: ReturnType<ProseNode["toJSON"]>;
}

export function openBlocks(editor: Editor, body: string, eol = body.match(/\r?\n/)?.[0] ?? "\n", prepared?: PreparedBody) {
  // Nodes belong to one schema. Rehydrate the checked document in the live editor.
  const ready = prepared?.body === body ? prepared : undefined;
  const checked = ready && editor.schema.nodeFromJSON(ready.content);
  const tree = ready?.tree ?? parseBlocks(body);
  const cache = new Map<string, { meaning: string; node: ProseNode }>();
  const blocks = tree.map((block, index) => {
    const start = block.position!.start.offset!;
    const end = block.position!.end.offset!;
    const source = body.slice(start, end);
    if (checked) return { start, end, source, node: checked.child(index) };
    // Identical spelling can still resolve differently (e.g. link references).
    const previous = cache.get(source);
    const value = meaning(block);
    const parsed = previous?.meaning === value ? previous.node : openBlock(editor, block, source, value);
    cache.set(source, { meaning: value, node: parsed });
    const node = parsed.type.create({ ...parsed.attrs, origin: index }, parsed.content, parsed.marks);
    return { start, end, source, node };
  });
  const doc = editor.schema.topNodeType.createAndFill(null, blocks.map(b => b.node))!;
  const editable = blocks.filter(b => b.node.type.name !== "locked").length;

  function checkBlock(node: ProseNode) {
    const text = writeBlock(editor, node);
    const parsed = readBlock(editor, text);
    if (!parsed || editorContent(node) !== editorContent(parsed)) {
      throw new Error("Markdown cannot preserve this edit.");
    }
    const standalone = parseBlocks(text);
    if (standalone.length !== 1 || lockReason(standalone[0])) {
      throw new Error("This block needs Source mode.");
    }
    return { text, block: standalone[0] };
  }

  // Give immediate feedback on possible MDX in the edited paragraph.
  // Other changes, including interactions between blocks, are checked at save.
  function checkInlineEdit(before: ProseNode, current: ProseNode) {
    const pos = before.content.findDiffStart(current.content);
    if (pos === null) return;
    const resolved = current.resolve(pos);
    if (resolved.depth !== 1) return;
    const node = resolved.parent;
    if (blocks[node.attrs.origin]?.node.eq(node)) return;
    if (node.type.name === "paragraph" && /[{}<]|^(import|export)\s/m.test(node.textContent)) {
      checkBlock(node);
    }
  }

  function save(current: ProseNode) {
    if (doc.eq(current)) return body;
    let output = body.slice(0, blocks[0]?.start ?? body.length);
    let previous: number | null = null;
    const expected: { start: number; end: number; block: Block }[] = [];
    current.forEach((node, _, index) => {
      const origin = node.attrs.origin;
      // Type changes can discard attributes without adding/removing a block.
      const range = origin ?? (current.childCount === blocks.length ? index : null);
      const original = blocks[range];
      if (index) {
        output += previous !== null && range === previous + 1
          ? body.slice(blocks[previous].end, original.start) : eol + eol;
      }
      previous = original ? range : null;
      const start = output.length;
      if (original?.node.eq(node)) {
        output += original.source;
        expected.push({ start, end: output.length, block: tree[range] });
        return;
      }
      if (node.type.name === "paragraph" && !node.content.size) return;
      const { text, block } = checkBlock(node);
      output += text.replace(/\n/g, eol);
      expected.push({ start, end: output.length, block });
    });
    if (blocks.length) output += body.slice(blocks[blocks.length - 1].end);

    // Check boundaries in context too. A new list, definition, or fence
    // must not absorb or reinterpret an adjacent untouched block.
    const saved = parseBlocks(output);
    if (saved.length !== expected.length || saved.some((block, i) => {
      const { start, end, block: intended } = expected[i];
      return block.position!.start.offset! !== start || block.position!.end.offset! !== end ||
        meaning(block) !== meaning(intended);
    })) throw new Error("This edit would change the page structure.");
    return output;
  }
  return { doc, blocks, tree, editable, save, checkInlineEdit };
}
