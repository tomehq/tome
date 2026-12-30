type Spec = string | { source?: string | string[]; directory?: string };
type Specs = Spec | Spec[];

type Nav = {
  product?: string;
  item?: string;
  hidden?: boolean;
  public?: boolean;
  page?: string;
  products?: Nav[];
  productGroups?: Nav[];
  menu?: Nav[];
  group?: string;
  tab?: string;
  anchor?: string;
  dropdown?: string;
  version?: string;
  language?: string;
  default?: boolean;
  href?: string;
  root?: string;
  pages?: (Nav | string)[];
  groups?: Nav[];
  tabs?: Nav[];
  anchors?: Nav[];
  dropdowns?: Nav[];
  versions?: Nav[];
  languages?: Nav[];
  global?: Nav;
  openapi?: Specs;
};

type Link = { label?: string; href?: string; type?: string };
type LegacyLink = { name: string; url: string };
type Image = string | { light?: string; dark?: string };

export type MintConfig = {
  seo?: { indexing?: string };
  name?: string;
  logo?: Image;
  favicon?: Image;
  colors?: { primary?: string; light?: string; dark?: string; background?: Image };
  navigation?: Nav | Nav[];
  topbarLinks?: LegacyLink[];
  topbarCtaButton?: LegacyLink;
  tabs?: LegacyLink[];
  navbar?: { links?: Link[]; primary?: Link };
  footer?: { socials?: Record<string, string> };
  footerSocials?: Record<string, string>;
  redirects?: { source: string; destination: string }[];
  openapi?: Specs;
  api?: {
    openapi?: Specs;
    baseUrl?: string;
    auth?: { method?: string; name?: string };
    playground?: { display?: string };
  };
};

export type NavigationGroup = { group: string; pages: (string | NavigationGroup)[] };

export function parseMintConfig(json: string): MintConfig {
  try {
    return JSON.parse(json);
  } catch (err) {
    throw new Error('Failed to parse mint.json or docs.json: ' + String(err));
  }
}

function pageId(path: string) {
  return path.split('/').filter(Boolean).join('/').replace(/\.mdx?$/, '') || 'index';
}

function unused(object: object | undefined, used: string[], prefix: string, warn: (message: string) => void) {
  for (const key of Object.keys(object ?? {})) {
    if (!used.includes(key)) warn('Skipped setting: ' + prefix + key);
  }
}

const collections = ['pages', 'groups', 'tabs', 'anchors', 'dropdowns', 'versions', 'languages', 'products', 'productGroups', 'menu'] as const;

