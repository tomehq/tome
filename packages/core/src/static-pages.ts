import rehypeRaw from "rehype-raw";
import { unified } from "unified";
import { visit } from "unist-util-visit";

import { generateOgMetaTags } from "./og-image.js";
import { getSiteAddress } from "./site-address.js";
import type { Render } from "./renderer.js";
import type { TomeConfig } from "./config.js";
import type { PageRoute } from "./routes.js";

export function escapeHtml(text: string) {
  return String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function scriptJson(value: unknown) {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

type Page = PageRoute & { page: { text: string } };

export function homeRoute<T extends PageRoute>(pages: T[]) {
  return pages.find(page => page.urlPath === "/") ?? pages.find(page => !page.frontmatter.hidden);
}

export function isRemoteMdx(page: PageRoute) {
  return page.isMdx && page.filePath.startsWith("__remote__/");
}

async function pageMarkup(config: TomeConfig, page?: Page, render?: Render) {
  const id = page?.id ?? "";
  const lang = page?.locale || config.i18n?.defaultLocale || "en";
  const dir = config.i18n?.localeDirs?.[lang] || "ltr";
  const title = escapeHtml(page ? page.frontmatter.title || "Untitled" : "Page not found");
  let markup = "";
  if (render) {
    try {
      markup = await render(id);
    } catch (error) {
      const cause = error instanceof Error && error.cause ? error.cause : error;
      const reason = cause instanceof Error ? cause.message : String(cause);
      console.warn(`[tome] Could not prerender ${page?.urlPath ?? "404.html"}: ${reason}. Using client rendering.`);
    }
  }
  const pagefind = page?.frontmatter.hidden ? "" : " data-pagefind-body";
  const hydrate = markup && !(page && isRemoteMdx(page)) ? ` data-tome-page="${escapeHtml(id)}"` : "";
  if (!markup) {
    markup = page
      ? `<div${pagefind} style="white-space:pre-wrap"><h1>${title}</h1>\n${escapeHtml(page.page.text)}</div>`
      : `<h1>Page not found</h1><a href="${escapeHtml(config.basePath || "/")}">Home</a>`;
  }

  const placeholder = /<div\s+id=["']tome-root["']\s*>\s*<\/div>/;
  return (html: string, duplicate = false) => {
    if (render && !placeholder.test(html)) {
      console.warn('[tome] Could not prerender index.html. Use an empty <div id="tome-root"></div> without other attributes.');
      return html;
    }
    if (config.i18n) {
      html = html.replace(/<html\b([^>]*)>/i, (_, attrs: string) =>
        `<html${attrs.replace(/\s+(?:lang|dir)=("[^"]*"|'[^']*')/gi, "")} lang="${escapeHtml(lang)}" dir="${escapeHtml(dir)}">`);
    } else {
      html = html.replace(/<html\b[^>]*>/i, tag =>
        /\slang\s*=/i.test(tag) ? tag : tag.slice(0, -1) + ` lang="${escapeHtml(lang)}">`);
    }
    const ignore = !page || page.frontmatter.hidden || duplicate ? ' data-pagefind-ignore="all"' : "";
    return html.replace(placeholder, () => `<div id="tome-root"${hydrate}${ignore}>${markup}</div>`);
  };
}

const presetFonts: Record<string, string[]> = {
  amber: ["Instrument Serif", "DM Sans", "JetBrains Mono"],
  editorial: ["Cormorant Garamond", "Bricolage Grotesque", "Fira Code"],
  cipher: ["Bodoni Moda", "Space Grotesk", "Source Code Pro"],
  mint: ["Inter", "Fira Code"],
  ocean: ["Outfit", "Inter", "JetBrains Mono"],
  rose: ["Playfair Display", "Source Sans 3", "Fira Code"],
  forest: ["Merriweather", "Nunito Sans", "Source Code Pro"],
  slate: ["Inter", "JetBrains Mono"],
  sunset: ["Sora", "DM Sans", "Fira Code"],
  carbon: ["Geist", "Geist Mono"],
};

const googleFonts = [
  "Instrument+Serif:ital@0;1",
  "DM+Sans:ital,wght@0,300;0,400;0,500;0,600;0,700;1,400",
  "JetBrains+Mono:wght@400;500;600",
  "Bricolage+Grotesque:wght@300;400;500;600;700",
  "Cormorant+Garamond:ital,wght@0,300;0,400;0,600;0,700;1,300;1,400;1,700",
  "Fira+Code:wght@400;500;600",
  "Bodoni+Moda:ital,wght@0,400;0,700;0,900;1,400",
  "Space+Grotesk:wght@400;500;600;700",
  "Source+Code+Pro:wght@400;500;600",
  "Inter:wght@300;400;500;600;700",
  "Outfit:wght@400;500;600;700",
  "Playfair+Display:wght@400;500;600;700",
  "Source+Sans+3:wght@400;500;600;700",
  "Merriweather:wght@400;500;600;700",
  "Nunito+Sans:wght@400;500;600;700",
  "Sora:wght@400;500;600;700",
  "Geist:wght@400;500;600;700",
  "Geist+Mono:wght@400;500;600;700",
];

function fontQuery(config: TomeConfig) {
  const preset = presetFonts[config.theme?.preset] ?? presetFonts.amber;
  const names = [...preset, ...Object.values(config.theme?.fonts ?? {})].map(name => name?.toLowerCase());
  return googleFonts.filter(font => names.includes(font.split(":")[0].replaceAll("+", " ").toLowerCase())).join("&family=");
}

export function firstPaint(config: TomeConfig) {
  const mode = config.theme?.mode || "auto";
  const dark = mode === "auto" ? 'matchMedia("(prefers-color-scheme: dark)").matches' : String(mode === "dark");
  // Fixed modes have no switch, so a saved choice only counts in "auto".
  const restore = mode === "auto" ? `try {
    const saved = localStorage.getItem("tome-theme");
    if (saved === "dark" || saved === "light") dark = saved === "dark";
  } catch {}` : "";
  const banner = config.banner?.text;
  const hash = banner && Array.from(banner).reduce((h, c) => ((h << 5) - h + c.charCodeAt(0)) | 0, 0).toString(36);
  return `<script>
(() => {
  let dark = ${dark};
  ${restore}
  if (dark) document.documentElement.classList.add("dark");
  else document.documentElement.classList.remove("dark");
})();
${hash ? `try{if(localStorage.getItem("tome-banner-dismissed")==="${hash}")document.documentElement.classList.add("tome-dismissed")}catch{}` : ""}
</script>
<link rel="stylesheet" media="print" onload="this.media='all'" href="https://fonts.googleapis.com/css2?family=${fontQuery(config)}&display=swap">`;
}

export function articleTag(config: TomeConfig, siteUrl: string, route: PageRoute) {
  const article = {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: route.frontmatter.title,
    description: route.frontmatter.description || undefined,
    url: siteUrl + route.urlPath,
    isPartOf: { "@type": "WebSite", name: config.name, url: siteUrl || undefined },
  };
  return `<script type="application/ld+json">${scriptJson(article)}</script>`;
}

function pageTags(config: TomeConfig, siteUrl: string, route?: PageRoute, html = "") {
  if (!route || route.frontmatter.hidden) return '<meta name="robots" content="noindex">';

  // Respect the project's own tags.
  const existing = new Set<string>();
  const document = unified().use(rehypeRaw).runSync({ type: "root", children: [{ type: "raw", value: html }] });
  visit(document, "element", ({ tagName, properties }) => {
    if (tagName !== "meta" && tagName !== "link") return;
    for (const key of [properties.name, properties.property, properties.rel].flat()) {
      if (key) existing.add(String(key).toLowerCase());
    }
  });
  const tags = [generateOgMetaTags(route, config, null, existing)];
  // Without a base URL, "/" would name the root of whichever domain serves the site.
  const addressable = getSiteAddress(config).hasBaseUrl || route.urlPath !== "/";
  if (addressable && !existing.has("canonical")) {
    tags.push(`<link rel="canonical" href="${escapeHtml(siteUrl + route.urlPath)}">`);
  }
  if (html && !existing.has("description")) {
    const description = route.frontmatter.description || `Documentation for ${config.name}`;
    tags.push(`<meta name="description" content="${escapeHtml(description)}">`);
  }
  tags.push(articleTag(config, siteUrl, route));
  return tags.join("\n");
}

interface PageOutput {
  config: TomeConfig;
  pages: Page[];
  siteUrl: string;
  head: string;
  entrySrc?: string;
  styles: (id?: string) => string;
  applyHead: (html: string) => string;
  emit: (fileName: string, source: string) => void;
}

export async function emitPages({ config, pages, siteUrl, head, entrySrc, styles, applyHead, emit }: PageOutput, render?: Render) {
  // Deferred modules delay the browser's first fragment scroll until the script
  // arrives. Load asynchronously after the root so readers can scroll right away.
  const viteEntry = entrySrc ? `<script type="module" crossorigin src="${escapeHtml(entrySrc)}"></script>` : "";
  const entry = viteEntry.replace(" crossorigin", " async crossorigin");
  const home = homeRoute(pages);
  const index = home && await pageMarkup(config, home, render);
  for (const route of [...pages, undefined]) {
    if (!render && !route) continue;
    const path = route?.urlPath.replace(/^\/+|\/+$/g, "");
    if (route && !path) continue;
    const title = route ? route.frontmatter.title || "Untitled" : "Page not found";
    const description = route?.frontmatter.description;
    const inject = index && route === home ? index : await pageMarkup(config, route, render);
    const html = [
      "<!DOCTYPE html><html><head>",
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">',
      `<title>${escapeHtml(title)} | ${escapeHtml(config.name)}</title>`,
      description ? `<meta name="description" content="${escapeHtml(description)}">` : "",
      pageTags(config, siteUrl, route),
      head, styles(route?.id),
      '</head><body><div id="tome-root"></div>',
      entry,
      '</body></html>',
    ].filter(Boolean).join("\n");
    emit(path ? `${path}/index.html` : "404.html", inject(render ? applyHead(html) : html));
  }

  // Vite transforms the project's own index.html after generateBundle.
  return (html: string) => {
    if (!home || !index) return html;
    if (render && viteEntry && html.includes(viteEntry) && html.includes("</body>")) {
      html = html.replace(viteEntry, "").replace("</body>", () => entry + "</body>");
    }
    const tags = pageTags(config, siteUrl, home, html);
    return index(html.replace("</head>", () => tags + styles(home.id) + "\n</head>"), home.urlPath !== "/");
  };
}
