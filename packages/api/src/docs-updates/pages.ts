import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMdx from "remark-mdx";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { SKIP, visit } from "unist-util-visit";
import { parse } from "yaml";
import { EditorError, EditorRepository, pagePath } from "../routes/editor-github.js";
import { type Job, Stop } from "./job.js";
import { ask } from "./provider.js";

export interface Change { path: string; source: string; why: string }

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validDocument(source: string, original: string) {
  if (!source.trim() || source.includes("\0") || new TextEncoder().encode(source).length > 1024 * 1024) return false;
  const start = /^\uFEFF?---[ \t]*\r?\n/;
  // The build can interpret a language after --- as executable frontmatter. Only allow YAML.
  if (!start.test(source)) return !start.test(original) && !/^\uFEFF?---(?!-)/.test(source);
  const rest = source.replace(start, "");
  // The build ends frontmatter at the first line starting with ---. Require an unambiguous delimiter.
  const end = /^---.*$/m.exec(rest);
  if (!end || end[0].trimEnd() !== "---") return false;
  try {
    const fields = parse(rest.slice(0, end.index), { maxAliasCount: 0 });
    return fields === null || record(fields);
  } catch {
    return false;
  }
}

const markdown = unified().use(remarkParse).use(remarkFrontmatter).use(remarkGfm);
const mdx = markdown().use(remarkMdx);

function protectedNodes(path: string, text: string) {
  // Remark counts offsets from the first character after the byte order mark.
  const source = text.replace(/^\uFEFF/, "");
  const parser = path.toLowerCase().endsWith(".mdx") ? mdx : markdown;
  const nodes: string[] = [];
  visit(parser.parse(source), node => {
    // Inline HTML tags and their contents can be separate siblings in Markdown.
    const inlineHtml = node.type !== "root" && "children" in node && node.children.some(child => child.type === "html");
    if (!inlineHtml && node.type !== "html" && !node.type.startsWith("mdx")) return;
    const { start, end } = node.position!;
    nodes.push(node.type + ":" + source.slice(start.offset, end.offset));
    return SKIP;
  });
  return nodes;
}

function pageProblem(path: string, original: string, source: string) {
  try {
    const before = protectedNodes(path, original);
    const after = protectedNodes(path, source);
    if (before.length !== after.length || before.some((value, i) => value !== after[i])) {
      return `Skipped ${path}. The edits would change HTML or executable MDX.`;
    }
  } catch {
    return `Skipped ${path}. Tome could not parse the original or edited page.`;
  }
}

function inside(path: unknown, folders: string[]): path is string {
  return typeof path === "string" && pagePath(path) && folders.some(root => path.startsWith(root + "/"));
}

async function readPage(repo: EditorRepository, head: string, path: string) {
  try {
    return await repo.read(head, path);
  } catch (error) {
    if (error instanceof EditorError && [400, 409, 413].includes(error.status)) return undefined;
    throw error;
  }
}

export async function propose(job: Job, repo: EditorRepository, pull: unknown) {
  const { head, files, folders } = await repo.list();
  const listed: string[] = [];
  let remaining = 24_000;
  for (const path of files) {
    if ((remaining -= path.length) < 0) break;
    listed.push(path);
  }
  const selection = await ask(job, "select", { pull, pages: listed, truncated: listed.length !== files.length });
  if (!record(selection) || !Array.isArray(selection.pages)) {
    throw new Stop("The provider returned an invalid list of pages.");
  }

  const rejected = new Set<string>();
  const pages = new Map<string, string>();
  let truncated = false;
  let reads = 0;
  for (const path of new Set(selection.pages)) {
    if (!inside(path, folders) || !listed.includes(path) || reads >= 5) {
      rejected.add("Invalid page selection.");
      continue;
    }
    reads++;
    const file = await readPage(repo, head, path);
    if (!file) {
      rejected.add("A selected page was unreadable or larger than 1 MiB.");
      continue;
    }
    pages.set(path, file.source);
    truncated ||= file.source.length > 12_000;
  }
  const nothing = () => {
    if (rejected.size) throw new Stop([...rejected].join(" "));
    throw new Stop("The docs need no edits.", "unchanged");
  };
  if (!pages.size) nothing();

  const result = await ask(job, "edit", {
    pull, truncated,
    pages: [...pages].map(([path, source]) => ({ path, source: source.slice(0, 12_000) })),
  });
  if (!record(result) || !Array.isArray(result.edits)) {
    throw new Stop("The provider returned invalid edits.");
  }

  // Match against the original text. A replacement must never become another edit's target.
  const changes: Change[] = [];
  const ranges = new Map<string, { start: number; end: number; replace: string; why: string }[]>();
  for (const edit of result.edits) {
    if (!record(edit) || !inside(edit.path, folders) || !pages.has(edit.path) || typeof edit.find !== "string" ||
        !edit.find || typeof edit.replace !== "string" || typeof edit.why !== "string" || !edit.why.trim()) {
      rejected.add("Invalid edit or page path.");
      continue;
    }
    const source = pages.get(edit.path)!;
    const newline = source.includes("\r\n") ? "\r\n" : "\n";
    const find = edit.find.replace(/\r\n?|\n/g, newline);
    const replace = edit.replace.replace(/\r\n?|\n/g, newline);
    const start = source.indexOf(find);
    const end = start + find.length;
    const previous = ranges.get(edit.path) ?? [];
    if (start < 0 || source.indexOf(find, start + 1) !== -1) {
      rejected.add("The text did not match exactly once.");
    } else if (previous.some(range => start < range.end && end > range.start)) {
      rejected.add("Two edits overlapped.");
    } else if (find !== replace) {
      previous.push({ start, end, replace, why: edit.why });
      ranges.set(edit.path, previous);
    }
  }
  for (const [path, edits] of ranges) {
    const original = pages.get(path)!;
    let source = original;
    let why = "";
    for (const { start, end, replace, why: explanation } of edits.sort((a, b) => b.start - a.start)) {
      const next = source.slice(0, start) + replace + source.slice(end);
      if (validDocument(next, original)) {
        source = next;
        why = explanation;
      } else rejected.add("Invalid frontmatter, empty page or page over 1 MiB.");
    }
    if (source === original) continue;
    const problem = pageProblem(path, original, source);
    if (problem) rejected.add(problem);
    else changes.push({ path, source, why });
  }
  if (!changes.length) nothing();
  return { head, changes, reason: [...rejected].join(" ") };
}
