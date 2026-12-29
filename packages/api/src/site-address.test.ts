import { describe, expect, it } from "vitest";
import { isProjectSlug, parseSiteLabel, previewBranchSlug } from "./site-address.js";

describe("project slugs", () => {
  it.each(["a", "0", "docs-2", "a".repeat(63)])("accepts %s", (slug) => {
    expect(isProjectSlug(slug)).toBe(true);
  });

  it.each(["", "api", "www", "xn", "-a", "a-", "a--b", "a/b", "a.b", "A", "a_b", "a".repeat(64), 1])
    ("rejects %s", (slug) => {
      expect(isProjectSlug(slug)).toBe(false);
    });
});

describe("preview addresses", () => {
  it.each([
    ["main", "main"],
    ["develop", "develop"],
    ["feature/add-auth", "feature-add-auth"],
    ["feature_new_thing", "feature-new-thing"],
    ["Feature/MyBranch", "feature-mybranch"],
    ["feat@#$%special", "feat-special"],
    ["-feature-", "feature"],
    ["/feature/", "feature"],
    ["dependabot/npm_and_yarn/lodash", "dependabot-npm-and-yarn-lodash"],
    ["", null],
  ])("normalizes branch %j for the preview URL", async (branch, expected) => {
    expect(await previewBranchSlug("docs", branch)).toBe(expected);
  });

  it("parses one unambiguous preview label", () => {
    expect(parseSiteLabel("my-docs--feat-1")).toEqual({ slug: "my-docs", branchSlug: "feat-1" });
    for (const label of ["a--", "a---b", "a--b--c", "xn--b", "a--b/c", "a--" + "b".repeat(61)]) {
      expect(parseSiteLabel(label)).toBeNull();
    }
  });

  it("hashes the full branch name when shortening the label", async () => {
    const prefix = "abc/".repeat(20);
    const slug = await previewBranchSlug("docs", prefix + "one");
    expect(slug).toMatch(/^[a-z0-9-]+-[a-f0-9]{8}$/);
    expect(slug).not.toBe(await previewBranchSlug("docs", prefix + "two"));
    expect(parseSiteLabel("docs--" + slug)).toBeTruthy();
    expect(await previewBranchSlug("a".repeat(60), "x")).toBe("x");
    expect(await previewBranchSlug("a".repeat(60), prefix)).toBeNull();
  });
});
