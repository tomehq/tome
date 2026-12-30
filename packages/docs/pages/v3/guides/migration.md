---
title: Migrate from GitBook or Mintlify
description: Move your existing documentation to Tome with a single command. Covers content conversion, navigation, redirects, and assets.
icon: arrow-right-arrow-left
---

Run the migration command from a terminal. Use a separate output directory. Tome checks the planned files before it writes anything. If the source and output are the same directory or a file would be overwritten, the command stops. Use `--dry-run` to check the paths and review warnings without writing files. Tome prints access warnings in full before the summary. It groups other warnings by kind. Each group shows the total, up to ten details with counts, and the first three affected files. The most common details come first. If every detail is different, Tome shows three examples. Add `--verbose` for the full list.

GitBook, Mintlify, Docusaurus and VitePress imports include the files you need to install and build the site. When Tome adds components to Markdown, it escapes braces and stray angle brackets in prose so examples like `/users/{id}` stay readable. Tome keeps your index page. If there isn't one, it copies the first available page in the navigation to the home page and keeps the original URL.

## Migrate from GitBook

```bash
npx @tomehq/cli migrate gitbook ./path-to-gitbook-project ./my-new-docs
```

### What gets converted

| GitBook | Tome |
|---------|------|
| `SUMMARY.md` navigation | `tome.config.js` navigation array |
| `.gitbook.yaml` config | `tome.config.js` settings |
| `{% hint style="info" %}` | `<Callout type="info">` |
| `{% hint style="warning" %}` | `<Callout type="warning">` |
| `{% hint style="danger" %}` | `<Callout type="danger">` |
| `{% hint style="success" %}` | `<Callout type="tip">` |
| `{% tabs %}` / `{% tab %}` | `<Tabs>` / `<Tab>` |
| `{% code title="file.js" %}` | Fenced code block with title |
| `{% embed url="..." %}` | Plain markdown link |
| `.gitbook.yaml` redirects | `tome.config.js` redirects |
| Images / assets | Copied to `public/` |

### Options

```bash
# Output to a specific directory
npx @tomehq/cli migrate gitbook ./gitbook-docs --out ./my-new-docs

# Preview without writing files
npx @tomehq/cli migrate gitbook ./gitbook-docs ./my-new-docs --dry-run
```

### How it works

1. Reads `SUMMARY.md` for navigation structure and `.gitbook.yaml` for project settings
2. Walks all Markdown files and converts GitBook-specific syntax to Tome MDX components
3. Files containing converted JSX components are renamed from `.md` to `.mdx`
4. Copies static assets (images, `.gitbook/assets/`) to `public/`
5. Generates `tome.config.js` with navigation, redirects, and project name
6. Reports a summary of pages converted, redirects created, and any warnings

---

## Migrate from Mintlify

```bash
npx @tomehq/cli migrate mintlify ./mintlify-docs ./my-new-docs
cd my-new-docs
npm install
npm run build
npm run dev
```

You can also set the output directory with `--out`. Without an output directory, Tome writes to the current directory. To see the file count and warnings before writing any files, run this command.

```bash
npx @tomehq/cli migrate mintlify ./mintlify-docs ./my-new-docs --dry-run
```

Tome reads `docs.json` first and falls back to `mint.json`. It resolves relative `$ref` paths to JSON files inside the source directory, including JSON settings under `.mintlify/`. When collecting pages and assets, it skips symbolic links, dot directories, `node_modules`, `dist`, `README.md`, `LICENSE.md`, `CHANGELOG.md`, `CONTRIBUTING.md` and files excluded by `.mintignore`.

### Check access before publishing

