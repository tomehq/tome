import type { Root, RootContent } from "hast";
import { chatSectionSize, defaultChatBudget, type ChatIndex } from "./chat.js";
import type { TomeConfig } from "./config.js";
import type { PageRoute } from "./routes.js";
import { componentContent } from "./mdx-text.js";

// Aim for four passages per context. Keep larger blocks whole if they fit on their own.
const targetLength = defaultChatBudget / 4;

interface Passage {
  heading: string;
  anchor: string;
  text: string;
  rows?: string[];
}

function* splitPassage({ text, rows }: Passage, limit: number) {
  if (text.length <= limit) {
    yield text;
    return;
  }
  if (limit < 2) throw new Error("Chat section metadata leaves no room for text");

  // Leave room after the header for a newline and at least one Unicode character.
  const header = rows && rows[0].length + 3 <= limit ? rows[0] + "\n" : "";
  const lines = rows ? rows.slice(header ? 1 : 0) : text.split("\n");
  const capacity = limit - header.length;
  const target = Math.min(targetLength, capacity);
  let part: string | undefined;
  for (let line of lines) {
    if (part !== undefined && part.length + 1 + line.length > target) {
      yield header + part;
      part = undefined;
    }
    // A single minified line or table row can exceed the entire budget.
    while (line.length > capacity) {
      const end = /[\uD800-\uDBFF]/.test(line[capacity - 1]) ? capacity - 1 : capacity;
      yield header + line.slice(0, end);
      line = line.slice(end);
    }
    part = part === undefined ? line : part + "\n" + line;
  }
  if (part !== undefined) yield header + part;
}

export function pageScope(route: PageRoute, config: TomeConfig) {
  const [sourceLocale] = route.filePath.split("/");
  const defaultLocale = config.i18n?.defaultLocale;
  // A locale fallback aliases the original file. Don't tag its text as a translation.
  const fallback = !!route.locale && sourceLocale === defaultLocale && route.locale !== sourceLocale;
  return {
    version: route.version ?? config.versioning?.current,
    locale: route.locale ?? defaultLocale,
    fallback,
  };
}

export function buildChatIndex(
  config: TomeConfig,
  siteUrl: string,
  routes: PageRoute[],
  passages: Map<string, Passage[]>,
): ChatIndex {
  const index: ChatIndex = {
    currentVersion: config.versioning?.current,
    defaultLocale: config.i18n?.defaultLocale,
    sections: [],
  };
  for (const route of routes) {
    const { version, locale, fallback } = pageScope(route, config);
    if (fallback) continue;
    for (const passage of passages.get(route.absolutePath) ?? []) {
      const { heading, anchor } = passage;
      const section = {
        title: route.frontmatter.title,
        heading,
        url: siteUrl + route.urlPath + (anchor ? "#" + anchor : ""),
        text: "",
        version,
        locale,
      };
      const limit = defaultChatBudget - chatSectionSize(section);
      for (const text of splitPassage(passage, limit)) index.sections.push({ ...section, text });
    }
  }
  return index;
}

/** Read the tree after rehype-slug. Ignore executable MDX and HTML. */
export function collectPassages(tree: Root): Passage[] {
  const passages: Passage[] = [];
  let heading = "";
  let anchor = "";
  let text = "";

  function flush() {
    if (text) passages.push({ heading, anchor, text });
    text = "";
  }

  function append(block: string) {
    if (!block.trim()) return;
    if (text.length + 2 + block.length > targetLength) flush();
    text = text ? text + "\n\n" + block : block;
  }

  function read(node: RootContent): string {
    if (node.type === "text") return node.value;
    if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
      if (node.name === "script" || node.name === "style") return "";
      const labels = componentContent(node).map(part => part.text);
      if (node.type === "mdxJsxTextElement") return [...labels, ...node.children.map(read)].join(" ");
      labels.forEach(append);
      node.children.forEach(visitBlock);
      return "";
    }
    if (node.type !== "element") return "";
    const tag = node.tagName;
    if (tag === "script" || tag === "style") return "";
    if (tag === "img") return String(node.properties.alt ?? "");
    if (tag === "br") return "\n";
    if (tag === "blockquote" || tag === "ul" || tag === "ol") {
      node.children.forEach(visitBlock);
      return "";
    }
    if (tag === "table") {
      const rows = node.children.flatMap(child =>
        child.type === "element" && (child.tagName === "thead" || child.tagName === "tbody")
          ? child.children : [child]
      ).map(read).filter(row => row.trim());
      const table = rows.join("\n");
      if (table.length <= targetLength) return table;
      flush();
      passages.push({ heading, anchor, text: table, rows });
      return "";
    }
    if (tag === "tr") {
      return node.children.map(read).filter(cell => cell.trim()).join(" | ");
    }
    const content = node.children.map(read).join("");
    if (/^h[1-6]$/.test(tag)) {
      flush();
      heading = content.trim();
      anchor = String(node.properties.id ?? "");
      return "";
    }
    return content;
  }

  function visitBlock(node: RootContent) {
    const value = read(node);
    append(node.type === "element" && node.tagName === "pre" ? value.trimEnd() : value.trim());
  }

  tree.children.forEach(visitBlock);
  flush();
  return passages;
}
