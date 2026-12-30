import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import ignore from 'ignore';
import { join, posix, resolve } from 'node:path';
import { isScalar, parse, stringify } from 'yaml';
import { frontmatterStart } from './frontmatter.js';
import { convertMintConfig, navigationAccess, parseMintConfig, type NavigationGroup } from './mint-config.js';
import { asText, codeFence, convertMintlifyContent } from './mint-content.js';
import { mdxParser } from './mdx-text.js';
import { collectPageLinks } from './link-checker.js';
import { MigrationOutput, pageIds } from './scaffold.js';

export * from './mint-config.js';
export { convertMintlifyContent };

export type MigrationResult = {
  pages: number;
  redirects: number;
  warnings: string[];
  convertedFiles: string[];
};

// Resolve references only against regular files discovered below the source root.
// Do not follow symlinks or descend into a previous migration's output.
function sourceFiles(root: string, output: string, warnings: string[]) {
  const files = new Set<string>();
  const settings = new Set<string>();
  const rules = ignore().add(['node_modules', 'dist', 'README.md', 'LICENSE.md', 'CHANGELOG.md', 'CONTRIBUTING.md']);
  const path = join(root, '.mintignore');
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error('Cannot read .mintignore as a regular file');
  if (stat) rules.add(readFileSync(path, 'utf8').split('\n').map(line => line.trim().normalize()));
  function walk(dir: string) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = posix.join(dir, entry.name);
      if (entry.name.startsWith('.') && path !== '.mintlify') continue;
      if (rules.ignores(path.normalize() + (entry.isDirectory() ? '/' : ''))) continue;
      if (entry.isSymbolicLink()) warnings.push(path + ': skipped symbolic link');
      else if (entry.isFile()) {
        if (!path.startsWith('.mintlify/')) files.add(path);
        if (path.endsWith('.json')) settings.add(path);
      }
      else if (entry.isDirectory() && resolve(root, path) !== resolve(output)) walk(path);
    }
  }
  walk('');
  return { files, settings };
}