**Keep the output private until you review it.** Tome cannot read [sign-in settings in the Mintlify dashboard](https://www.mintlify.com/docs/deploy/authentication-setup). If your whole site requires sign-in, the files alone may give no indication that a page is private. Anyone with the address can open a hidden page. Use `.mintignore` to exclude private files. Tome trims each rule, ignores letter case and matches equivalent Unicode spellings.

Tome skips pages and snippets with `groups` or `public: false`, pages under restricted navigation entries and pages with access rules it cannot read. If a page or group explicitly grants public access, Tome assumes the site is partially private. It imports only pages marked public or in public groups. A restriction takes priority. Review the list of skipped pages and links.

Tome keeps [Visibility](https://www.mintlify.com/docs/components/visibility) blocks for humans and signed-out readers. It skips blocks for signed-in readers, groups and unknown audiences. It also skips agent-only blocks because they do not appear on the website. If Tome cannot parse a page with a Visibility block, it skips the body and warns you.

By default, Tome marks pages outside the visible navigation as hidden, except the home page and the home pages for each language or version. This keeps them out of search, the sitemap and generated AI files. If a page appears in both hidden and visible groups, the visible group takes priority. If you set `seo.indexing` to `all` in Mintlify, Tome keeps unlisted pages searchable.

### What moves over

- Pages, groups, tabs, menus, products, anchors and dropdowns become ordered sidebar groups. Links to other sites move to the top navigation.
- Version and language selectors work when the pages live in matching folders. Tome adds redirects when it removes the default folder from page URLs. Otherwise, Tome keeps the groups and page paths.
- Tome imports navbar links, exact redirects, footer social links, the primary color, one logo and one favicon.
- Tome copies linked local files to `public/` and resolves relative paths from the page or snippet that uses them. It also copies unlinked files under `images/`, `static/` and `public/` at their original URL paths for [file types Mintlify serves](https://www.mintlify.com/docs/create/files), including Enterprise types. It skips unlinked files of 20 MB or more and skips unlinked files when it detects access restrictions. Check warnings about scripts, stylesheets, data files and archives before publishing.
- Steps, cards, columns, tabs, code groups, callouts and accordions use Tome components. Fields, updates, tooltips and examples use text or HTML. Tome converts code titles, highlighted lines and line numbers. In a group of code blocks, the tab shows the title or language. Tome changes double quotes inside titles to single quotes. It keeps `twoslash` and warns about options it skips, such as `wrap`, `nocopy` and `theme={null}`.
- Tome inlines Markdown snippets referenced with `<Snippet file="/snippets/example.mdx" />` or a default Markdown import. It inserts literal prop values as text in expressions such as `{plant}`. Tome puts the content between the opening and closing tags at `{children}`. If the snippet has no `{children}`, Tome keeps the content below the snippet and warns you. Review warnings for dynamic props and missing, circular or deeply nested snippets.

### What to check

Tome supports one local OpenAPI document. It skips the entire document if it detects restricted operations, schema fields or enum values. Review the spec and supply a public copy if needed. It looks in the site settings and navigation, including tabs and groups. If you have several specs, review the warnings to see which ones Tome skipped. Navigation entries that name an HTTP operation without a page need manual links to the API reference. Pages with `openapi` or `api` show the operation as text. A page with `url` shows a link.

Review the warnings before publishing. Tome reports unsupported settings, props and frontmatter fields, including `noindex`. Set up indexing rules on your host before publishing. Tome removes JavaScript imports and exported components. It names unavailable components where the page used them. Other unsupported exports appear as code. If it cannot parse ordinary MDX without Visibility blocks, it shows the source in a code block and names the page in a warning. Check icon names, interactive widgets and links to headings. Pages marked `hidden` and the interactive API reference need a host that serves `index.html` for client-side routes.

## After migration

### Review redirects

GitBook and Mintlify imports include redirects in `tome.config.js`. Tome converts relative GitBook Markdown destinations to site paths. It skips wildcard rules such as `/old/:slug*` and lists them in the warnings. Set those rules on your host and check the remaining destinations.

```js
export default defineConfig({
  redirects: [
    { from: "/old-page", to: "/new-page" },
  ],
});
```

See the [Redirects guide](./guides/redirects) for more on how redirects work.

### Start the dev server

```bash
cd my-new-docs
npm install
npm run dev
```

Open [localhost:3000](http://localhost:3000) and review the converted pages. Some manual adjustments may be needed for complex custom components or layouts that don't have a direct Tome equivalent.

### Deploy

Once everything looks good, deploy to Tome Cloud:

```bash
npx @tomehq/cli login
npx @tomehq/cli build
npx @tomehq/cli deploy
```

Or push to your git repository — if you scaffold with `tome init`, a GitHub Actions workflow is included that deploys automatically on push to `main`.
