import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkMdx from 'remark-mdx';
import remarkGfm from 'remark-gfm';
import { SKIP, visit } from 'unist-util-visit';
import type { Nodes, Code } from 'mdast';

type Element = Extract<Nodes, { type: 'mdxJsxFlowElement' | 'mdxJsxTextElement' }>;
type Context = {
  warn?: (message: string) => void;
  restricted?: (reason: string) => void;
  props?: Record<string, string>;
  children?: () => string;
  snippet?: (path: string, props: Record<string, string>, children: () => string) => string | null | undefined;
  url?: (path: string, asset: boolean) => string;
};

const parser = unified().use(remarkParse).use(remarkMdx).use(remarkGfm);
const callouts = new Map(Object.entries({
  Note: 'info', Info: 'info', Tip: 'tip', Check: 'tip', Success: 'tip',
  Warning: 'warning', Warn: 'warning', Caution: 'warning', Danger: 'danger', Error: 'danger',
}));

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('{', '&#123;').replaceAll('}', '&#125;')
    .replace(/[`*_\[\]~\\]/g, char => '&#' + char.charCodeAt(0) + ';');
}

function attributes(element: Element, warn: (message: string) => void) {
  const attrs: Record<string, string> = Object.create(null);
  for (const attr of element.attributes) {
    if (attr.type !== 'mdxJsxAttribute') {
      warn('Skipped spread attributes on: <' + element.name + '>');
      continue;
    }
    if (typeof attr.value === 'object' && attr.value) {
      const expr = attr.value.data?.estree?.body[0];
      if (expr?.type === 'ExpressionStatement' && expr.expression.type === 'Literal') {
        const value = expr.expression.value;
        if (value === false && /^[a-z]/.test(element.name ?? '')) continue;
        attrs[attr.name] = String(value);
      } else if (expr?.type === 'ExpressionStatement' && expr.expression.type === 'ArrayExpression'
          && expr.expression.elements.every(item => item?.type === 'Literal')) {
        attrs[attr.name] = expr.expression.elements.map(item => item?.type === 'Literal' ? item.value : '').join(', ');
      } else warn('Skipped dynamic attribute: ' + attr.name + ' on <' + element.name + '>');
    } else attrs[attr.name] = attr.value ?? 'true';
  }
  return attrs;
}

export function codeFence(source: string, language: string) {
  let fence = '```';
  for (const run of source.matchAll(/`+/g)) {
    if (run[0].length >= fence.length) fence = run[0] + '`';
  }
  return fence + language + '\n' + source + '\n' + fence;
}

export function asText(value: string) {
  return value.replace(/[^\p{L}\p{N} ]/gu, c => '&#' + c.codePointAt(0) + ';');
}

// Some importers add JSX to Markdown. Treat braces in prose as text,
// while leaving the generated component attributes and code samples alone.
const markdown = unified().use(remarkParse).use(remarkGfm)
  .data('micromarkExtensions', [{ disable: { null: ['htmlFlow'] } }]);

export function isMdx(content: string) {
  try {
    parser.parse(content);
    return true;
  } catch {
    return false;
  }
}

export function escapeMdxProse(content: string, file: string, warnings: string[]) {
  let output = content;
  visit(markdown.parse(content), 'text', node => {
    const text = content.slice(start(node), end(node));
    const escaped = text.replace(/<Tabs items=\{\[[^\n]*?\]\}>|[<{}]/g, token =>
      token.length > 1 ? token : asText(token));
    output = output.slice(0, start(node)) + escaped + output.slice(end(node));
  }, true);
  try {
    parser.parse(output);
    return output;
  } catch (error) {
    warnings.push(file + ': Could not parse converted MDX. Kept source as text: ' + String(error));
    return codeFence(content, 'mdx') + '\n';
  }
}

function visibilityAudience(element: Element) {
  const [attr] = element.attributes;
  if (element.attributes.length !== 1 || attr.type !== 'mdxJsxAttribute' || attr.name !== 'for') return;
  if (typeof attr.value === 'string') return attr.value;
  const expr = attr.value?.data?.estree?.body[0];
  if (expr?.type === 'ExpressionStatement' && expr.expression.type === 'Literal') return expr.expression.value;
}

function comment(node: Nodes) {
  return (node.type === 'mdxFlowExpression' || node.type === 'mdxTextExpression')
    && node.data?.estree?.body.length === 0;
}

function customAnchors(source: string) {
  if (!source.includes('{#')) return source;
  let fence = '';
  return source.replace(/^[^\r\n]+/gm, line => {
    const text = line.replace(/^[ \t>]*(?:([-+*]|\d+[.)])[ \t]+)?/, '');
    const marker = /^(`{3,}|~{3,})/.exec(text)?.[0];
    if (fence) {
      if (marker?.startsWith(fence) && !text.slice(marker.length).trim()) fence = '';
    } else if (marker) {
      fence = marker;
    } else if (/^#{1,6}[ \t]/.test(text)) {
      const anchor = /[ \t]\{#([\w.:-]+)\}$/.exec(line.trimEnd());
      if (anchor) return line.slice(0, anchor.index).trimEnd() + '<a id="' + anchor[1] + '"></a>';
    }
    return line;
  });
}

function fenceOptions(node: Code, includeTitle = true) {
  const title: string[] = [];
  const highlights: string[] = [];
  const ignored: string[] = [];
  let numbers = false;
  let twoslash = false;
  const tokens = node.meta?.match(/(?:[\w.-]+=)?(?:"[^"]*"|'[^']*'|\{[^}]*\}|\[[^\]]*\])(?=\s|$)|\S+/g) ?? [];
  for (const token of tokens) {
    const option = token.split('=', 1)[0];
    const range = token.replace(/^highlight=/, '').replace(/^(?:\{(.*)\}|"(.*)"|'(.*)')$/, '$1$2$3');
    if ((token.startsWith('{') || token.startsWith('highlight=')) && /^\d+(?:\s*[,-]\s*\d+)*$/.test(range)) {
      highlights.push(range.replace(/\s/g, ''));
    } else if (['lines', 'showLineNumbers', 'lineNumbers'].includes(token)) {
      numbers = true;
    } else if (token === 'twoslash') {
      twoslash = true;
    } else if (['focus', 'expandable', 'wrap', 'wrapLines', 'icon', 'nocopy', 'diff', 'inline'].includes(option)
        || (/^[\w.-]+=/.test(token) && option !== 'title' && option !== 'filename')) {
      ignored.push(option);
    } else {
      title.push(token.replace(/^(?:title|filename)=/, ''));
    }
  }
  const label = title.join(' ')
    .replace(/^(?:"(.*)"|'(.*)'|\[([^\]]*)\])$/, '$1$2$3')
    .trim().replaceAll('"', "'");
  const meta = [
    includeTitle && label && 'title="' + label + '"',
    highlights.length && '{' + highlights.join(',') + '}',
    numbers && 'showLineNumbers',
    twoslash && 'twoslash',
  ].filter(Boolean).join(' ');
  return { label, meta, ignored };
}

const start = (node: Nodes) => node.position!.start.offset!;
const end = (node: Nodes) => node.position!.end.offset!;
const isElement = (node: Nodes): node is Element =>
  node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement';

/** Splice only syntax nodes with source positions. Markdown and code keep their original bytes. */
export function convertMintlifyContent(content: string, context: Context = {}) {
  content = customAnchors(content.replace(/^\uFEFF/, ''));
  const props = context.props ?? {};
  const unused = new Set(Object.keys(props));
  const warn = context.warn ?? (() => {});
  const url = context.url ?? ((value: string) => value);
  const imports = new Map<string, string>();
  const importParagraphs = new Set<Nodes>();
  const unsupportedOptions = new Set<string>();
  const components = new Set<string>();
  const raw = (node: Nodes) => content.slice(start(node), end(node));

  function margin(node: Nodes) {
    const { column, offset } = node.position!.start;
    return content.slice(offset! - column + 1, offset).replace(/[^> \t]/g, ' ');
  }

  function renderModule(node: Extract<Nodes, { type: 'mdxjsEsm' }>) {
    const unsupported: string[] = [];
    for (const decl of node.data?.estree?.body ?? []) {
      if (decl.type === 'ImportDeclaration' && decl.specifiers.length === 1 &&
          imports.get(decl.specifiers[0].local.name) === decl.source.value) continue;
      const statement = decl.range ? content.slice(...decl.range) : raw(node);
      warn('Cannot run imported JavaScript or exports: ' + statement.split('\n')[0]);
      if (decl.type === 'ImportDeclaration') {
        for (const spec of decl.specifiers) components.add(spec.local.name);
        continue;
      }
      if (decl.type === 'ExportNamedDeclaration' || decl.type === 'ExportDefaultDeclaration') {
        const value = decl.declaration;
        if (value?.type === 'FunctionDeclaration' || value?.type === 'ClassDeclaration') {
          if (value.id) components.add(value.id.name);
          continue;
        }
        if (value?.type === 'VariableDeclaration' && value.declarations.every(item =>
          item.id.type === 'Identifier' && /^[A-Z]/.test(item.id.name))) {
          for (const item of value.declarations) if (item.id.type === 'Identifier') components.add(item.id.name);
          continue;
        }
      }
      unsupported.push(statement);
    }
    return unsupported.length ? codeFence(unsupported.join('\n'), 'js') : '';
  }

  function renderFence(node: Code, includeTitle = true) {
    const { label, meta, ignored } = fenceOptions(node, includeTitle);
    for (const option of ignored) {
      if (!unsupportedOptions.has(option)) warn('Skipped code option: ' + option);
      unsupportedOptions.add(option);
    }
    const code = raw(node).replace(/^([`~]{3,}[ \t]*\S+)[^\r\n]*/, (_, prefix) => prefix + (meta ? ' ' + meta : ''));
    return { code, label: label || node.lang || 'Code' };
  }

  const restricted = context.restricted ?? warn;
  function render(node: Nodes): string {
    if (isElement(node) && node.name === 'Visibility') {
      const audience = visibilityAudience(node);
      if (audience === 'agents') {
        warn('Skipped a Visibility block for agents. Readers cannot see it on Mintlify.');
        return '';
      }
      if (audience !== 'humans' && audience !== 'signed-out') {
        restricted('Visibility');
        return '';
      }
    }
    const source = raw(node);
    if (importParagraphs.has(node)) return '';
    if ((node.type === 'mdxjsEsm' || node.type === 'mdxFlowExpression' || node.type === 'mdxTextExpression')
        && source.includes('<Visibility')) {
      restricted('Skipped an expression or module containing Visibility. Its audience could not be verified.');
      return '';
    }
    if (node.type === 'mdxjsEsm') return renderModule(node);
    if (node.type === 'mdxFlowExpression' || node.type === 'mdxTextExpression') {
      if (comment(node)) return source;
      const statement = node.data?.estree?.body[0];
      if (statement?.type === 'ExpressionStatement' && statement.expression.type === 'Literal') {
        const value = statement.expression.value;
        if (typeof value === 'string' || typeof value === 'number') return asText(String(value));
        if (value == null || typeof value === 'boolean') return '';
      }
      const key = node.value.trim().replace(/^props\./, '');
      if (Object.hasOwn(props, key)) {
        unused.delete(key);
        return asText(props[key]);
      }
      if (key === 'children' && context.children) return context.children();
      warn('Kept an MDX expression as text: ' + node.value);
      return asText(source);
    }
    if (node.type === 'code') return node.meta ? renderFence(node).code : source;
    let result = source;
    if ('children' in node && !(isElement(node) && (node.name === 'Tabs' || node.name === 'CodeGroup'))) {
      // Apply edits right-to-left so the offsets always refer to the input.
      const replacements = node.children.map(child => child.position ? render(child) : undefined);
      for (let i = node.children.length - 1; i >= 0; i--) {
        const child = node.children[i];
        if (replacements[i] === undefined || replacements[i] === raw(child)) continue;
        result = result.slice(0, start(child) - start(node)) + replacements[i] + result.slice(end(child) - start(node));
      }
    }
    if (node.type === 'link' || node.type === 'image' || node.type === 'definition') {
      const target = url(node.url, node.type === 'image');
      const delimiter = node.type === 'definition' ? ']:' : '](';
      const labelEnd = result.indexOf(delimiter);
      if (!target && node.url && labelEnd >= 0) {
        if (node.type === 'definition') return '';
        return result.slice(node.type === 'image' ? 2 : 1, labelEnd);
      }
      const offset = result.indexOf(node.url, labelEnd < 0 ? 0 : labelEnd + delimiter.length);
      if (offset < 0 || !node.url) return result;
      return result.slice(0, offset) + target + result.slice(offset + node.url.length);
    }
    if (!isElement(node) || !node.name) return result;

    const name = node.name;
    const attrs = attributes(node, warn);
    const used = new Set<string>();
    const values = new Proxy(attrs, {
      get(target, key: string) {
        used.add(key);
        return target[key];
      },
    });
    const rendered = element(node, name, source, result, values);
    for (const key of Object.keys(attrs)) {
      if (name === 'Tab' && key === 'title') continue;
      if (!used.has(key)) warn('Skipped attribute: ' + key + ' on <' + name + '>');
    }
    return rendered;
  }

  function element(node: Element, name: string, source: string, result: string, attrs: Record<string, string>): string {
    const last = node.attributes.at(-1);
    const openEnd = source.indexOf('>', last ? last.position!.end.offset! - start(node) : 0) + 1;
    const selfClosing = source[openEnd - 2] === '/';
    const body = selfClosing ? '' : result.slice(openEnd, result.lastIndexOf('</'));
    function withLabels(before: string, after = '') {
      if (node.type === 'mdxJsxTextElement' || selfClosing) return [before, body, after].filter(Boolean).join(' ');
      const newline = '\n' + margin(node);
      return (before ? newline + before + newline : '') + body + (after ? newline + after + newline : '');
    }
    function wrap(tag: string, props: Record<string, string | undefined> = {}, children = body) {
      // Links to skipped pages have no address. An empty href would reload the page.
      const fields = Object.entries(props).filter(([k, v]) => v !== undefined && !(k === 'href' && !v))
        .map(([k, v]) => ' ' + k + '="' + escape(v!) + '"').join('');
      return selfClosing && !children ? '<' + tag + fields + ' />'
        : '<' + tag + fields + '>' + children + '</' + tag + '>';
    }
    const snippet = name === 'Snippet' ? attrs.file ?? attrs.path : imports.get(name);
    if (snippet) {
      const values = { ...attrs };
      if (name === 'Snippet') delete values[attrs.file ? 'file' : 'path'];
      let inserted = false;
      const expanded = context.snippet?.(snippet, values, () => {
        inserted = true;
        return body.replaceAll('\n' + margin(node), '\n');
      });
      if (expanded === null) return '';
      if (expanded !== undefined) {
        const replacement = expanded.replace(/\n(?=.)/g, '\n' + margin(node));
        if (inserted || !body.trim()) return replacement;
        warn('Kept content below snippet: <' + name + '>');
        return replacement + '\n\n' + margin(node) + body;
      }
      for (const key of Object.keys(values)) warn('Cannot use snippet prop: ' + key + ' on <' + name + '>');
      warn('Cannot inline snippet: ' + snippet);
      return '<code>' + escape(snippet) + '</code>' + body;
    }
    if (components.has(name.split('.')[0])) {
      warn('Replaced JavaScript component with text: <' + name + '>');
      const label = [name, ...Object.values(attrs)].join(' · ');
      return withLabels('<strong>Component unavailable: ' + escape(label) + '</strong>');
    }
    const type = callouts.get(name);
    if (type) return wrap('Callout', { type, title: attrs.title });
    if (name === 'Callout') {
      const kind = attrs.type ?? 'info';
      const type = callouts.get(kind) ?? (['info', 'warning', 'tip', 'danger'].includes(kind) ? kind : 'info');
      if (attrs.icon || attrs.color || attrs.type && type !== kind) warn('Changed custom callout style to: ' + type);
      return wrap('Callout', { type, title: attrs.title });
    }

    switch (name) {
      case 'Visibility': return body;
      case 'Badge': case 'AccordionGroup': return body;
      case 'Frame': return body + [attrs.caption, attrs.hint].filter(Boolean).map(text => '<em>' + asText(text) + '</em>').join(' ');
      case 'Steps': return wrap(name);
      case 'Tab': return wrap(name);
      case 'Step': case 'Accordion': return wrap(name, { title: attrs.title }, withLabels(asText(attrs.description ?? '')));
      case 'Expandable': return wrap('Accordion', { title: attrs.title ?? 'Details' });
      case 'Columns': case 'CardGroup': {
        const cols = Number(attrs.cols ?? attrs.columns ?? 2);
        return '<CardGroup cols={' + (Number.isInteger(cols) && cols > 0 ? cols : 2) + '}>' + body + '</CardGroup>';
      }
      case 'Card': {
        const iconImage = attrs.icon && /^(?:https?:|\/|\.)/.test(attrs.icon);
        const image = attrs.img || (iconImage && attrs.icon);
        const preview = image ? '<img src="' + escape(url(image, true)) + '" alt="" />' : '';
        return wrap('Card', { title: attrs.title, href: attrs.href && url(attrs.href, false), icon: iconImage ? undefined : attrs.icon },
          withLabels(preview + asText(attrs.description ?? ''), asText(attrs.cta ?? '')));
      }
      case 'Tabs': case 'CodeGroup': {
        const labels: string[] = [];
        const panels: string[] = [];
        // Adjacent inline <Tab> nodes share a paragraph in remark.
        const children = node.children.flatMap<Nodes>(child => child.type === 'paragraph' ? child.children : [child]);
        const newline = '\n' + margin(node);
        const codeOnly = children.every(child => child.type === 'code' || comment(child));
        for (const child of children) {
          if (comment(child)) continue;
          if (child.type === 'code') {
            const { code, label } = renderFence(child, codeOnly);
            labels.push(label);
            panels.push(codeOnly ? margin(child) + code : '<Tab>\n' + margin(child) + code + newline + '</Tab>');
          } else if (isElement(child) && child.name === 'Tab') {
            labels.push(attributes(child, warn).title ?? 'Tab ' + (labels.length + 1));
            panels.push(render(child));
          } else if (child.position && raw(child).trim()) {
            warn('Kept mixed <' + name + '> content in sequence');
            return node.children.map(child => margin(child) + render(child)).join('\n').trimStart();
          }
        }
        if (!labels.length) return body;
        if (codeOnly) return '<CodeGroup>\n' + panels.join('\n\n') + newline + '</CodeGroup>';
        return '<Tabs items={' + JSON.stringify(labels) + '}>' + newline + panels.join('\n' + newline) + newline + '</Tabs>';
      }
      case 'ParamField': case 'ResponseField': {
        const key = ['name', 'body', 'query', 'path', 'header', 'cookie', 'formData'].find(key => attrs[key]);
        const parts = [attrs.pre, key && attrs[key], key !== 'name' && key, attrs.type,
          attrs.required === 'true' && 'required', attrs.default && 'default ' + attrs.default,
          attrs.deprecated === 'true' && 'deprecated', attrs.post];
        return '<strong><code>' + escape(parts.filter(Boolean).join(' · ')) + '</code></strong>' + body;
      }
      case 'Tooltip': {
        const title = [attrs.headline, attrs.tip ?? attrs.content ?? attrs.title].filter(Boolean).join(' — ');
        const href = attrs.href ?? attrs.link;
        return href ? wrap('a', { title, href: url(href, false) }) : wrap('span', { title });
      }
      case 'Icon': {
        const icon = attrs.icon ?? attrs.name ?? 'icon';
        if (/^(?:https?:|\/|\.)/.test(icon)) return wrap('img', { src: url(icon, true), alt: attrs.alt ?? '', width: attrs.size ?? '16' });
        warn('Showing icon name instead of glyph: ' + icon);
        return '<span>' + escape(icon) + '</span>';
      }
      case 'Update':
        return '<h3>' + escape([attrs.label, attrs.title, attrs.description, attrs.tags].filter(Boolean).join(' · ') || 'Update') + '</h3>' + body;
      case 'RequestExample': case 'ResponseExample':
        return '<strong>' + escape(attrs.title ?? (name === 'RequestExample' ? 'Request' : 'Response')) + '</strong>' + body;
    }

    if (/^[a-z][a-zA-Z0-9-]*$/.test(name) && !['script', 'object', 'embed', 'iframe', 'style', 'base'].includes(name)) {
      for (const [key, value] of Object.entries(attrs)) {
        if (['src', 'poster', 'href'].includes(key)) attrs[key] = url(value, key !== 'href');
        if (/^on|^(style|srcDoc|dangerouslySetInnerHTML)$/i.test(key)) {
          delete attrs[key];
          warn('Skipped attribute: ' + key + ' attribute on <' + name + '>');
        }
      }
      return wrap(name, attrs);
    }

    warn('Kept unsupported component as text: <' + name + '>');
    const label = [name, ...Object.values(attrs)].join(' · ');
    const preview = attrs.src && /\.(png|gif|jpe?g|svg|webp|avif)([?#]|$)/i.test(attrs.src)
      ? '<img src="' + escape(url(attrs.src, true)) + '" alt="" />' : '';
    return '<strong>' + escape(label) + '</strong>' + preview + body;
  }

  try {
    const tree = parser.parse(content);
    visit(tree, node => {
      if (isElement(node) && node.name === 'Visibility') {
        const audience = visibilityAudience(node);
        if (audience !== 'humans' && audience !== 'signed-out') return SKIP;
      }
      // Indented imports inside components are parsed as paragraphs.
      if (node.type === 'paragraph' && raw(node).startsWith('import ')) {
        const match = /^import[ \t]+([\w$]+)[ \t]+from[ \t]+["']([^"'\r\n]+\.mdx?)["'];?$/.exec(raw(node));
        if (match) {
          imports.set(match[1], match[2]);
          importParagraphs.add(node);
        }
      }
      if (node.type !== 'mdxjsEsm') return;
      for (const decl of node.data?.estree?.body ?? []) {
        if (decl.type === 'ImportDeclaration' && typeof decl.source.value === 'string'
            && /\.mdx?$/.test(decl.source.value) && decl.specifiers[0]?.type === 'ImportDefaultSpecifier') {
          imports.set(decl.specifiers[0].local.name, decl.source.value);
        }
      }
    });
    const converted = render(tree);
    for (const key of unused) warn('Cannot insert snippet prop: ' + key);
    if (converted !== content) parser.parse(converted);
    return { converted, hasJsx: true };
  } catch (err) {
    // Never fall back to publishing the original text of a gated block.
    if (content.includes('<Visibility')) {
      restricted('Could not parse MDX containing Visibility. Skipped the body.');
      return { converted: '', hasJsx: true };
    }
    warn('Could not parse MDX. Kept source as text: ' + String(err));
    for (const key of unused) warn('Cannot insert snippet prop: ' + key);
    return { converted: codeFence(content, 'mdx') + '\n', hasJsx: true };
  }
}
