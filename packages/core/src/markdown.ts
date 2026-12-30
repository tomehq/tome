import { setImmediate } from "node:timers/promises";
import { unified } from "unified";
import type { ElementContent, Root } from "hast";
import { visit, SKIP } from "unist-util-visit";
import rehypeRaw from "rehype-raw";
import { toHtml } from "hast-util-to-html";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkFrontmatter from "remark-frontmatter";
import remarkRehype from "remark-rehype";
import rehypeSlug from "rehype-slug";
import rehypeAutolinkHeadings from "rehype-autolink-headings";
import rehypeStringify from "rehype-stringify";
import { readFrontmatter } from "./frontmatter.js";
import {
  bundledLanguages, createHighlighter, isSpecialLang,
  type BundledLanguage, type Highlighter, type SpecialLanguage,
} from "shiki";
import { z } from "zod";
import DOMPurify, { type UponSanitizeAttributeHook } from "isomorphic-dompurify";

// ── HTML SANITIZATION ────────────────────────────────────
// Whitelist safe tags/attrs while blocking script injection, event handlers, etc.
const SANITIZE_CONFIG = {
  // Allow all standard HTML + Shiki output + heading anchors
  ALLOWED_TAGS: [
    // Block-level
    "h1", "h2", "h3", "h4", "h5", "h6", "p", "div", "section", "article",
    "blockquote", "pre", "code", "ul", "ol", "li", "dl", "dt", "dd",
    "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption",
    "hr", "br", "figure", "figcaption", "details", "summary",
    // Inline
    "a", "span", "strong", "em", "b", "i", "u", "s", "del", "ins",
    "sub", "sup", "small", "mark", "abbr", "kbd", "var", "samp",
    // Media (src validated by DOMPurify)
    "img", "picture", "source", "video", "audio",
    // Shiki output
    "style",
  ],
  ALLOWED_ATTR: [
    // Standard
    "id", "class", "className", "href", "src", "alt", "title", "target",
    "rel", "width", "height", "loading", "decoding",
    // Table
    "colspan", "rowspan", "scope",
    // Heading anchors
    "aria-hidden", "tabindex",
    // Shiki inline styles
    "style",
    // Data attributes (used by components)
    "data-*",
    // Media
    "controls", "autoplay", "loop", "muted", "poster", "type",
  ],
  // Block all event handlers (onclick, onerror, onload, etc.)
  FORBID_ATTR: ["onerror", "onload", "onclick", "onmouseover", "onfocus", "onblur"],
  // Block dangerous tags entirely
  FORBID_TAGS: ["script", "iframe", "object", "embed", "form", "input", "textarea", "select", "button"],
  // Allow data: URIs for images only, block javascript: URIs everywhere
  ALLOW_DATA_ATTR: true,
  ADD_URI_SAFE_ATTR: ["style"],
};

// DOMPurify drops ids that match a document or form property, such as "title" or
// "name". A heading can't shadow those, and links to it need the id.
const keepHeadingId: UponSanitizeAttributeHook = (node, attribute) => {
  const { nodeName } = node as typeof node & { nodeName: string };
  if (attribute.attrName === "id" && /^H[1-6]$/.test(nodeName)) attribute.forceKeepAttr = true;
};

export function sanitizeHtml(html: string): string {
  // Plugins can share this DOMPurify instance, so leave it as it was.
  DOMPurify.addHook("uponSanitizeAttribute", keepHeadingId);
  try {
    return DOMPurify.sanitize(html, SANITIZE_CONFIG) as string;
  } finally {
    DOMPurify.removeHook("uponSanitizeAttribute", keepHeadingId);
  }
}

// ── FRONTMATTER SCHEMA (TOM-10) ───────────────────────────
const FrontmatterSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  icon: z.string().optional(),
  sidebarTitle: z.string().optional(),
  hidden: z.boolean().default(false),
  tags: z.array(z.string()).optional(),
  toc: z.boolean().default(true),
  lastUpdated: z.string().optional(),
  type: z.enum(["page", "changelog"]).optional(),
  ogImage: z.string().optional(),
  redirect_from: z.array(z.string()).optional(),
  draft: z.boolean().default(false),
  access: z.enum(["viewer", "editor", "admin", "owner"]).optional(),
  badge: z.union([
    z.string(),
    z.object({
      text: z.string(),
      variant: z.enum(["info", "success", "warning", "danger", "default"]).optional(),
    }),
  ]).optional(),
});

