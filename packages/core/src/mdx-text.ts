import { visit as visitJs, type Visitor } from "estree-util-visit";
import { visit } from "unist-util-visit";
import type { Nodes } from "mdast";
import type { Root, RootContent } from "hast";
import remarkRehype from "remark-rehype";
import rehypeSlug from "rehype-slug";
import remarkMdx from "remark-mdx";
import { createRemarkParser } from "./markdown.js";

// Standalone checks and sites with no page imports have no Rollup tree.
export const mdxParser = createRemarkParser()
  .use(remarkMdx)
  .use(remarkRehype, {
    passThrough: ["mdxJsxFlowElement", "mdxJsxTextElement", "mdxFlowExpression", "mdxTextExpression", "mdxjsEsm"],
  })
  .use(rehypeSlug);

// Check the author's expressions before Vite can resolve files or expand globs.
export function checkRemoteMdx(source: string, file: string) {
  function check(tree?: ExpressionNode | null) {
    if (!tree) return;
    visitJs(tree, node => {
      if (node.type === "ImportDeclaration" || node.type === "ImportExpression" ||
          node.type === "ExportAllDeclaration" || (node.type === "ExportNamedDeclaration" && node.source) ||
          (node.type === "MetaProperty" && node.meta.name === "import") ||
          (node.type === "Identifier" && node.name === "require")) {
        throw new Error(`Remote MDX page ${file} cannot import files. Use built-in components instead.`);
      }
    });
  }

  visit(mdxParser.parse(source), node => {
    if (node.type === "mdxjsEsm" || node.type === "mdxFlowExpression" || node.type === "mdxTextExpression") {
      check(node.data?.estree);
    } else if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
      for (const attr of node.attributes) {
        if (attr.type === "mdxJsxExpressionAttribute") check(attr.data?.estree);
        else if (attr.value && typeof attr.value !== "string") check(attr.value.data?.estree);
      }
    }
  });
}

type JsxElement = Extract<Nodes | RootContent, { type: "mdxJsxFlowElement" | "mdxJsxTextElement" }>;
type ExpressionNode = Parameters<Visitor>[0];
type Content = { markdown: string; text: string };

function plain(text: string): Content {
  return { markdown: text, text };
}

function join(parts: Content[], separator = "\n\n"): Content {
  const combine = (key: keyof Content) => parts.map(part => part[key]).filter(Boolean).join(separator);
  return { markdown: combine("markdown"), text: combine("text") };
}

function arrayProp(node: JsxElement, name: string) {
  const attr = node.attributes.find(a => a.type === "mdxJsxAttribute" && a.name === name);
  if (attr?.type !== "mdxJsxAttribute" || !attr.value || typeof attr.value === "string") return [];
  const statement = attr.value.data?.estree?.body[0];
  if (statement?.type !== "ExpressionStatement" || statement.expression.type !== "ArrayExpression") return [];
  return statement.expression.elements;
}

function literal(node: ExpressionNode | null) {
  if (node?.type === "TemplateLiteral" && !node.expressions.length) return node.quasis[0].value.cooked;
  if (node?.type !== "Literal") return;
  const { value } = node;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
}

function literalFields(node: ExpressionNode | null) {
  const fields: Record<string, string | number | boolean> = Object.create(null);
  if (node?.type !== "ObjectExpression") return fields;
  for (const prop of node.properties) {
    if (prop.type !== "Property" || prop.computed || prop.kind !== "init") continue;
    const key = prop.key.type === "Identifier" ? prop.key.name : literal(prop.key);
    const value = literal(prop.value);
    if (typeof key === "string" && value != null) fields[key] = value;
  }
  return fields;
}

function typeFields(node: JsxElement): Content {
  const rows = arrayProp(node, "fields").map(item => {
    const { name, type, required, default: fallback, description } = literalFields(item);
    return [
      name, type, required === true ? "required" : undefined,
      fallback != null ? `default ${fallback}` : undefined, description,
    ].filter(value => value != null && value !== "").join(" — ").replace(/[\r\n]+/g, " ");
  }).filter(Boolean);
  return { markdown: rows.map(row => `- ${row}`).join("\n"), text: rows.join("\n") };
}