// A navigation "groups" array normally contains sections. A list of group
// names or an include/exclude rule instead limits who can read the section.
export function navigationAccess(config: MintConfig) {
  const restricted = new Set<string>();
  const published = new Set<string>();
  function walk(nav: Nav, parent?: boolean) {
    const groups = nav.groups;
    const gated = groups !== undefined && (!Array.isArray(groups) || groups.some(item =>
      typeof item === 'string' || 'includes' in item || 'excludes' in item));
    const access = gated || parent === false ? false : nav.public ?? parent;
    function mark(path: string) {
      if (access === undefined || /^https?:/.test(path)) return;
      const id = pageId(path.split(/[?#]/)[0]);
      (access ? published : restricted).add(id.normalize());
    }
    if (nav.page) mark(nav.page);
    if (nav.root) mark(nav.root);
    if (nav.href) mark(nav.href);
    for (const spec of [nav.openapi ?? []].flat()) {
      for (const file of [typeof spec === 'string' ? spec : spec.source ?? []].flat()) mark(file);
    }
    for (const key of collections) {
      if (gated && key === 'groups') continue;
      for (const child of nav[key] ?? []) {
        if (typeof child === 'string') mark(child);
        else walk(child, access);
      }
    }
    if (nav.global) walk(nav.global, access);
    // Keep restricted labels, links and specifications out of the generated config.
    if (access === false) {
      for (const key of collections) delete nav[key];
      delete nav.page;
      delete nav.global;
      delete nav.href;
      delete nav.root;
      delete nav.openapi;
      nav.hidden = true;
    }
  }
  if (config.navigation) walk(Array.isArray(config.navigation) ? { groups: config.navigation } : config.navigation);
  return { restricted, published };
}

function readNavigation(config: MintConfig, warn: (message: string) => void) {
  function sources(spec?: Specs): string[] {
    return [spec ?? []].flat().flatMap(item => {
      if (typeof item === 'string') return item;
      unused(item, ['source'], 'openapi.', warn);
      return item.source ?? [];
    });
  }
  const links: Link[] = [];
  const specs = [...sources(config.openapi), ...sources(config.api?.openapi)];
  const root = Array.isArray(config.navigation) ? { groups: config.navigation } : config.navigation ?? {};

  function entries(nav: Nav, parentHidden = false): NavigationGroup['pages'] {
    const hide = parentHidden || !!nav.hidden;
    unused(nav, [...collections, 'group', 'tab', 'anchor', 'dropdown', 'version', 'language', 'product', 'item',
      'href', 'root', 'page', 'global', 'openapi', 'hidden', 'public', 'default'], 'navigation.', warn);
    const pages: NavigationGroup['pages'] = [];
    if (nav.root) pages.push(pageId(nav.root));
    if (nav.page) pages.push(pageId(nav.page));
    const localSpecs = sources(nav.openapi);
    if (localSpecs.length) {
      specs.push(...localSpecs);
      if (localSpecs.includes(specs[0])) pages.push('api-reference');
    }
    for (const key of collections) {
      for (const child of nav[key] ?? []) {
        if (typeof child === 'string') {
          if (/^https?:/.test(child)) {
            if (!hide) links.push({ label: child, href: child });
          } else pages.push(pageId(child));
          continue;
        }
        const label = child.group ?? child.tab ?? child.anchor ?? child.dropdown ?? child.product ?? child.item ?? child.version ?? child.language;
        if (child.href && !hide && !child.hidden) links.push({ label: label ?? child.href, href: child.href });
        const nested = entries(child, hide);
        if (child.hidden || hide) continue;
        if (child.page) pages.push(...nested);
        else if (nested.length) pages.push({ group: label ?? 'Docs', pages: nested });
        else if (!child.href && !child.openapi) warn('No pages or link for: ' + JSON.stringify(child));
      }
    }
    if (nav.global) pages.push(...entries(nav.global, hide));
    return hide ? [] : pages;
  }

  const navigation: NavigationGroup[] = [];
  let loose: NavigationGroup | undefined;
  for (const entry of entries(root)) {
    if (typeof entry === 'string') {
      if (!loose) navigation.push(loose = { group: 'Docs', pages: [] });
      loose.pages.push(entry);
    } else {
      loose = undefined;
      navigation.push(entry);
    }
  }
  return { navigation, links, specs: [...new Set(specs)], root };
}

export function convertMintNavigation(navigation: MintConfig['navigation']): NavigationGroup[] {
  return readNavigation({ navigation }, () => {}).navigation;
}

export function convertMintConfig(config: MintConfig, warn: (message: string) => void = () => {}) {
  unused(config, ['$schema', 'name', 'logo', 'favicon', 'colors', 'navigation', 'topbarLinks', 'tabs', 'topbarCtaButton',
    'navbar', 'footer', 'footerSocials', 'redirects', 'openapi', 'api', 'seo'], '', warn);
  unused(config.seo, ['indexing'], 'seo.', warn);
  unused(config.colors, ['primary'], 'colors.', warn);
  unused(config.navbar, ['links', 'primary'], 'navbar.', warn);
  unused(config.footer, ['socials'], 'footer.', warn);
  unused(config.api, ['openapi', 'baseUrl', 'auth', 'playground'], 'api.', warn);
  unused(config.api?.auth, config.api?.auth?.method === 'key' ? ['method', 'name'] : ['method'], 'api.auth.', warn);
  unused(config.api?.playground, config.api?.playground?.display === 'none' ? ['display'] : [], 'api.playground.', warn);
  const tome: Record<string, any> = {};
  if (config.name) tome.name = config.name;
  for (const key of ['logo', 'favicon'] as const) {
    const image = config[key];
    if (image && typeof image !== 'string') unused(image, [image.light ? 'light' : 'dark'], key + '.', warn);
    if (image) tome[key] = typeof image === 'string' ? image : image.light ?? image.dark;
  }
  let color = config.colors?.primary?.replace(/^#/, '');
  if (color?.length === 3) color = color.split('').map(c => c + c).join('');
  if (color && /^[a-f0-9]{6}$/i.test(color)) tome.theme = { accent: '#' + color };
  else if (color) warn('Unsupported primary color: ' + color);

  const { navigation, links, specs, root } = readNavigation(config, warn);
  if (navigation.length) tome.navigation = navigation;
  // Tome only discovers pages inside version/locale directories when a switcher is enabled.
  for (const key of ['versions', 'languages'] as const) {
    const items = root[key];
    if (!items?.length) continue;
    const ids = items.map(item => item.version ?? item.language ?? '');
    const current = ids[Math.max(0, items.findIndex(item => item.default))];
    if (ids.some(id => !/^[\w-][\w.-]*$/.test(id)) || items.some(item => item.href)) {
      warn('Keeping ' + key + ' as navigation groups and links');
    } else if (key === 'versions') tome.versioning = { current, versions: ids };
    else tome.i18n = { defaultLocale: current, locales: ids, fallback: false };
  }

  for (const item of [...config.topbarLinks ?? [], ...config.tabs ?? [], config.topbarCtaButton]) {
    unused(item, ['name', 'url'], 'topbar.', warn);
    if (item) links.push({ label: item.name, href: item.url });
  }
  links.push(...config.navbar?.links ?? []);
  if (config.navbar?.primary) links.push(config.navbar.primary);
  if (links.length) {
    for (const link of links) unused(link, ['label', 'href', 'type'], 'navbar.links.', warn);
    tome.topNav = links.flatMap(({ label, href, type }) => {
      if (href) return [{ label: label ?? (type === 'github' ? 'GitHub' : type ?? href), href }];
      warn('Navbar item has no link: ' + (label ?? type));
      return [];
    });
  }

  if (config.footerSocials && config.footer?.socials) warn('Skipped setting: footerSocials in favor of footer.socials');
  const socials = config.footer?.socials ?? config.footerSocials;
  if (socials) {
    tome.socialLinks = Object.entries(socials).flatMap(([key, url]) => {
      if (!URL.canParse(url)) {
        warn('Invalid social URL for: ' + key);
        return [];
      }
      const platform = key === 'x' ? 'twitter' : key;
      return ['github', 'twitter', 'discord', 'linkedin', 'youtube', 'mastodon', 'bluesky'].includes(platform)
        ? [{ platform, url }] : [{ platform: 'custom', label: key, url }];
    });
  }
  if (config.redirects?.length) {
    tome.redirects = config.redirects.flatMap(rule => {
      unused(rule, ['source', 'destination'], 'redirects.', warn);
      if (/[*:]/.test(rule.source)) {
        warn('Skipped wildcard redirect: ' + rule.source);
        return [];
      }
      return [{ from: rule.source, to: rule.destination }];
    });
  }

  if (specs.length) {
    tome.api = { spec: specs[0] };
    if (config.api?.baseUrl) tome.api.baseUrl = config.api.baseUrl;
    if (config.api?.playground?.display === 'none') tome.api.playground = false;
    const auth = config.api?.auth;
    if (auth?.method === 'bearer') tome.api.auth = { type: 'bearer' };
    else if (auth?.method === 'key') tome.api.auth = { type: 'apiKey', header: auth.name };
    else if (auth?.method) warn('Unsupported API authentication: ' + auth.method);
    for (const extra of specs.slice(1)) warn('Tome supports one OpenAPI reference. Skipped: ' + extra);
  } else {
    if (config.api?.baseUrl) warn('API base URL requires an OpenAPI spec');
    if (config.api?.auth) warn('Skipped setting: api.auth because there is no OpenAPI spec');
    if (config.api?.playground) warn('Skipped setting: api.playground because there is no OpenAPI spec');
  }
  return tome;
}
