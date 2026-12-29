import { Document, parseDocument, Scalar, visit } from "yaml";

export interface FrontmatterFields {
  title: string;
  description?: string;
  [key: string]: unknown;
}

export function buildFrontmatter(fields: FrontmatterFields): string {
  const entries = Object.entries(fields).filter(([, value]) => value != null && value !== "");
  const doc = new Document(Object.fromEntries(entries));
  visit(doc, {
    Scalar(_, node) {
      if (typeof node.value === "string" && /[:#\[\]{}>|]/.test(node.value)) {
        node.type = Scalar.QUOTE_DOUBLE;
      }
    },
  });
  return `---\n${doc.toString()}---`;
}

export function buildDocument(fields: FrontmatterFields, body: string): string {
  return `${buildFrontmatter(fields)}\n\n${body}`;
}

function header(source: string) {
  const match = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n(?:\r?\n)?|$)/m.exec(source);
  const prefix = match?.index === 0 ? match[0] : "";
  const yaml = prefix ? match![1] : "";
  return { prefix, yaml, doc: parseDocument(yaml) };
}

export function parseFrontmatter(source: string) {
  const { prefix, doc } = header(source);
  const fields: Record<string, string> = {};
  if (doc.contents && !doc.errors.length) {
    for (const [key, value] of Object.entries(doc.toJS({ maxAliasCount: 0 }) ?? {})) {
      if (typeof value === "string") fields[key] = value;
    }
  }
  return { fields, body: source.slice(prefix.length) };
}

export { header };
