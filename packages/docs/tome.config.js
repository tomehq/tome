/** @type {import('@tomehq/core').TomeConfig} */
export default {
  name: "Tome",
  baseUrl: "https://www.tome.center",
  favicon: "https://www.tome.center/favicon.png",
  basePath: "/docs/",
  theme: {
    preset: "editorial",
    mode: "auto",
  },
  banner: {
    text: "New: readers can ask your docs a question and get an answer with sources.",
    link: "/docs/guides/ai-search",
    dismissible: true,
  },
  socialLinks: [
    { platform: "github", url: "https://github.com/tomehq/tome" },
    { platform: "twitter", url: "https://x.com/tomedocs" },
  ],
  topNav: [
    { label: "Home", href: "/" },
    { label: "Dashboard", href: "/dashboard" },
  ],
  versioning: {
    current: "v3",
    versions: ["v3", "v2", "v1"],
  },
  navigation: [
    {
      group: "Getting Started",
      pages: ["index", "quickstart", "installation", "project-structure"],
    },
    {
      group: "Core Concepts",
      pages: ["configuration", "pages-routing", "components", "theming"],
    },
    {
      group: "API Reference",
      pages: ["api-overview", "api-endpoints", "api-auth"],
    },
    {
      group: "Guides",
      pages: [
        "guides/search",
        "guides/versioning",
        "guides/migration",
        "guides/redirects",
        {
          group: "Writing",
          pages: [
            "guides/editor",
            "guides/draft-pages",
            "guides/snippets",
            "guides/code-blocks",
            "guides/docs-updates",
          ],
        },
        {
          group: "Customization",
          pages: [
            "guides/configuration",
            "guides/custom-theme",
            "guides/white-label",
          ],
        },
        {
          group: "API Docs",
          pages: [
            "guides/api-reference",
            "guides/asyncapi",
            "guides/api-diff",
            "guides/typedoc",
          ],
        },
        {
          group: "Access",
          pages: [
            "guides/password-protection",
            "guides/sso",
            "guides/rbac",
          ],
        },
        {
          group: "Cloud & Analytics",
          pages: [
            "guides/plans",
            "guides/ai-search",
            "guides/feedback-widget",
            "guides/search-analytics",
            "guides/third-party-analytics",
          ],
        },
        {
          group: "Integrations",
          pages: [
            "guides/mcp",
            "guides/content-negotiation",
            "guides/plugins",
            "guides/content-sources",
          ],
        },
      ],
    },
    {
      group: "Tutorials",
      pages: [
        "tutorials/first-site",
        "tutorials/deploy-to-cloud",
      ],
    },
    {
      group: "Reference",
      pages: [
        "reference/cli",
        "reference/components",
        "reference/config",
        "reference/frontmatter",
        "reference/theme-presets",
      ],
    },
    {
      group: "Concepts",
      pages: [
        "concepts/architecture",
        "concepts/file-routing",
      ],
    },
    {
      group: "CLI",
      pages: ["cli"],
    },
  ],
};