export type PageFrontmatter = {
  title: string;
  description?: string;
  icon?: string;
  sidebarTitle?: string;
  hidden?: boolean;
  tags?: string[];
  toc?: boolean;
  lastUpdated?: string;
  type?: "page" | "changelog";
  ogImage?: string;
  redirect_from?: string[];
  badge?: string | { text: string; variant?: "info" | "success" | "warning" | "danger" | "default" };
  draft?: boolean;
  access?: "viewer" | "editor" | "admin" | "owner";
};

function validateFrontmatter(
  raw: Record<string, unknown>,
  filePath?: string
): z.infer<typeof FrontmatterSchema> {
  const result = FrontmatterSchema.safeParse(raw);
  if (!result.success) {
    const loc = filePath ? ` in ${filePath}` : "";
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");
    console.warn(`[tome] Frontmatter validation warning${loc}:\n${issues}`);
  }
  // Return with defaults applied (coerce booleans etc.)
  return FrontmatterSchema.catch({
    hidden: false,
    toc: true,
    draft: false,
  }).parse(raw);
}

export interface ProcessedPage {
  frontmatter: PageFrontmatter;
  html: string;
  headings: Array<{ depth: number; text: string; id: string }>;
  raw: string;
}

// ── SHIKI HIGHLIGHTERS ──────────────────────────────────
const themes = { dark: "github-dark", light: "github-light" };
let highlighterPromise: Promise<Highlighter> | null = null;

function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighter({
      themes: Object.values(themes),
      langs: [
        "javascript", "typescript", "jsx", "tsx", "bash", "shell",
        "json", "yaml", "markdown", "css", "html", "python",
        "go", "rust", "java", "ruby", "php", "sql", "graphql",
        "docker", "toml", "diff", "text",
      ],
    });
  }
  return highlighterPromise;
}

// ── SAFE HTML TAG STRIPPING ──────────────────────────────
// Loop until stable to prevent incomplete removal when tags nest
// (e.g. <scr<b>ipt> → <script> after one pass)
function stripHtmlTags(html: string): string {
  let text = html;
  let prev;
  do { prev = text; text = text.replace(/<[^>]+>/g, ""); } while (text !== prev);
  return text;
}

// ── HEADING EXTRACTION ───────────────────────────────────
function extractHeadings(html: string): Array<{ depth: number; text: string; id: string }> {
  const headings: Array<{ depth: number; text: string; id: string }> = [];
  const regex = /<h([2-4])\s+id="([^"]*)"[^>]*>(.*?)<\/h[2-4]>/gi;
  let match;
  while ((match = regex.exec(html)) !== null) {
    const text = stripHtmlTags(match[3]).trim();
    headings.push({
      depth: parseInt(match[1]),
      text,
      id: match[2],
    });
  }
  return headings;
}

// ── CODE META PARSING ─────────────────────────────────────
export interface CodeMeta {
  lang: string;
  title?: string;
  highlightLines?: number[];
  showLineNumbers?: boolean;
  diffEnabled?: boolean;
  highlightWords?: string[];
  twoslash?: boolean;
}

