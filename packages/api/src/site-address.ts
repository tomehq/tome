const LABEL = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isProjectSlug(value: unknown): value is string {
  return typeof value === "string" && value.length <= 63 && LABEL.test(value)
    && !["api", "www", "xn"].includes(value);
}

export function parseSiteLabel(label: string) {
  const [slug, branchSlug, extra] = label.split("--");
  if (label.length > 63 || !isProjectSlug(slug) || extra !== undefined) return null;
  if (branchSlug !== undefined && !LABEL.test(branchSlug)) return null;
  return { slug, branchSlug };
}

export function sitePrefix(slug: string, previewDeploymentId?: string): string {
  return previewDeploymentId ? `previews/${slug}/${previewDeploymentId}` : `sites/${slug}`;
}

export function siteUrl(slug: string, branchSlug?: string | null): string {
  const label = branchSlug ? `${slug}--${branchSlug}` : slug;
  return `https://${label}.tome.center`;
}

export async function previewBranchSlug(slug: string, branch: string): Promise<string | null> {
  const normalized = branch.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const available = 63 - slug.length - 2;
  if (!normalized || available < 1) return null;
  if (normalized.length <= available) return normalized;

  // Keep at least one character, a separator and eight hex digits.
  if (available < 10) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(branch));
  const hash = Array.from(new Uint8Array(digest, 0, 4), (n) => n.toString(16).padStart(2, "0")).join("");
  return normalized.slice(0, available - 9).replace(/-$/, "") + "-" + hash;
}
