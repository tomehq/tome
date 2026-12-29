import type { TomeConfig } from "./config.js";

/** Prefixes for local paths and public URLs, without a trailing slash. */
export function getSiteAddress({ basePath = "", baseUrl }: TomeConfig) {
  basePath = basePath.replace(/\/$/, "");
  const url = baseUrl ? URL.parse(baseUrl) : null;
  // Config accepts arbitrary strings. Only publish absolute HTTP(S) URLs.
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
    return { basePath, siteUrl: basePath, hasBaseUrl: false };
  }

  const path = url.pathname.replace(/\/$/, "");
  const siteUrl = url.origin + (path.endsWith(basePath) ? path : path + basePath);
  return { basePath, siteUrl, hasBaseUrl: true };
}