export function parseCodeMeta(info: string): CodeMeta {
  const meta: CodeMeta = { lang: "text" };

  if (!info || !info.trim()) return meta;

  let remaining = info.trim();

  // Extract language (first word)
  const langMatch = remaining.match(/^([^\s{]+)/);
  if (langMatch) {
    meta.lang = langMatch[1].toLowerCase();
    remaining = remaining.slice(langMatch[0].length).trim();
  }

  // Extract title="..." or filename="..."
  const titleMatch = remaining.match(/(?:title|filename)="([^"]+)"/);
  if (titleMatch) {
    meta.title = titleMatch[1];
    remaining = remaining.replace(titleMatch[0], "").trim();
  }

  // Extract line highlight ranges {1,3-5}
  const lineMatch = remaining.match(/\{([\d,\s-]+)\}/);
  if (lineMatch) {
    const lines: number[] = [];
    const parts = lineMatch[1].split(",");
    for (const part of parts) {
      const trimmed = part.trim();
      const rangeMatch = trimmed.match(/^(\d+)-(\d+)$/);
      if (rangeMatch) {
        const start = parseInt(rangeMatch[1]);
        const end = parseInt(rangeMatch[2]);
        for (let i = start; i <= end; i++) lines.push(i);
      } else {
        const num = parseInt(trimmed);
        if (!isNaN(num)) lines.push(num);
      }
    }
    if (lines.length > 0) meta.highlightLines = lines;
    remaining = remaining.replace(lineMatch[0], "").trim();
  }

  // Extract showLineNumbers or lineNumbers
  if (/\b(?:showLineNumbers|lineNumbers)\b/.test(remaining)) {
    meta.showLineNumbers = true;
    remaining = remaining.replace(/\b(?:showLineNumbers|lineNumbers)\b/, "").trim();
  }

  // Detect twoslash flag
  if (/\btwoslash\b/.test(remaining)) {
    meta.twoslash = true;
    remaining = remaining.replace(/\btwoslash\b/, "").trim();
  }

  // Extract word highlight patterns /word/
  const wordMatches = [...remaining.matchAll(/\/([^/]+)\//g)];
  if (wordMatches.length > 0) {
    meta.highlightWords = wordMatches.map((m) => m[1]);
  }

  // Detect diff language
  if (meta.lang === "diff") {
    meta.diffEnabled = true;
  }

  return meta;
}

// ── CODE BLOCK ENHANCEMENT ───────────────────────────────
export function enhanceCodeBlock(html: string, meta: CodeMeta): string {
  let result = html;

  // Process inline diff markers: // [!code ++] and // [!code --]
  // Must happen before line highlighting since it modifies line content
  // Note: Shiki splits the marker across multiple spans, so we check the
  // stripped text content of the entire line for the marker pattern.
  result = result.replace(
    /<span class="line">((?:<span[^>]*>[^<]*<\/span>|[^<])*)<\/span>/g,
    (match, inner: string) => {
      const textContent = stripHtmlTags(inner);
      if (textContent.includes("[!code ++]")) {
        // Remove the marker — may be plain text or across Shiki spans
        let cleaned = inner
          .replace(/<span[^>]*>[^<]*\[!code \+\+\][^<]*<\/span>/g, "")  // Shiki span containing marker
          .replace(/\s*\/\/\s*\[!code \+\+\]/g, "")  // Plain text marker
          .replace(/\s*#\s*\[!code \+\+\]/g, "")  // Hash comment marker
          .replace(/<span[^>]*>\s*\/\/\s*<\/span>\s*$/g, "");  // Trailing // span
        return `<span class="line tome-line-added">${cleaned}</span>`;
      }
      if (textContent.includes("[!code --]")) {
        let cleaned = inner
          .replace(/<span[^>]*>[^<]*\[!code --\][^<]*<\/span>/g, "")
          .replace(/\s*\/\/\s*\[!code --\]/g, "")
          .replace(/\s*#\s*\[!code --\]/g, "")
          .replace(/<span[^>]*>\s*\/\/\s*<\/span>\s*$/g, "");
        return `<span class="line tome-line-removed">${cleaned}</span>`;
      }
      return match;
    }
  );

  // Process diff language lines (+ and - prefixes)
  if (meta.diffEnabled) {
    let lineIndex = 0;
    result = result.replace(
      /<span class="line">((?:<span[^>]*>[^<]*<\/span>|[^<])*)<\/span>/g,
      (match, inner: string) => {
        lineIndex++;
        const text = stripHtmlTags(inner);
        if (text.startsWith("+")) {
          return `<span class="line tome-line-added">${inner}</span>`;
        }
        if (text.startsWith("-")) {
          return `<span class="line tome-line-removed">${inner}</span>`;
        }
        return match;
      }
    );
  }

  // Apply line highlighting
  if (meta.highlightLines && meta.highlightLines.length > 0) {
    let lineIndex = 0;
    result = result.replace(
      /<span class="line/g,
      (match) => {
        lineIndex++;
        if (meta.highlightLines!.includes(lineIndex)) {
          return `<span class="line tome-line-highlight`;
        }
        return match;
      }
    );
  }

  // Add data-line-numbers attribute for CSS counter-based line numbers
  if (meta.showLineNumbers) {
    result = result.replace(/<pre /, '<pre data-line-numbers ');
    // Handle case where <pre> has no attributes
    result = result.replace(/<pre>/, '<pre data-line-numbers>');
  }

  // Word highlighting: wrap matching text in highlight spans
  if (meta.highlightWords && meta.highlightWords.length > 0) {
    for (const word of meta.highlightWords) {
      // Escape regex special chars in the word
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // Only match text content inside spans, not HTML tags/attributes
      result = result.replace(
        /(<span[^>]*>)([^<]*)/g,
        (match, tag: string, text: string) => {
          if (!text.includes(word)) return match;
          const highlighted = text.replace(
            new RegExp(escaped, "g"),
            () => `<span class="tome-word-highlight">${word}</span>`
          );
          return tag + highlighted;
        }
      );
    }
  }

  // Wrap in container with title header if title exists
  if (meta.title) {
    const title = toHtml({ type: "text", value: meta.title });
    result = `<div class="tome-code-block-wrapper"><div class="tome-code-title">${title}</div>${result}</div>`;
  }

  return result;
}

// ── EXTRACT CODE FENCE META FROM MARKDOWN ────────────────
// Public helper for callers that inspect fence metadata without parsing a document.
export function extractCodeFenceMetas(source: string): string[] {
  return Array.from(source.matchAll(/^```(?=[^`\s{])(.+)$/gm), ([, info]) => info.replace(/^[^\s{]+/, "").trim());
}

// ── TWOSLASH TRANSFORMER (lazy-loaded) ───────────────────
type TwoslashFactory = typeof import("@shikijs/twoslash").transformerTwoslash;
let twoslashTransformerPromise: Promise<TwoslashFactory | null> | null = null;

function getTwoslashTransformer() {
  if (!twoslashTransformerPromise) {
    twoslashTransformerPromise = import("@shikijs/twoslash")
      .then((mod) => mod.transformerTwoslash)
      .catch(() => {
        console.warn("[tome] @shikijs/twoslash not available — twoslash annotations will be skipped.");
        return null;
      });
  }
  return twoslashTransformerPromise;
}

// ── CODE BLOCK TRANSFORM ─────────────────────────────────
// Shiki can change existing grammars when it loads an embedded language.
// Keep the common set fixed and cache other grammars separately by loader.
type LanguageLoader = (typeof bundledLanguages)[BundledLanguage];
const extraHighlighters = new Map<LanguageLoader, Promise<Highlighter>>();

function isBundledLanguage(lang: string): lang is BundledLanguage {
  return Object.hasOwn(bundledLanguages, lang);
}

function highlighterFor(common: Highlighter, lang: BundledLanguage | SpecialLanguage) {
  if (isSpecialLang(lang) || common.getLoadedLanguages().includes(lang)) return common;

  const load = bundledLanguages[lang];
  let highlighter = extraHighlighters.get(load);
  if (!highlighter) {
    highlighter = createHighlighter({ themes: Object.values(themes), langs: [load], warnings: false });
    extraHighlighters.set(load, highlighter);
  }
  return highlighter;
}

function firstTwoslashError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  // Twoslash puts compiler diagnostics after a generic heading and setup instructions.
  return message.match(/^\s*\[\d+\].+$/m)?.[0].trim() ?? message.trim().split("\n")[0];
}

async function renderCodeBlock(common: Highlighter, meta: CodeMeta, code: string, location: string) {
  const source = code.replace(/^\s*\n/, "").trimEnd();
  if (meta.lang === "mermaid" || meta.lang === "math") {
    const encoded = Buffer.from(source).toString("base64");
    return meta.lang === "mermaid"
      ? `<div class="tome-mermaid" data-mermaid="${encoded}"></div>`
      : `<div class="tome-math tome-math-block" data-math="${encoded}"></div>`;
  }

  const language = meta.lang === "shell-session" ? "shellsession" : meta.lang;
  const lang = isSpecialLang(language) || isBundledLanguage(language) ? language : "text";
  const highlighter = await highlighterFor(common, lang);
  const twoslash = meta.twoslash ? await getTwoslashTransformer() : null;
  let html: string | undefined;
  if (twoslash) {
    try {
      html = highlighter.codeToHtml(source, { lang, themes, transformers: [twoslash()] });
    } catch (error) {
      console.warn(`[tome] ${location} Twoslash skipped: ${firstTwoslashError(error)}`);
    }
  }
  return enhanceCodeBlock(html ?? highlighter.codeToHtml(source, { lang, themes }), meta);
}

const parseFragment = unified().use(rehypeRaw);

function mdxCodeElement(html: string): ElementContent {
  // Use a literal so even code containing JSX or template strings stays data.
  const property = {
    type: "Property",
    kind: "init",
    computed: false,
    method: false,
    shorthand: false,
    key: { type: "Identifier", name: "__html" },
    value: { type: "Literal", value: html },
  } as const;
  const statement = {
    type: "ExpressionStatement" as const,
    expression: { type: "ObjectExpression" as const, properties: [property] },
  };
  return {
    type: "mdxJsxFlowElement",
    name: "code",
    attributes: [{
      type: "mdxJsxAttribute",
      name: "dangerouslySetInnerHTML",
      value: {
        type: "mdxJsxAttributeValueExpression",
        value: "",
        data: { estree: { type: "Program", sourceType: "module", body: [statement] } },
      },
    }],
    children: [],
  };
}

function mdxCodeBlock(html: string, label?: string) {
  // Parse only the wrapper. Match through the last closing tag because
  // Twoslash hints can contain nested code elements.
  let tokens: string | undefined;
  const wrapper = sanitizeHtml(html).replace(/<code>(.*)<\/code>/s, (_, inner: string) => {
    tokens = inner;
    return "";
  });
  const fragment = parseFragment.runSync({
    type: "root", children: [{ type: "raw", value: wrapper }],
  });
  const block = fragment.children[0];
  if (block?.type !== "element") throw new Error("Expected a rendered code block");
  if (label) block.properties.dataCodeLabel = label;

  // Keep pre overridable and its copy button outside the HTML React replaces.
  visit(block, "element", pre => {
    if (pre.tagName !== "pre") return;
    if (tokens === undefined) throw new Error("Expected Shiki to render a code element");
    pre.children = [mdxCodeElement(tokens)];
    return SKIP;
  });
  return block;
}

export function rehypeCodeBlocks(format: "markdown" | "mdx", lineOffset = 0) {
  return async (tree: Root, file: { path?: string }) => {
    const common = await getHighlighter();
    // Vite can transform many MDX pages in one tick. Give jsdom a chance to
    // release the previous page's DOM before sanitizing the next one.
    if (format === "mdx") await setImmediate();
    const pending: Promise<void>[] = [];

    visit(tree, "element", (pre, index, parent) => {
      if (pre.tagName !== "pre" || pre.children.length !== 1 || !parent || index === undefined) return;
      const code = pre.children[0];
      if (code.type !== "element" || code.tagName !== "code") return;
      const text = code.children[0];
      if (code.children.length > 1 || (text && text.type !== "text")) return;

      const classes = code.properties.className;
      if (!Array.isArray(classes)) return;
      const language = classes.find(c => typeof c === "string" && c.startsWith("language-"));
      if (typeof language !== "string") return;
      const lang = language.slice("language-".length);
      const meta = parseCodeMeta(`${lang} ${code.data?.meta ?? ""}`);
      const grouped = parent.type === "mdxJsxFlowElement" && parent.name === "CodeGroup";
      const label = grouped ? meta.title ?? meta.lang : undefined;
      if (grouped) delete meta.title;

      const line = (pre.position?.start.line ?? 1) + lineOffset;
      const location = `${file.path || "<input>"}:${line}`;
      pending.push(renderCodeBlock(common, meta, text?.value ?? "", location).then(html => {
        // Markdown is sanitized as a whole after serialization.
        parent.children[index] = format === "markdown" ? { type: "raw", value: html } : mdxCodeBlock(html, label);
      }));
      return SKIP;
    });
    await Promise.all(pending);
  };
}

// ── PLUGIN TYPES (TOM-57) ────────────────────────────────
export interface MarkdownPluginOptions {
  /** Custom remark plugins to add after built-in remark plugins */
  remarkPlugins?: Array<[any, ...any[]]>;
  /** Custom rehype plugins to add after built-in rehype plugins */
  rehypePlugins?: Array<[any, ...any[]]>;
}

// ── MAIN PROCESSOR ───────────────────────────────────────
export interface MarkdownMathOptions {
  /** Enable remark-math + rehype-katex for LaTeX math rendering */
  math?: boolean;
}

async function withMath(options: MarkdownPluginOptions = {}): Promise<MarkdownPluginOptions> {
  const remarkPlugins = [...(options.remarkPlugins ?? [])];
  const rehypePlugins = [...(options.rehypePlugins ?? [])];
  try {
    // @ts-ignore — optional peer dependency
    remarkPlugins.push([(await import("remark-math")).default]);
  } catch {
    console.warn("[tome] remark-math not installed — math blocks will not be processed. Install with: pnpm add remark-math rehype-katex katex");
  }
  try {
    // @ts-ignore — optional peer dependency
    rehypePlugins.unshift([(await import("rehype-katex")).default]);
  } catch {
    // Math can still be parsed without the optional renderer.
  }
  return { remarkPlugins, rehypePlugins };
}

export function createRemarkParser() {
  return unified()
    .use(remarkParse)
    .use(remarkFrontmatter, ["yaml"])
    .use(remarkGfm);
}

export function createMarkdownProcessor(options: MarkdownPluginOptions = {}) {
  return createRemarkParser()
    .use(options.remarkPlugins ?? [])
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeSlug)
    .use(rehypeAutolinkHeadings, {
      behavior: "prepend",
      properties: { className: ["heading-anchor"], ariaHidden: "true", tabIndex: -1 },
    })
    .use(options.rehypePlugins ?? [])
    .use(rehypeStringify, { allowDangerousHtml: true });
}

export async function processMarkdown(
  source: string,
  filePath?: string,
  pluginOptions?: MarkdownPluginOptions,
  mathOptions?: MarkdownMathOptions,
  onTree?: (tree: Root, lineOffset: number) => void,
): Promise<ProcessedPage> {
  // Extract frontmatter
  const { data, content } = readFrontmatter(source, filePath);

  // Validate frontmatter (TOM-10)
  const validated = validateFrontmatter(data as Record<string, unknown>, filePath);

  // Infer title from first heading if not in frontmatter
  let title = validated.title;
  if (!title) {
    const titleMatch = content.match(/^#\s+(.+)$/m);
    title = titleMatch ? titleMatch[1].trim() : "Untitled";
  }

  const frontmatter: PageFrontmatter = {
    title,
    description: validated.description,
    icon: validated.icon,
    sidebarTitle: validated.sidebarTitle,
    hidden: validated.hidden,
    tags: validated.tags,
    toc: validated.toc,
    lastUpdated: validated.lastUpdated,
    type: validated.type,
    ogImage: validated.ogImage,
    redirect_from: validated.redirect_from,
    draft: validated.draft,
    access: validated.access,
    badge: validated.badge,
  };

  const plugins = mathOptions?.math ? await withMath(pluginOptions) : pluginOptions;
  const processor = createMarkdownProcessor(plugins);
  const offset = source.slice(0, source.length - content.length).split("\n").length - 1;
  if (onTree) {
    processor.use(() => (tree: Root) => { onTree(tree, offset); });
  }

  const result = await processor.use(rehypeCodeBlocks, "markdown", offset)
    .process(filePath ? { value: content, path: filePath } : content);
  let html = String(result);

  // Sanitize HTML to prevent XSS (blocks script, iframe, event handlers, etc.)
  html = sanitizeHtml(html);

  // Extract headings for TOC
  const headings = extractHeadings(html);

  return {
    frontmatter,
    html,
    headings,
    raw: content,
  };
}

// ── BATCH PROCESSOR ──────────────────────────────────────
export async function processMarkdownFile(filePath: string): Promise<ProcessedPage> {
  const { readFileSync } = await import("fs");
  const source = readFileSync(filePath, "utf-8");
  return processMarkdown(source, filePath);
}
