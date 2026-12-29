---
title: Multi-Version Docs
description: How to maintain multiple versions of your documentation with Tome's built-in versioning system.
icon: layers
---

Tome supports maintaining multiple versions of your documentation side by side. This is useful for libraries and APIs that need to document breaking changes across major versions.

## Directory structure

Organize your pages by version using subdirectories:

```text
pages/
├── current/          # Latest version
│   ├── index.md
│   ├── quickstart.md
│   └── api.md
├── v1.0/             # Previous version
│   ├── index.md
│   ├── quickstart.md
│   └── api.md
└── v0.9/             # Older version
    ├── index.md
    └── api.md
```

## Configuration

Add the `versioning` section to your config:

```javascript
export default {
  name: "My Docs",
  versioning: {
    current: "v2.0",
    versions: ["v2.0", "v1.0", "v0.9"],
  },
};
```

| Field | Type | Description |
|-------|------|-------------|
| `current` | string | The label for the current (latest) version |
| `versions` | string[] | All available versions, newest first |

## URL mapping

| Directory | URL |
|-----------|-----|
| `pages/current/index.md` | `/` |
| `pages/current/api.md` | `/api` |
| `pages/v1.0/index.md` | `/v1.0/` |
| `pages/v1.0/api.md` | `/v1.0/api` |

The `current` directory always serves at the root — no version prefix. Older versions are prefixed with their version string.

## Version switcher

At widths of 960 pixels or more, use the version and language selectors in the header. On narrower screens, open the sidebar to reach both selectors, the top navigation links, and social links.

When you switch versions or languages, Tome opens the same page if available. Otherwise it opens the start page for that version and language, or their first visible page if there is no start page. Include an `index.md` or `index.mdx` in each folder.

If you use both features, put versions inside each language folder. For example, `pages/ar/v1/index.md` appears at `/ar/v1` when Arabic is a secondary language. This layout keeps the version in the URL even for the current version.

## Best practices

- Keep the `current` directory as your working copy
- Copy `current` to a versioned directory (e.g., `v2.0`) when you cut a release
- Remove pages from old versions that no longer apply rather than leaving stale content
- Use the same page IDs across versions so the version switcher can navigate between them
