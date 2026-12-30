import yaml from "js-yaml";
import { parse } from "yaml";

// A language tag must never select an executable parser.
export function frontmatterStart(text: string, file: string) {
  const start = /^\uFEFF?---(?!-)([^\r\n]*)(?:\r?\n|$)/.exec(text);
  if (!start) return null;
  const language = start[1].trim().toLowerCase();
  if (language === "js" || language === "javascript") {
    throw new Error(`JavaScript frontmatter is not allowed in ${file}. Use YAML or JSON.`);
  }
  return { language, body: text.slice(start[0].length) };
}

export function readFrontmatter(source: string, file = "Markdown input", options?: { maxAliasCount: number }) {
  const start = frontmatterStart(source, file);
  if (!start) return { data: {}, content: source.replace(/^\uFEFF/, "") };
  const { language, body } = start;
  if (language && !["yaml", "yml", "json"].includes(language)) {
    throw new Error(`Unknown frontmatter language in ${file}. Use YAML or JSON.`);
  }

  const end = /^---(?:\r?\n)?/m.exec(body);
  const fields = end ? body.slice(0, end.index) : body;
  const content = end ? body.slice(end.index + end[0].length) : "";
  try {
    if (language === "json" && fields.trim()) return { data: JSON.parse(fields) ?? {}, content };
    // The API limits aliases. Local builds use gray-matter's YAML version and schema.
    const data = options ? parse(fields, { merge: true, ...options }) : yaml.safeLoad(fields);
    return { data: data ?? {}, content };
  } catch (error) {
    throw new Error(`Invalid frontmatter in ${file}: ${error instanceof Error ? error.message : error}`, { cause: error });
  }
}

/** The page's first top-level heading, used as its title when the frontmatter has none. */
export function firstHeading(content: string) {
  return /^#[ \t][^\S\r\n]*(\S.*)$/m.exec(content)?.[1].trim();
}
