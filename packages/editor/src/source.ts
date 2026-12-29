import { isMap, isScalar } from "yaml";
import { header } from "./frontmatter.js";
import { inspectBody } from "./visual.js";

type Field = "title" | "description";

// Keep the delimiters, YAML, blank line and terminal newline out of Tiptap.
export function splitSource(source: string, ending?: string) {
  const eol = source.match(/\r\n?|\n/)?.[0] ?? "\n";
  const { prefix, yaml, doc } = header(source);
  const rest = source.slice(prefix.length);
  const suffix = ending ?? (rest.endsWith(eol) ? eol : "");
  const rawBody = rest.slice(0, rest.length - suffix.length);
  const joinRaw = (text: string) => prefix + text + suffix;
  const body = rawBody.replace(/\r\n/g, "\n");
  const join = (markdown: string) => prefix + markdown.replace(/\n/g, eol) + suffix;
  const start = prefix.indexOf("\n") + 1;
  let supported = (!source.startsWith("---") || !!prefix) && !doc.errors.length && !doc.warnings.length &&
    (!prefix || (isMap(doc.contents) && !doc.contents.flow && prefix.endsWith("\n")));
  const fields = { title: "", description: "" };
  for (const key of ["title", "description"] as const) {
    const node = doc.get(key, true);
    if (!node) continue;
    if (!isScalar(node) || !node.range || node.anchor || node.tag ||
      typeof node.value !== "string" || /[\r\n]/.test(yaml.slice(node.range[0], node.range[1]))) {
      supported = false;
    } else fields[key] = node.value;
  }

  function change(key: Field, value: string) {
    const encoded = JSON.stringify(value);
    if (!prefix) return ["---", key + ": " + encoded, "---", "", source].join(eol);
    const node = doc.get(key, true);
    if (isScalar(node) && node.range) {
      return source.slice(0, start + node.range[0]) + encoded + source.slice(start + node.range[1]);
    }
    return source.slice(0, start) + key + ": " + encoded + eol + source.slice(start);
  }
  return { supported, fields, body, join, change, suffix, rawBody, joinRaw, eol };
}

export function prepareVisual(source: string) {
  try {
    const { supported, rawBody, joinRaw, suffix } = splitSource(source);
    if (!supported || /\r(?!\n)|^\uFEFF/.test(source)) return;
    const { total, editable, markdown, prepared } = inspectBody(rawBody);
    if ((total === 0 || editable > 0) && joinRaw(markdown) === source) return { suffix, prepared };
  } catch {
    // Unsupported Markdown stays editable in Source mode.
    return undefined;
  }
}

export function canEditVisually(source: string) {
  return !!prepareVisual(source);
}

// A textarea exposes LF even for CRLF files. Splice only the changed range
// back into the original string so even a file with mixed endings survives.
export function applyTextEdit(original: string, next: string) {
  const previous = original.replace(/\r\n?/g, "\n");
  let first = 0;
  while (first < previous.length && previous[first] === next[first]) first++;
  let tail = 0;
  while (tail < Math.min(previous.length, next.length) - first &&
    previous[previous.length - tail - 1] === next[next.length - tail - 1]) tail++;
  const offset = (n: number) => {
    let pos = 0;
    for (let i = 0; i < n; i++, pos++) if (original.startsWith("\r\n", pos)) pos++;
    return pos;
  };
  const eol = original.match(/\r\n?|\n/)?.[0] ?? "\n";
  return original.slice(0, offset(first)) + next.slice(first, next.length - tail).replace(/\n/g, eol)
    + original.slice(offset(previous.length - tail));
}