function codeSamples(node: JsxElement): Content {
  return join(arrayProp(node, "samples").map(item => {
    const { label, language, code } = literalFields(item);
    const title = plain(String(label ?? ""));
    if (typeof code !== "string") return title;
    const lang = typeof language === "string" && !/[`\r\n]/.test(language) ? language : "";
    let fence = "```";
    for (const run of code.match(/`+/g) ?? []) {
      if (run.length >= fence.length) fence = run + "`";
    }
    return join([title, { markdown: `${fence}${lang}\n${code}\n${fence}`, text: code }]);
  }));
}

// Remark groups adjacent one-line JSX children (e.g. <div>...</div>) in one paragraph.
function tabChildren(node: Extract<Nodes, { type: "mdxJsxFlowElement" | "mdxJsxTextElement" }>) {
  const tabs: Nodes[] = [];
  for (const child of node.children) {
    if (child.type === "mdxFlowExpression" && !child.data?.estree?.body.length) continue;
    if (child.type === "paragraph" && child.children.every(c =>
      c.type === "mdxJsxTextElement" || (c.type === "text" && !c.value.trim())
    )) {
      tabs.push(...child.children.filter(c => c.type === "mdxJsxTextElement"));
    } else {
      tabs.push(child);
    }
  }
  return tabs;
}

function componentLabels(node: JsxElement) {
  const { name } = node;
  if (!name || name[0] !== name[0].toUpperCase()) return [];
  const visible = ["title", "label", "description"];
  if (name === "PackageManager") visible.push("command");
  if (["FileTree.File", "FileTree.Folder", "TypeTable"].includes(name)) visible.push("name");

  const labels: string[] = [];
  for (const attr of node.attributes) {
    if (attr.type === "mdxJsxAttribute" && typeof attr.value === "string" && visible.includes(attr.name)) {
      labels.push(attr.value);
    }
  }
  return labels;
}

export function componentContent(node: JsxElement) {
  const parts = componentLabels(node).map(plain);
  if (node.name === "TypeTable") parts.push(typeFields(node));
  if (node.name === "CodeSamples") parts.push(codeSamples(node));
  return parts;
}

/** Read static MDX content without compiling or running page code. */
export function extractMdxText(source: string, onTree?: (tree: Root) => void) {
  // Remark offsets start after the optional byte-order mark.
  if (source.startsWith("\uFEFF")) source = source.slice(1);
  const headings: string[] = [];
  let title: string | undefined;
  const empty = plain("");

  // On continuation lines list markers become spaces and quote markers repeat.
  function marginOf(node: Nodes) {
    if (!node.position) return "";
    const { column, offset } = node.position.start;
    return source.slice(offset! - column + 1, offset).replace(/[^> \t]/g, " ");
  }

  // A source range starts at the first token, but includes the outer margin
  // on subsequent lines. JSX children already return self-contained blocks.
  function readBlock(node: Nodes): Content {
    const result = read(node);
    if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") return result;
    const margin = marginOf(node);
    if (!margin) return result;
    const markdown = result.markdown.replace(/\n([ \t>]*)/g, (_, prefix: string) => {
      let i = 0;
      while (i < margin.length && prefix[i] === margin[i]) i++;
      return "\n" + prefix.slice(i);
    });
    return { markdown, text: result.text };
  }

  function read(node: Nodes): Content {
    switch (node.type) {
      case "yaml":
      case "mdxjsEsm":
      case "mdxFlowExpression":
      case "mdxTextExpression":
        return empty;
      case "root":
        return join(node.children.map(readBlock));
      case "mdxJsxFlowElement":
      case "mdxJsxTextElement": {
        const { name } = node;
        if (name === "script" || name === "style") return empty;
        if (name === "br") return { markdown: "  \n", text: "\n" };
        const parts = componentContent(node);
        if (name === "Tabs") {
          const items = arrayProp(node, "items");
          tabChildren(node).forEach((child, index) => {
            parts.push(plain(String(literal(items[index]) ?? "")), readBlock(child));
          });
          return join(parts);
        }
        if (node.type === "mdxJsxTextElement") {
          return join([...parts, join(node.children.map(read), "")], " ");
        }
        return join([...parts, ...node.children.map(readBlock)]);
      }
    }

    // Preserve Markdown punctuation between children (list markers, table
    // delimiters, links, etc.) while replacing any nested MDX with its text.
    // GFM generates positionless text and links for bracketed bare URLs.
    if (!node.position) {
      if (node.type === "text") return plain(node.value);
      return "children" in node ? join(node.children.map(read), "") : empty;
    }
    let cursor = node.position.start.offset!;
    const end = node.position!.end.offset!;
    if (!("children" in node)) {
      let text = "";
      if (node.type === "text" || node.type === "code" || node.type === "inlineCode") text = node.value;
      if (node.type === "break") text = "\n";
      if (node.type === "image" || node.type === "imageReference") text = node.alt ?? "";
      return { markdown: source.slice(cursor, end), text };
    }
    let markdown = "";
    const parts = node.children.map(child => {
      const result = read(child);
      if (!child.position) return result.text;
      markdown += source.slice(cursor, child.position.start.offset);
      // Restore the enclosing list or quote around the expanded component.
      if (child.type === "mdxJsxFlowElement") {
        const margin = marginOf(child);
        markdown += result.markdown.replace(margin.includes(">") ? /\n/g : /\n(?=.)/g, "\n" + margin);
      } else {
        markdown += result.markdown;
      }
      cursor = child.position!.end.offset!;
      return result.text;
    });
    markdown += source.slice(cursor, end);
    const inline = ["paragraph", "heading", "strong", "emphasis", "delete", "link", "linkReference", "tableCell"].includes(node.type);
    const text = parts.filter(Boolean).join(inline ? "" : "\n");
    if (node.type === "heading") {
      if (!text.trim()) return empty;
      if (node.depth === 1) title ??= text.trim();
      if (node.depth >= 2 && node.depth <= 4) headings.push(text.trim());
    }
    return { markdown, text };
  }

  const tree = mdxParser.parse(source);
  const { markdown, text } = read(tree);
  if (onTree) onTree(mdxParser.runSync(tree));
  return { markdown: markdown.trim(), text: text.trim(), headings, title };
}

/** Use the same heading IDs as the MDX renderer, including punctuation and duplicate suffixes. */
export function mdxHeadings(source: string) {
  const tree = mdxParser.runSync(mdxParser.parse(source));
  const headings: { depth: number; id: string; text: string }[] = [];

  function text(node: RootContent): string {
    if (node.type === "text") return node.value;
    return "children" in node ? node.children.map(text).join("") : "";
  }

  function walk(node: RootContent) {
    // Headings in a closed tab or accordion aren't scroll targets.
    if (node.type === "mdxJsxFlowElement" && ["Tab", "Accordion"].includes(node.name ?? "")) return;
    if (node.type === "element" && /^h[234]$/.test(node.tagName) && typeof node.properties.id === "string") {
      headings.push({ depth: Number(node.tagName[1]), id: node.properties.id, text: text(node) });
    } else if ("children" in node) node.children.forEach(walk);
  }
  tree.children.forEach(walk);
  return headings;
}