function splitPage(source: string, file: string, warn: (message: string) => void) {
  frontmatterStart(source, file); // Stops on JavaScript frontmatter.
  const data: Record<string, unknown> = {};
  source = source.replace(/\r(?!\n)/g, '\n');
  const open = /^\uFEFF?(?:[ \t]*\r?\n)*-{3,}[ \t]*(?:([a-z]+)[ \t]*)?(?:\r?\n|$)/i.exec(source);
  if (!open) return { data, body: source };

  const rest = source.slice(open[0].length);
  const close = /^-{3,}[ \t]*(?:\r?\n|$)/m.exec(rest);
  const raw = rest.slice(0, close?.index);
  const body = close ? rest.slice(close.index + close[0].length) : rest;
  // Check access even when the opening rule is part of the Markdown body.
  const frontmatter = /^\uFEFF?---(?!-)/.test(source);
  const language = open[1]?.toLowerCase() ?? 'yaml';
  if (close && ['yaml', 'yml', 'json'].includes(language)) {
    if (frontmatter && raw.split('\n').every(line => /^\s*(#|$)/.test(line))) return { data, body };
    try {
      const parsed = parse(raw, {
        merge: true,
        // A later public: true must never override an earlier restriction.
        uniqueKeys: (a, b) => isScalar(a) && a.value === 'public' && isScalar(b) && b.value === 'public',
      });
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Object.keys(parsed).length) {
        return { data, body: source };
      }
      if (!frontmatter) {
        for (const key of Object.keys(parsed)) {
          if (/^(groups|public|hidden)$/i.test(key)) data[key] = parsed[key];
        }
        return { data, body: source };
      }
      if (parsed['sidebarTitle'] == null && parsed['sidebar-title']) parsed.sidebarTitle = parsed['sidebar-title'];
      for (const key of ['title', 'description', 'sidebarTitle', 'icon']) {
        if (parsed[key] != null && typeof parsed[key] !== 'string') {
          warn('Converted field to text: ' + key);
          parsed[key] = parsed[key].name ?? JSON.stringify(parsed[key]);
        }
      }
      return { data: parsed, body };
    } catch {
      // A malformed block needs the same cautious access check as an unclosed one.
    }
  }

  // Escapes and line continuations can conceal a key in unreadable YAML.
  if (/groups|public|\\(?:[ux]|\r?\n)/i.test(raw)) return { data: { public: false }, body };
  if (/hidden/i.test(raw)) data.hidden = true;
  if (!frontmatter) return { data, body: source };
  for (const [, key, value] of raw.matchAll(/^(title|description):[ \t]*(.+)$/gm)) {
    const text = value.trim();
    if (text && !/^[\[{"'|>!&*#]/.test(text)) data[key] = text;
  }
  const kept = close ? 'the page body' : 'all text after the opening line';
  warn((close ? 'Invalid' : 'Unclosed') + ' frontmatter. Kept ' + [kept, ...Object.keys(data)].join(', ') +
    (close ? '. Left out the rest of the block.' : '.'));
  return { data, body };
}

function readConfig(file: string, files: Set<string>, read: (file: string) => string, warn: (message: string) => void) {
  let remaining = 1000;
  function expand(value: unknown, stack: string[]): unknown {
    if (Array.isArray(value)) return value.map(item => expand(item, stack)).filter(item => item !== undefined);
    if (!value || typeof value !== 'object') return value;
    const { $ref, ...rest } = value as Record<string, unknown>;
    const siblings = Object.fromEntries(Object.entries(rest).map(([key, child]) => [key, expand(child, stack)]));
    if ($ref === undefined) return siblings;
    const parent = stack.at(-1)!;
    const path = posix.join(posix.dirname(parent), String($ref));
    if (typeof $ref !== 'string' || posix.isAbsolute($ref) || !files.has(path) || !path.endsWith('.json')
        || stack.includes(path) || stack.length >= 32 || --remaining < 0) {
      warn('Cannot resolve $ref: ' + $ref + ' in ' + parent + ' (missing, excluded, circular or too many references)');
      return Object.keys(rest).length ? siblings : undefined;
    }
    try {
      const target = expand(JSON.parse(read(path)), [...stack, path]);
      if (target && typeof target === 'object' && !Array.isArray(target)) return { ...target, ...siblings };
      if (Object.keys(rest).length) warn('Ignored sibling keys for $ref: ' + $ref + ': ' + Object.keys(rest).join(', '));
      return target;
    } catch (err) {
      warn('Cannot load $ref: ' + $ref + ': ' + String(err));
      return undefined;
    }
  }
  return (expand(parseMintConfig(read(file)), [file]) ?? {}) as ReturnType<typeof parseMintConfig>;
}

function restrictedSpec(value: unknown, seen = new Set<object>()): boolean {
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  const fields = value as Record<string, unknown> & {
    'x-mint'?: { groups?: unknown; public?: boolean; metadata?: { groups?: unknown; public?: boolean } };
  };
  const mint = fields['x-mint'];
  if (mint?.groups != null || mint?.metadata?.groups != null || mint?.metadata?.public === false ||
      mint?.public === false || 'x-mint-enum' in fields || 'x-mint.groups' in fields || fields['x-excluded'] === true) return true;
  return Object.values(fields).some(item => restrictedSpec(item, seen));
}

const assetTypes = /\.(png|jpe?g|gif|webp|svg|ico|mp4|webm|mp3|wav|woff2?|ttf|eot|pdf|txt)$/i;
const extraTypes = /\.(json|yaml|css|js|xml|csv|zip)$/i;

function matches(set: Set<string>, path: string) {
  const id = path.normalize().replace(/\.mdx?$/i, '');
  return set.has(id) || set.has(id.replace(/\/index$/, ''));
}

function publicationPlan(mint: ReturnType<typeof parseMintConfig>, files: Set<string>, read: (file: string) => string,
  warnConfig: (message: string) => void, warnings: string[]) {
  const { restricted, published } = navigationAccess(mint);
  const accessWarnings = new Set<string>();
  const excluded = new Set<string>();
  function exclude(file: string, reason: string) {
    if (excluded.has(file)) return;
    excluded.add(file);
    accessWarnings.add('Access warning: Skipped ' + file + ' (' + reason + ').');
    restricted.add(file.replace(/\.mdx?$/i, '').normalize());
  }
  const sourcePages = new Map<string, ReturnType<typeof splitPage>>();
  let partial = published.size > 0;
  for (const file of files) {
    if (!/\.mdx?$/i.test(file)) continue;
    const page = splitPage(read(file), file, message => warnings.push(file + ': ' + message));
    sourcePages.set(file, page);
    if (page.data.public === true) partial = true;
  }
  const config = convertMintConfig(mint, warnConfig);
  const configured = new Set(pageIds(config.navigation ?? []));
  for (const [file, { data }] of sourcePages) {
    const snippet = /^_?snippets\//.test(file) && !configured.has(file.replace(/\.mdx?$/i, ''));
    const restrictedField = Object.keys(data).some(key =>
      /^(groups|public)$/i.test(key) && (key !== 'public' || data.public !== true));
    if (restrictedField || matches(restricted, file)) {
      exclude(file, 'a page or navigation rule restricts access, or its access rule could not be read');
    } else if (partial && !snippet && data.public !== true && !matches(published, file)) {
      exclude(file, 'this site marks other pages public but does not mark this one public');
    } else continue;
    const operation = data.openapi ?? data.api;
    if (typeof operation === 'string') {
      const spec = operation.split(/\s/)[0];
      if (/\.(ya?ml|json)$/i.test(spec)) restricted.add(spec.replace(/^\/+/, ''));
      else if (config.api) restricted.add(config.api.spec.replace(/^\/+/, ''));
    }
  }
  if (config.api && [...restricted].some(id => /^(GET|PUT|PATCH|POST|DELETE|HEAD|OPTIONS) /i.test(id))) {
    restricted.add(config.api.spec.replace(/^\/+/, ''));
  }
  // Check before planning any copies. A spec can also be linked or stored in a static folder.
  for (const file of files) {
    if (!/\.(json|ya?ml)$/i.test(file)) continue;
    const raw = read(file);
    if (!raw.includes('x-mint') && !raw.includes('x-excluded') && !raw.includes('<Visibility') &&
        !raw.includes('\\u') && !matches(restricted, file)) continue;
    try {
      const value = file.endsWith('.json') ? JSON.parse(raw) : parse(raw);
      if (restrictedSpec(value) || raw.includes('<Visibility')) exclude(file, 'OpenAPI access rules or Visibility content');
    } catch {
      exclude(file, 'could not verify access rules');
    }
  }
  if (config.api) {
    const spec = config.api.spec.replace(/^\/+/, '');
    if (matches(restricted, spec) || (partial && !matches(published, spec))) {
      exclude(spec, 'cannot publish the full OpenAPI reference');
      delete config.api;
      restricted.add('api-reference');
    }
  }
  for (const file of files) {
    if (!matches(restricted, file)) continue;
    if (!sourcePages.has(file)) exclude(file, 'file has restricted access');
    files.delete(file);
  }
  return { config, restricted, sourcePages, accessWarnings, partial };
}

export async function migrateFromMintlify(
  sourceDir: string,
  outDir: string,
  options: { dryRun?: boolean } = {},
): Promise<MigrationResult> {
  const output = new MigrationOutput(sourceDir, outDir);
  const warnings: string[] = [];
  const convertedFiles: string[] = [];
  const { files, settings } = sourceFiles(sourceDir, outDir, warnings);
  const configFile = files.has('docs.json') ? 'docs.json' : 'mint.json';
  if (!files.has(configFile)) throw new Error('Neither docs.json nor mint.json found in ' + sourceDir);
  const read = (file: string) => readFileSync(join(sourceDir, file), 'utf8');
  const warnConfig = (message: string) => warnings.push(configFile + ': ' + message);
  const mint = readConfig(configFile, settings, read, warnConfig);
  const { config, restricted, sourcePages, accessWarnings, partial } = publicationPlan(mint, files, read, warnConfig, warnings);
  const navIds = new Set(pageIds(config.navigation ?? []));
  const pages = new Map<string, string>();
  for (const file of files) {
    if (!/\.mdx?$/i.test(file)) continue;
    const id = file.replace(/\.mdx?$/i, '');
    if (/^_?snippets\//.test(id) && !navIds.has(id)) continue;
    if (pages.has(id)) warnConfig('Duplicate page: ' + id + '. Using ' + file);
    pages.set(id, file);
  }

  let prefix = '';
  const dirs: string[] = config.versioning?.versions ?? config.i18n?.locales ?? [];
  if (dirs.length) {
    if (dirs.every(dir => [...pages.keys()].some(id => id.startsWith(dir + '/'))) &&
        [...pages.keys()].every(id => dirs.includes(id.split('/')[0]) && id.includes('/')) &&
        (!config.i18n || dirs.length > 1)) {
      prefix = (config.versioning?.current ?? config.i18n.defaultLocale) + '/';
    } else {
      warnConfig('Pages outside version or language folders. Kept the groups and original URLs');
      delete config.versioning;
      delete config.i18n;
    }
  }
  function omitted(id: string) {
    return matches(restricted, id) || restricted.has(id.normalize() + '/index');
  }
  for (const id of navIds) {
    if (!omitted(id) && !pages.has(id) && !pages.has(id + '/index') && id !== 'api-reference') warnConfig('Missing navigation page: ' + id);
  }

  const routes = new Map<string, string>();
  const used = new Set(pages.keys());
  for (const id of pages.keys()) {
    if (/^[\w./-]+$/.test(id)) continue;
    const base = id.replace(/[^\w./-]+/gu, '-');
    let route = base;
    for (let n = 2; used.has(route); n++) route = base + '-' + n;
    warnings.push(pages.get(id) + ': changed unsupported path to /' + route);
    used.add(route);
    routes.set(id, route);
  }
  function routeId(id: string) {
    const path = routes.get(id) ?? id;
    return path.startsWith(prefix) ? path.slice(prefix.length) : path;
  }
  function updateNavigation(entries: NavigationGroup['pages']): NavigationGroup['pages'] {
    return entries.filter(entry => typeof entry !== 'string' || !omitted(entry)).map(entry => typeof entry !== 'string'
      ? { ...entry, pages: updateNavigation(entry.pages) }
      : routeId(entry).replace(/\/index$/, '')).filter(entry => typeof entry === 'string' || entry.pages.length);
  }
  if (config.navigation) config.navigation = updateNavigation(config.navigation);

  const copied = new Set<string>();
  function copy(file: string, destination: string) {
    if (copied.has(destination)) return;
    if (destination.startsWith('public/') && !assetTypes.test(file)) {
      warnings.push(file + ': Review before publishing: copied a file that is not an image, media file, font or document');
    }
    output.add(destination, { source: join(sourceDir, file) });
    copied.add(destination);
  }

  // Mintlify inserts hyphens where rehype-slug removes punctuation. Only
  // rewrite an anchor if there is a single unambiguous match.
  const ids = new Map<string, Set<string>>();
  function fragment(from: string, to: string, suffix: string) {
    if (!suffix.startsWith('#') || suffix.length === 1) return suffix;
    if (!ids.has(to)) {
      try {
        const expanded = convert(to, [], true);
        const tree = mdxParser.runSync(mdxParser.parse(expanded));
        ids.set(to, collectPageLinks(tree).anchors);
      } catch {
        // Conversion reports malformed source, and may still recover the page.
        ids.set(to, new Set());
      }
    }
    const anchors = ids.get(to)!;
    let id: string;
    try { id = decodeURIComponent(suffix.slice(1)); } catch { return suffix; }
    if (anchors.has(id)) return suffix;
    const key = (s: string) => s.toLowerCase().replace(/[^\p{Letter}\p{Number}]/gu, '');
    const matches = [...anchors].filter(anchor => key(anchor) && key(anchor) === key(id));
    if (matches.length === 1) return '#' + encodeURIComponent(matches[0]);
    warnings.push(from + ': could not match: ' + suffix + ' in ' + to);
    return suffix;
  }

  function decodePath(path: string) {
    try { return decodeURIComponent(path); } catch { return path; }
  }

  const redirects = new Map<string, string>();
  const keptRedirects: { from: string; to: string }[] = [];
  for (const rule of config.redirects ?? []) {
    if (!/^(?:[a-z]+:|\/\/)/i.test(rule.to)) {
      const [path] = rule.to.split(/[?#]/);
      const decoded = posix.resolve('/', decodePath(path)).slice(1).replace(/\.mdx?$/i, '');
      const id = pages.has(decoded) ? decoded : pages.has(decoded + '/index') ? decoded + '/index'
        : posix.resolve('/', path).slice(1).replace(/\.mdx?$/i, '');
      if (omitted(decoded)) {
        warnConfig('Skipped redirect to restricted page: ' + rule.to);
        continue;
      }
      rule.to = '/' + routeId(id).replace(/\/index$/, '') + rule.to.slice(path.length);
    }
    keptRedirects.push(rule);
    redirects.set(rule.from.replace(/\/$/, ''), rule.to);
    if (rule.to === '/index') rule.to = '/';
  }

  if (config.redirects) config.redirects = keptRedirects;

  if (prefix) {
    for (const id of pages.keys()) {
      if (!id.startsWith(prefix)) continue;
      const from = '/' + id.replace(/\/index$/, '');
      const to = '/' + routeId(id).replace(/(^|\/)index$/, '');
      if (redirects.has(from)) continue;
      (config.redirects ??= []).push({ from, to });
      redirects.set(from, to);
    }
  }

  function rewrite(file: string, value: string, asset: boolean) {
    if (value.startsWith('#')) return fragment(file, file, value);
    if (/^(?:[a-z]+:|\/\/|\?)/i.test(value) || !value) return value;
    const [path] = value.split(/[?#]/);
    const suffix = value.slice(path.length);
    const decoded = decodePath(path);
    const relative = posix.resolve('/', posix.dirname(file), decoded).slice(1);
    const root = decoded.replace(/^\/+/, '');
    for (const candidate of [relative, root]) {
      const id = candidate.replace(/\.mdx?$/i, '').replace(/\/$/, '') || 'index';
      if (omitted(id)) {
        warnings.push(file + ': Removed link to restricted page: ' + value);
        return '';
      }
      if (!asset && (pages.has(id) || pages.has(id + '/index'))) {
        const route = routeId(pages.has(id) ? id : id + '/index');
        const target = pages.get(id) ?? pages.get(id + '/index')!;
        return '/' + route.replace(/(^|\/)index$/, '') + fragment(file, target, suffix);
      }
      const destination = redirects.get('/' + id);
      if (!asset && destination) return destination + suffix;
      const local = files.has(candidate) ? candidate : 'public/' + candidate;
      if (files.has(local) && !/\.mdx?$/i.test(local)) {
        copy(local, 'public/' + local);
        return '/' + encodeURI(local) + suffix;
      }
    }
    if (asset) warnings.push(file + ': missing asset: ' + value);
    else if (value !== '/') {
      warnings.push(file + ': unresolved link: ' + value);
    }
    return value;
  }

  for (const key of ['logo', 'favicon']) {
    const image = key === 'logo' ? mint.logo : mint.favicon;
    if (typeof image === 'object' && image.dark && image.light &&
        !/^(?:https?:)?\/\//.test(image.light) && !files.has(image.light.replace(/^\/+/, '')) &&
        files.has(image.dark.replace(/^\/+/, ''))) {
      warnConfig('Missing image: ' + image.light + '. Using ' + image.dark);
      config[key] = image.dark;
    }
    if (config[key]) config[key] = rewrite(configFile, config[key], true);
  }
  for (const link of config.topNav ?? []) link.href = rewrite(configFile, link.href, false);
  if (config.topNav) config.topNav = config.topNav.filter((link: { href: string }) => link.href);

  if (config.api) {
    const spec = config.api.spec.replace(/^\/+/, '');
    if (files.has(spec) && /\.(ya?ml|json)$/i.test(spec)) {
      config.api.spec = 'specs/' + spec;
      copy(spec, config.api.spec);
    } else {
      warnConfig('OpenAPI needs a local JSON or YAML file: ' + spec);
      delete config.api;
    }
  }

  function convert(file: string, stack: string[] = [], forHeadings = false,
    props: Record<string, string> = {}, budget = { remaining: 128 }, children?: () => string): string {
    const warn = (message: string) => {
      if (!forHeadings) warnings.push([...stack, file].join(' → ') + ': ' + message);
    };
    const page = sourcePages.get(file)!;
    const data = { ...page.data };
    let blocks = 0;
    const { converted } = convertMintlifyContent(page.body, {
      warn, props, children,
      restricted(reason) {
        if (forHeadings) return;
        if (reason === 'Visibility') blocks++;
        else accessWarnings.add('Access warning: ' + file + ' — ' + reason);
      },
      url: forHeadings ? undefined : (value, asset) => rewrite(file, value, asset),
      snippet(path, values, insertChildren) {
        const candidates = [posix.resolve('/', posix.dirname(file), path).slice(1), path.replace(/^\/+/, ''), posix.join('snippets', path), posix.join('_snippets', path)];
        if (candidates.some(candidate => matches(restricted, candidate))) {
          if (!forHeadings) accessWarnings.add('Access warning: ' + file + ' uses a restricted snippet. Skipped ' + path + '.');
          return null;
        }
        const local = candidates.find(candidate => files.has(candidate) && /\.mdx?$/i.test(candidate));
        if (!local || stack.includes(local) || local === file || stack.length >= 16) return;
        if (--budget.remaining < 0) {
          warn('Snippet expansion limit reached for: ' + path);
          return;
        }
        return convert(local, [...stack, file], forHeadings, values, budget, insertChildren);
      },
    });
    if (blocks) accessWarnings.add('Access warning: ' + [...stack, file].join(' → ') + ' — skipped ' + blocks +
      ' Visibility block(s) for signed-in readers, groups or an unknown audience.');
    const fields = ['public', 'title', 'description', 'sidebarTitle', 'sidebar-title', 'icon', 'hidden', 'tags', 'badge',
      'draft', 'redirect_from', 'api', 'openapi', 'url'];
    for (const key of Object.keys(data)) {
      if (stack.length || !fields.includes(key)) warn('Tome does not use frontmatter field: ' + key);
    }
    if (stack.length) return converted;
    const id = file.replace(/\.mdx?$/i, '');
    const visible = navIds.has(id) || navIds.has(id.replace(/\/index$/, ''));
    // Mintlify sites often leave the home page out of the menu, but it still belongs in search and the sitemap.
    const home = id === 'index' || dirs.some(dir => id === dir + '/index');
    if (!visible && !home && mint.seo?.indexing !== 'all') data.hidden = true;
    let content = converted;
    for (const key of ['openapi', 'api', 'url']) {
      const value = data[key];
      if (value == null) continue;
      if (typeof value !== 'string') {
        warn('Cannot convert frontmatter field: ' + key);
        continue;
      }
      if (key === 'url') {
        const href = rewrite(file, value, false);
        if (!href) {
          delete data.url;
          continue;
        }
        content = '[' + asText(value) + '](<' + encodeURI(href) + '>)\n\n' + content;
        warn('Kept url as a link: ' + value);
        continue;
      }
      const endpoint = value.replace(/^\S+\s+(?=(GET|PUT|PATCH|POST|DELETE|HEAD|OPTIONS) )/i, '');
      content = '\n' + codeFence(endpoint, 'http') + '\n\n' + content;
      if (!data.title) data.title = endpoint;
      if (config.api) content += '\n\n[API reference](/api)\n';
      warn('Kept ' + key + ' operation as text: ' + value);
    }
    // Keep a leading Markdown rule in the body from becoming frontmatter on the next read.
    if (!Object.keys(data).length && !/^\uFEFF?---/.test(content)) return content;
    return '---\n' + stringify(data, { version: '1.1' }) + '---\n' + content;
  }

  for (const [id, file] of pages) {
    const name = (routes.get(id) ?? id) + '.mdx';
    const content = convert(file);
    output.add(join('pages', name), content);
    convertedFiles.push(name);
  }
  const unlinked: string[] = [];
  for (const file of files) {
    if (!/^(images|static|public)\//.test(file) || /\.mdx?$/i.test(file)) continue;
    if (copied.has('public/' + file)) continue;
    if (!assetTypes.test(file) && !extraTypes.test(file)) warnings.push(file + ': Skipped unsupported static file');
    else if (lstatSync(join(sourceDir, file)).size >= 20_000_000) warnings.push(file + ': Skipped static file of 20 MB or more');
    else if (partial || accessWarnings.size) unlinked.push(file);
    else copy(file, 'public/' + file);
  }
  if (unlinked.length) {
    accessWarnings.add('Access warning: Skipped ' + unlinked.length + ' file(s) that no public page links to, because this site uses access rules: ' +
      unlinked.slice(0, 10).join(', ') + (unlinked.length > 10 ? ' and ' + (unlinked.length - 10) + ' more' : '') + '.');
  }
  const homePages = convertedFiles.filter(name => name.startsWith(prefix)).map(name => name.slice(prefix.length));
  const order = [...navIds].filter(id => id.startsWith(prefix)).map(routeId);
  output.add('tome.config.js', 'export default ' + JSON.stringify(config, null, 2) + ';\n');
  output.finish(options.dryRun, config.name ?? 'Documentation', homePages, order, prefix);
  warnings.unshift(...accessWarnings);
  return { pages: pages.size, redirects: config.redirects?.length ?? 0, warnings, convertedFiles };
}
