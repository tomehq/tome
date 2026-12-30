import { afterEach, describe, it, expect } from "vitest";
import matter from "gray-matter";
import { symlinkSync, mkdirSync, rmSync, mkdtempSync, writeFileSync, existsSync, readFileSync } from "fs";
import { loadConfig, TomeConfigSchema } from "./config.js";
import { buildNavigation, discoverPages } from "./routes.js";
import { mdxParser, extractMdxText, mdxHeadings } from "./mdx-text.js";
import { visit } from "unist-util-visit";
import { dirname, join } from "path";
import { tmpdir } from "os";
import {
  parseMintConfig,
  convertMintNavigation,
  convertMintConfig,
  convertMintlifyContent,
  migrateFromMintlify,
} from "./migrate-mintlify.js";

// ---------------------------------------------------------------------------
// parseMintConfig
// ---------------------------------------------------------------------------

describe("parseMintConfig", () => {
  it("parses full mint.json with all fields", () => {
    const json = JSON.stringify({
      name: "Acme Docs",
      logo: { light: "/logo-light.svg", dark: "/logo-dark.svg" },
      favicon: "/favicon.png",
      colors: { primary: "#0D9373" },
      navigation: [{ group: "Guide", pages: ["intro", "quickstart"] }],
      topbarLinks: [{ name: "GitHub", url: "https://github.com" }],
      redirects: [{ source: "/old", destination: "/new" }],
    });

    const config = parseMintConfig(json);
    expect(config.name).toBe("Acme Docs");
    expect(config.colors?.primary).toBe("#0D9373");
    expect(config.navigation).toHaveLength(1);
    expect(config.topbarLinks).toHaveLength(1);
    expect(config.redirects).toHaveLength(1);
  });

  it("returns defaults for minimal/empty JSON", () => {
    const config = parseMintConfig("{}");
    expect(config.name).toBeUndefined();
    expect(config.logo).toBeUndefined();
    expect(config.navigation).toBeUndefined();
  });

  it("handles logo as string vs object", () => {
    const asString = parseMintConfig(JSON.stringify({ logo: "/logo.svg" }));
    expect(asString.logo).toBe("/logo.svg");

    const asObject = parseMintConfig(
      JSON.stringify({ logo: { light: "/light.svg", dark: "/dark.svg" } }),
    );
    expect(typeof asObject.logo).toBe("object");
    expect((asObject.logo as { light: string }).light).toBe("/light.svg");
  });
});

// ---------------------------------------------------------------------------
// convertMintNavigation
// ---------------------------------------------------------------------------

describe("convertMintNavigation", () => {
  it("converts simple navigation groups", () => {
    const result = convertMintNavigation([
      { group: "Getting Started", pages: ["intro", "setup"] },
      { group: "API", pages: ["auth", "endpoints"] },
    ]);

    expect(result).toHaveLength(2);
    expect(result[0].group).toBe("Getting Started");
    expect(result[0].pages).toEqual(["intro", "setup"]);
    expect(result[1].group).toBe("API");
  });

  it("strips leading slashes from page paths", () => {
    const result = convertMintNavigation([
      { group: "Docs", pages: ["/intro", "//double", "no-slash"] },
    ]);

    expect(result[0].pages).toEqual(["intro", "double", "no-slash"]);
  });

  it("returns empty array for undefined/empty input", () => {
    expect(convertMintNavigation([])).toEqual([]);
    expect(convertMintNavigation(undefined as any)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// convertMintConfig
// ---------------------------------------------------------------------------

describe("convertMintConfig", () => {
  it("maps name, logo, favicon correctly", () => {
    const result = convertMintConfig({
      name: "My Docs",
      logo: "/logo.png",
      favicon: "/fav.ico",
    });

    expect(result.name).toBe("My Docs");
    expect(result.logo).toBe("/logo.png");
    expect(result.favicon).toBe("/fav.ico");
  });

  it("maps colors.primary to theme.accent", () => {
    const result = convertMintConfig({
      colors: { primary: "#FF5733" },
    });

    expect(result.theme).toEqual({ accent: "#FF5733" });
  });

  it("maps topbarLinks to topNav format", () => {
    const result = convertMintConfig({
      topbarLinks: [
        { name: "GitHub", url: "https://github.com" },
        { name: "Docs", url: "/docs" },
      ],
    });

    expect(result.topNav).toEqual([
      { label: "GitHub", href: "https://github.com" },
      { label: "Docs", href: "/docs" },
    ]);
  });

  it("maps redirects from source/destination to from/to format", () => {
    const result = convertMintConfig({
      redirects: [
        { source: "/old-page", destination: "/new-page" },
        { source: "/v1/api", destination: "/v2/api" },
      ],
    });

    expect(result.redirects).toEqual([
      { from: "/old-page", to: "/new-page" },
      { from: "/v1/api", to: "/v2/api" },
    ]);
  });
});

// ---------------------------------------------------------------------------
// convertMintlifyContent
// ---------------------------------------------------------------------------

describe("convertMintlifyContent", () => {
  it("converts <Note>text</Note> to <Callout type=\"info\">text</Callout>", () => {
    const { converted } = convertMintlifyContent("<Note>Important info</Note>");
    expect(converted).toBe('<Callout type="info">Important info</Callout>');
  });

  it("converts Warning, Info, Tip, Check components", () => {
    const { converted: warning } = convertMintlifyContent(
      "<Warning>Danger ahead</Warning>",
    );
    expect(warning).toBe('<Callout type="warning">Danger ahead</Callout>');

    const { converted: info } = convertMintlifyContent(
      "<Info>FYI</Info>",
    );
    expect(info).toBe('<Callout type="info">FYI</Callout>');

    const { converted: tip } = convertMintlifyContent("<Tip>Pro tip</Tip>");
    expect(tip).toBe('<Callout type="tip">Pro tip</Callout>');

    const { converted: check } = convertMintlifyContent(
      "<Check>All good</Check>",
    );
    expect(check).toBe('<Callout type="tip">All good</Callout>');
  });

  it("ignores schema metadata and still reports unsupported settings", () => {
    const warnings: string[] = [];
    convertMintConfig(parseMintConfig('{"$schema":"https://example.org","custom":true}'), w => warnings.push(w));
    expect(warnings).toEqual(["Skipped setting: custom"]);
  });

  it("skips unknown fence options and keeps paths with brackets", () => {
    const warnings: string[] = [];
    const source = [
      "~~~js theme={null}", "a()", "~~~", "",
      '~~~ts app/api/[id]/route.ts other="two words" data-foo={true} highlight={1}', "b()", "~~~",
    ].join("\n");
    const { converted } = convertMintlifyContent(source, { warn: w => warnings.push(w) });
    expect(converted).toBe('~~~js\na()\n~~~\n\n~~~ts title="app/api/[id]/route.ts" {1}\nb()\n~~~');
    expect(warnings).toEqual(["Skipped code option: theme", "Skipped code option: other", "Skipped code option: data-foo"]);
  });

  it("keeps CodeGroup with code block labels", () => {
    const input = [
      "<CodeGroup>",
      "```js JavaScript",
      "console.log('hi');",
      "```",
      "```py Python",
      "print('hi')",
      "```",
      "</CodeGroup>",
    ].join("\n");

    const { converted } = convertMintlifyContent(input);
    expect(converted).toMatch(/^<CodeGroup>\n[\s\S]*\n<\/CodeGroup>$/);
    expect(converted).not.toContain("<Tab");
    expect(converted).toContain('```js title="JavaScript"');
    expect(converted).toContain('```py title="Python"');
  });

  it("strips AccordionGroup wrapper, keeps Accordion children", () => {
    const input =
      "<AccordionGroup>\n<Accordion title=\"FAQ\">Answer here</Accordion>\n</AccordionGroup>";
    const { converted } = convertMintlifyContent(input);

    expect(converted).not.toContain("AccordionGroup");
    expect(converted).toContain('<Accordion title="FAQ">Answer here</Accordion>');
  });

  it("strips Frame wrapper", () => {
    const input = '<Frame caption="A screenshot">\n![alt](/img.png)\n</Frame>';
    const { converted } = convertMintlifyContent(input);

    expect(converted).not.toContain("Frame");
    expect(converted).toContain("![alt](/img.png)");
  });

  it("always sets hasJsx=true", () => {
    const { hasJsx } = convertMintlifyContent("Just plain text, no components.");
    expect(hasJsx).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// migrateFromMintlify (integration)
// ---------------------------------------------------------------------------

describe("migrateFromMintlify", () => {
  function createMintProject(): string {
    const dir = mkdtempSync(join(tmpdir(), "mint-test-"));
    writeFileSync(
      join(dir, "mint.json"),
      JSON.stringify({
        name: "Test Docs",
        colors: { primary: "#1E90FF" },
        navigation: [{ group: "Guide", pages: ["intro"] }],
        redirects: [{ source: "/old", destination: "/new" }],
      }),
    );
    writeFileSync(
      join(dir, "intro.mdx"),
      "---\ntitle: Introduction\n---\n<Note>Welcome</Note>\n",
    );
    return dir;
  }

  it("dry run returns correct counts without writing files", async () => {
    const src = createMintProject();
    const out = mkdtempSync(join(tmpdir(), "tome-out-"));

    const result = await migrateFromMintlify(src, out, { dryRun: true });

    expect(result.pages).toBe(1);
    expect(result.redirects).toBe(1);
    expect(result.convertedFiles).toContain("intro.mdx");
    // Dry run should not create the output config or pages directory
    expect(existsSync(join(out, "tome.config.js"))).toBe(false);
    expect(existsSync(join(out, "pages"))).toBe(false);
  });

  it("reads docs.json when present (Mintlify new format)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mint-docs-json-"));
    writeFileSync(
      join(dir, "docs.json"),
      JSON.stringify({
        name: "Docs JSON Project",
        colors: { primary: "#FF6600" },
        navigation: [{ group: "Guide", pages: ["intro"] }],
      }),
    );
    writeFileSync(
      join(dir, "intro.mdx"),
      "---\ntitle: Introduction\n---\n<Note>Hello</Note>\n",
    );
    const out = mkdtempSync(join(tmpdir(), "tome-out-"));

    const result = await migrateFromMintlify(dir, out);

    expect(result.pages).toBe(1);
    expect(existsSync(join(out, "tome.config.js"))).toBe(true);
    const configContent = readFileSync(join(out, "tome.config.js"), "utf-8");
    expect(configContent).toContain('"name": "Docs JSON Project"');
    expect(configContent).toContain('"accent": "#FF6600"');
  });

  it("prefers docs.json over mint.json when both exist", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mint-both-"));
    writeFileSync(
      join(dir, "docs.json"),
      JSON.stringify({
        name: "From docs.json",
        navigation: [{ group: "Guide", pages: ["intro"] }],
      }),
    );
    writeFileSync(
      join(dir, "mint.json"),
      JSON.stringify({
        name: "From mint.json",
        navigation: [{ group: "Guide", pages: ["intro"] }],
      }),
    );
    writeFileSync(
      join(dir, "intro.mdx"),
      "---\ntitle: Introduction\n---\nHello\n",
    );
    const out = mkdtempSync(join(tmpdir(), "tome-out-"));

    const result = await migrateFromMintlify(dir, out);

    expect(result.pages).toBe(1);
    const configContent = readFileSync(join(out, "tome.config.js"), "utf-8");
    expect(configContent).toContain('"name": "From docs.json"');
    expect(configContent).not.toContain('"name": "From mint.json"');
  });

  it("full run creates pages/ directory and tome.config.js", async () => {
    const src = createMintProject();
    const out = mkdtempSync(join(tmpdir(), "tome-out-"));

    const result = await migrateFromMintlify(src, out);

    expect(result.pages).toBe(1);
    expect(existsSync(join(out, "tome.config.js"))).toBe(true);
    expect(existsSync(join(out, "pages", "intro.mdx"))).toBe(true);

    const configContent = readFileSync(join(out, "tome.config.js"), "utf-8");
    expect(configContent).toContain('"name": "Test Docs"');
    expect(configContent).toContain('"accent": "#1E90FF"');

    const pageContent = readFileSync(join(out, "pages", "intro.mdx"), "utf-8");
    expect(pageContent).toContain('<Callout type="info">Welcome</Callout>');
  });
});

describe("docs.json", () => {
  it("keeps mixed page and nested group order and moves external links to the navbar", () => {
    const config = convertMintConfig({
      navigation: {
        dropdowns: [{ dropdown: "Product", tabs: [{ tab: "Learn", anchors: [
          { anchor: "Guide", groups: [{ group: "Setup", pages: ["intro", { group: "More", pages: ["/advanced.mdx"] }, "end"] }] },
          { anchor: "Status", href: "https://status.example.com" },
        ] }] }],
      },
      footer: { socials: { x: "https://x.com/docs", reddit: "https://reddit.com/r/docs" } },
      navbar: { links: [{ label: "Help", href: "/help" }], primary: { type: "github", href: "https://github.com/example" } },
      colors: { primary: "#abc" }, logo: { dark: "/dark.svg" }, favicon: { light: "/icon.png" },
      redirects: [{ source: "/old", destination: "/intro" }],
    });
    expect(TomeConfigSchema.parse(config)).toMatchObject({
      navigation: [{ group: "Product", pages: [{ group: "Learn", pages: [{ group: "Guide", pages: [
        { group: "Setup", pages: ["intro", { group: "More", pages: ["advanced"] }, "end"] },
      ] }] }] }],
      topNav: [{ label: "Status" }, { label: "Help" }, { label: "GitHub" }],
      socialLinks: [{ platform: "twitter" }, { platform: "custom", label: "reddit" }],
      theme: { accent: "#aabbcc" }, logo: "/dark.svg", favicon: "/icon.png",
      redirects: [{ from: "/old", to: "/intro" }],
    });
  });

  it("uses a nested OpenAPI source and reports extra specs", () => {
    const warnings: string[] = [];
    const config = convertMintConfig({
      navigation: { tabs: [{ tab: "API", openapi: { source: "spec.yaml" } },
        { tab: "Other", groups: [{ group: "Archive", openapi: "old.json" }] }] },
      api: { baseUrl: "https://example.org", auth: { method: "key", name: "X-Key" } },
    }, warning => warnings.push(warning));
    expect(config.api).toEqual({ spec: "spec.yaml", baseUrl: "https://example.org", auth: { type: "apiKey", header: "X-Key" } });
    expect(config.navigation[0].pages).toEqual(["api-reference"]);
    expect(warnings.join()).toContain("old.json");
  });

  it("maps the default version and language", () => {
    expect(convertMintConfig({ navigation: { versions: [
      { version: "v1", pages: ["v1/setup"] }, { version: "v2", default: true, pages: ["v2/setup"] },
    ] } }).versioning).toEqual({ versions: ["v1", "v2"], current: "v2" });
    expect(convertMintConfig({ navigation: { languages: [
      { language: "en", pages: ["en/setup"] }, { language: "es", pages: ["es/setup"] },
    ] } }).i18n).toMatchObject({ locales: ["en", "es"], defaultLocale: "en" });
  });
});

describe("Mintlify MDX", () => {
  it("renders literal values as escaped text", () => {
    const { converted } = convertMintlifyContent('Run{" "}on {8080} {\'{\'} {"<b>"}');
    expect(converted).toBe("Run on 8080 &#123; &#60;b&#62;");
  });

  it("omits false HTML flags", () => {
    expect(convertMintlifyContent("<video autoPlay={false} muted />").converted).toBe('<video muted="true" />');
  });

  it("rewrites image addresses without changing matching titles", () => {
    const { converted } = convertMintlifyContent('![x](./a.png "./a.png")', { url: () => "/new.png" });
    expect(converted).toBe('![x](/new.png "./a.png")');
  });

  it("removes script elements", () => {
    expect(convertMintlifyContent("<script>example()</script>").converted).not.toContain("<script>");
  });

  it.each(["style", "srcDoc"])("removes %s HTML attributes", key => {
    expect(convertMintlifyContent('<div ' + key + '="bad">Good</div>').converted).toBe("<div>Good</div>");
  });

  it("reparses the result of snippet expansion", () => {
    const warnings: string[] = [];
    const { converted } = convertMintlifyContent('<Snippet file="bad.mdx" />', {
      snippet: () => "<unclosed>", warn: warning => warnings.push(warning),
    });
    expect(warnings.join()).toContain("Could not parse MDX");
    expect(converted).toContain("```mdx");
    expect(() => mdxParser.parse(converted)).not.toThrow();
  });

  it.each([
    ['<Note title="Read this">Hello</Note>', '<Callout type="info" title="Read this">Hello</Callout>'],
    ['<Danger>Stop</Danger>', '<Callout type="danger">Stop</Callout>'],
    ['<Steps><Step title="Start">Go</Step></Steps>', '<Steps><Step title="Start">Go</Step></Steps>'],
    ['<ParamField query="id" type="int" required default="4">Key</ParamField>', 'id · query · int · required · default 4'],
    ['<ResponseField name="name" type="string">Name</ResponseField>', 'name · string'],
    ['<Expandable title="Fields">Here</Expandable>', '<Accordion title="Fields">Here</Accordion>'],
    ['<Columns cols={3}>Cards</Columns>', '<CardGroup cols={3}>Cards</CardGroup>'],
    ['<CardGroup cols="4">Cards</CardGroup>', '<CardGroup cols={4}>Cards</CardGroup>'],
    ['<Tooltip tip="Explain">Word</Tooltip>', '<span title="Explain">Word</span>'],
    ['<Icon icon="rocket" />', '<span>rocket</span>'],
    ['<Update label="May" title="News">Fixed</Update>', '<h3>May · News</h3>Fixed'],
    ['<RequestExample>GET</RequestExample>', '<strong>Request</strong>GET'],
    ['<ResponseExample>OK</ResponseExample>', '<strong>Response</strong>OK'],
    ['<Tabs>\n<Tab title="Linux">A</Tab>\n<Tab title="Mac">B</Tab>\n</Tabs>', '<Tabs items={["Linux","Mac"]}>\n<Tab>A</Tab>\n\n<Tab>B</Tab>'],
    ['~~~html Custom highlight color highlight="4"\nexample\n~~~', '~~~html title="Custom highlight color" {4}\nexample\n~~~'],
    ['~~~ts [id]/route.ts theme={null}\nx\n~~~', '~~~ts title="[id]/route.ts"\nx\n~~~'],
    ['~~~mdx usage.mdx [expandable]\nx\n~~~', '~~~mdx title="usage.mdx [expandable]"\nx\n~~~'],
    ['~~~ts [app.ts] lines {1}\nfoo()\n~~~', '~~~ts title="app.ts" {1} showLineNumbers\nfoo()\n~~~'],
  ])("converts %s", (source, expected) => {
    expect(convertMintlifyContent(source).converted).toContain(expected);
  });

  it("uses Tome fence metadata and removes unsupported options from tab labels", () => {
    const warnings: string[] = [];
    const source = [
      "<CodeGroup>", "~~~ts My File.ts highlight={1,3-5} lines twoslash wrap icon=\"js\" expandable focus nocopy",
      "let x = 0;", "~~~", "", "~~~sh [] nocopy", "echo hi", "~~~", "</CodeGroup>",
    ].join("\n");
    const { converted } = convertMintlifyContent(source, { warn: w => warnings.push(w) });
    expect(converted).toMatch(/^<CodeGroup>\n~~~ts title="My File.ts"[\s\S]*~~~sh\n[\s\S]*<\/CodeGroup>$/);
    expect(converted).toContain('~~~ts title="My File.ts" {1,3-5} showLineNumbers twoslash\nlet x = 0;');
    expect(converted).toContain("~~~sh\necho hi");
    for (const option of ["wrap", "icon", "expandable", "focus", "nocopy"]) {
      expect(warnings.filter(w => w.includes(option))).toHaveLength(1);
    }
    expect(warnings).toHaveLength(5);
  });

  it("round trips quoted attribute values as literal text", () => {
    const value = '"<&>{} `*_[a]~\\';
    const { converted } = convertMintlifyContent('<Note title={' + JSON.stringify(value) + '}>Body</Note>');
    expect(converted).toContain('<Callout type="info" title="&quot;&lt;&amp;&gt;&#123;&#125;');
    expect(extractMdxText(converted).text).toContain(value);
  });

  it("keeps field labels and defaults literal", () => {
    const { converted } = convertMintlifyContent('<ParamField name="__init__" default="`**x** [a](b) ~~z~~" />');
    expect(converted).toContain("<strong><code>");
    expect(extractMdxText(converted).text).toBe("__init__ · default `**x** [a](b) ~~z~~");
  });

  it("keeps prose beside tabs in order and warns", () => {
    const warnings: string[] = [];
    const { converted } = convertMintlifyContent('<Tabs>Before<Tab title="A">First</Tab>After</Tabs>', { warn: w => warnings.push(w) });
    expect(extractMdxText(converted).text).toMatch(/Before.*First.*After/s);
    expect(warnings.join()).toContain("mixed");
  });

  it("removes event handlers and preserves other HTML attributes", () => {
    const warnings: string[] = [];
    const { converted } = convertMintlifyContent('<img src="ok.png" onClick="click" onerror="error" />', { warn: w => warnings.push(w) });
    expect(converted).toBe('<img src="ok.png" />');
    expect(warnings.join()).toMatch(/onClick.*onerror/);
  });

  it("handles explicit anchors inside components without rewriting fenced examples", () => {
    const source = "<Note>\n## Direct {#direct}\n    ### Indented {#deep}\n    ~~~md\n    ## Example {#example}\n    ~~~\n</Note>";
    const { converted } = convertMintlifyContent(source);
    expect(converted).toContain('Direct<a id="direct"></a>');
    expect(converted).toContain('Indented<a id="deep"></a>');
    expect(converted).toContain("## Example {#example}");
  });

  it("removes JavaScript imports and exported components but identifies their uses", () => {
    const warnings: string[] = [];
    const { converted } = convertMintlifyContent([
      'import Chart from "./charts.js"', "", "export const Meter = () => <div>Unused implementation</div>", "",
      '<Chart title="Q1" />', "", "<Meter>Details</Meter>",
    ].join("\n"), { warn: w => warnings.push(w) });
    expect(converted).not.toMatch(/import |export |Unused implementation|<Chart|<Meter|~~~/);
    expect(extractMdxText(converted).text).toMatch(/Chart.*Q1.*Meter.*Details/s);
    expect(warnings.join()).toMatch(/import Chart.*export const Meter/);
  });

  it("leaves fenced and inline examples byte for byte intact", () => {
    const source = ["````mdx", "<Note>text</Note>  ", "<Steps><Step>Example</Step></Steps>", "```", "````", "", "`<Note>test</Note>`"].join("\r\n");
    expect(convertMintlifyContent(source).converted).toBe(source);
  });

  it("keeps unsupported content and reports its file and reason", async () => {
    const root = mkdtempSync(join(tmpdir(), "mint-custom-"));
    try {
      writeFileSync(join(root, "docs.json"), '{"navigation":{"groups":[{"group":"API","openapi":"/api.yml"}]}}');
      writeFileSync(join(root, "api.yml"), "openapi: 3.0.0");
      writeFileSync(join(root, "index.mdx"), '<Custom title="Example">Readable **body**</Custom>\n\n<Snippet file="missing.mdx" />');
      const out = join(root, "output");
      const result = await migrateFromMintlify(root, out);
      const body = readFileSync(join(out, "pages/index.mdx"), "utf8");
      expect(body).toContain("Readable **body**");
      expect(body).toContain("Example");
      expect(body).not.toContain("<Custom");
      expect(result.warnings.join()).toContain("index.mdx: Kept unsupported component as text: <Custom>");
      expect(result.warnings.join()).toContain("index.mdx: Cannot inline snippet: missing.mdx");
      expect(readFileSync(join(out, (await loadConfig(out)).api!.spec!), "utf8")).toBe("openapi: 3.0.0");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("Mintlify routes", () => {
  it("excludes h1 and h5 from the table of contents", () => {
    expect(mdxHeadings("# Title\n## Section\n##### Detail").map(h => h.text)).toEqual(["Section"]);
  });

  it("excludes headings inside tabs from the table of contents", () => {
    expect(mdxHeadings('## Outside\n<Tabs items={["One"]}>\n<Tab>\n## Inside\n</Tab>\n</Tabs>').map(h => h.text)).toEqual(["Outside"]);
  });

  it("uses rendered MDX IDs in the table of contents and ignores code examples", () => {
    const source = ["## Café", "## Café", "~~~", "## Example", "~~~", "## Use `task.run()`"].join("\n");
    expect(mdxHeadings(source)).toEqual([
      { depth: 2, text: "Café", id: "café" },
      { depth: 2, text: "Café", id: "café-1" },
      { depth: 2, text: "Use task.run()", id: "use-taskrun" },
    ]);
  });

  it("matches links to expanded snippet headings and reports unmatched anchors", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mint-links-"));
    const out = join(dir, "site");
    try {
      mkdirSync(join(dir, "snippets"));
      writeFileSync(join(dir, "docs.json"), JSON.stringify({
        navigation: { pages: ["two words", "index"] },
        redirects: [{ source: "/before", destination: "/index" }],
      }));
      writeFileSync(join(dir, "index.mdx"), "[Read](/two%20words#task-run) [missing](#absent) [old](/before/)");
      writeFileSync(join(dir, "two words.mdx"), '<Snippet file="/snippets/task.mdx" />');
      writeFileSync(join(dir, "snippets/task.mdx"), "## Task.run()");
      const result = await migrateFromMintlify(dir, out);
      expect(result.warnings.join()).toContain("index.mdx: could not match: #absent");
      expect(readFileSync(join(out, "pages/index.mdx"), "utf8")).toBe("[Read](/two-words#taskrun) [missing](#absent) [old](/index)");
      expect((await loadConfig(out)).navigation[0].pages).toEqual(["two-words", "index"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("builds a default locale home and keeps the non-default locale URL", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mint-locales-"));
    const out = join(dir, "site");
    try {
      const languages = ["en", "fr"].map(language => ({ language, pages: [language + "/start"] }));
      writeFileSync(join(dir, "docs.json"), JSON.stringify({ navigation: { languages } }));
      for (const { language } of languages) {
        mkdirSync(join(dir, language));
        writeFileSync(join(dir, language, "start.mdx"), "# " + language);
      }
      await migrateFromMintlify(dir, out);
      const config = await loadConfig(out);
      const routes = await discoverPages(join(out, "pages"), config.versioning, config.i18n);
      expect(routes.map(page => page.urlPath).sort()).toEqual(["/", "/fr/start", "/start"]);
      expect(readFileSync(join(out, "pages/en/index.mdx"), "utf8")).toBe("# en");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});


describe("Mintlify publishing rules", () => {
  let root: string;
  function fixture(files: Record<string, string>) {
    root = mkdtempSync(join(tmpdir(), "mint-site-"));
    const source = join(root, "source");
    const out = join(root, "site");
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(source, path)), { recursive: true });
      writeFileSync(join(source, path), content);
    }
    return { source, out, page: (path: string) => readFileSync(join(out, "pages", path + ".mdx"), "utf8") };
  }
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("excludes restricted pages, snippets, navigation and redirects even with full indexing", async () => {
    const { source, out, page } = fixture({
      "docs.json": JSON.stringify({
        seo: { indexing: "all" },
        navigation: { groups: [
          { group: "Docs", pages: ["index", "staff", "beta"] },
          { group: "Members", public: false, pages: ["members"] },
          { group: "Locked", groups: ["admin"], pages: ["locked"] },
        ] },
        redirects: [{ source: "/old", destination: "/staff" }],
        navbar: { links: [{ label: "Staff", href: "/staff" }] },
      }),
      "index.mdx": '[Link](/staff#start)\n\n<Snippet file="private.mdx">PRIVATE child</Snippet>',
      "cards.mdx": '<Card title="Team" href="/staff">Text</Card> <a href="/staff">Staff only</a>',
      "snippets/private.mdx": "---\ngroups: [admin]\n---\nPRIVATE",
      "staff.mdx": "---\ngroups: [admin]\n---\nPRIVATE",
      "beta.mdx": "---\ngroups:\n  - excludes: [partner]\n---\nPRIVATE",
      "members/index.mdx": "PRIVATE", "locked.mdx": "PRIVATE",
    });
    const { warnings, convertedFiles } = await migrateFromMintlify(source, out);
    expect(convertedFiles.sort()).toEqual(["cards.mdx", "index.mdx"]);
    expect(page("cards")).toBe('<Card title="Team">Text</Card> <a>Staff only</a>');
    expect(page("index")).not.toMatch(/PRIVATE|staff/);
    expect(page("index").trim()).toBe("Link");
    expect(readFileSync(join(out, "tome.config.js"), "utf8")).not.toMatch(/staff|beta|members|locked/i);
    for (const file of ["staff.mdx", "beta.mdx", "members/index.mdx", "locked.mdx", "snippets/private.mdx"]) {
      expect(warnings.some(w => w.startsWith("Access warning:") && w.includes(file))).toBe(true);
    }
    expect(warnings.join()).toContain("Removed link to restricted page");
  });

  it("only publishes marked pages and groups on partially public sites", async () => {
    const { source, out } = fixture({
      "docs.json": '{"navigation":{"groups":[{"public":true,"pages":["intro","staff"]},{"pages":["other"]}]}}',
      "intro.mdx": "Welcome", "staff.mdx": "---\ngroups: [admin]\n---\nPRIVATE",
      "other.mdx": "PRIVATE", "unlisted.mdx": "PRIVATE", "help.mdx": "---\npublic: true\n---\nHelp",
    });
    expect((await migrateFromMintlify(source, out)).convertedFiles.sort()).toEqual(["help.mdx", "intro.mdx"]);
  });

  it("omits private and unknown Visibility blocks before expanding children and reports each page", async () => {
    const fields = ['"signed-in"', '{{ groups: ["admin"] }}', '{{ groups: ["*"] }}',
      '{{ groups: { excludes: ["users"] } }}', '{{ groups: { includes: ["staff"], excludes: ["users"] } }}',
      '{dynamic}', '"other"'];
    const { source, out, page } = fixture({
      "docs.json": "{}",
      "index.mdx": [
        ...fields.map(field => '<Visibility for=' + field + '>PRIVATE</Visibility>'),
        '<Visibility><img src="missing.png" /></Visibility>',
        '<Visibility for="agents">BOT</Visibility>',
        '<Visibility for="humans">Welcome</Visibility>',
        '<Visibility for={"signed-out"}>Guest</Visibility>',
        '<Snippet file="info.mdx" />',
      ].join("\n\n"),
      "snippets/info.mdx": 'Info <Visibility for="signed-in">PRIVATE</Visibility>',
      "broken.mdx": '<Visibility for="signed-in">PRIVATE',
    });
    const { warnings } = await migrateFromMintlify(source, out);
    expect(page("index") + page("broken")).not.toMatch(/PRIVATE|BOT|Visibility/);
    expect(page("index")).toMatch(/Welcome.*Guest.*Info/s);
    expect(warnings.slice(0, 3).every(w => w.startsWith("Access warning:"))).toBe(true);
    expect(warnings.join()).toMatch(/index.mdx — skipped 8 Visibility/);
    expect(warnings.join()).toMatch(/index.mdx → snippets\/info.mdx — skipped 1 Visibility/);
    expect(warnings.join()).toContain("for agents");
    expect(warnings.join()).not.toContain("missing.png");
  });

  it.each(["x-mint: {groups: [admin]}", "x-mint: {metadata: {groups: [admin]}}", "x-mint-enum: {PRIVATE: [admin]}"])(
    "does not publish OpenAPI rules through the reference, assets or links (%s)", async rule => {
      const { source, out } = fixture({
        "docs.json": '{"navigation":{"groups":[{"group":"API","openapi":"static/api.yaml"}]}}',
        "index.mdx": "[Spec](/static/api.yaml)",
        "static/api.yaml": "openapi: 3.0.0\npaths:\n  /secret:\n    get:\n      " + rule,
      });
      const result = await migrateFromMintlify(source, out);
      expect(result.warnings[0]).toContain("static/api.yaml");
      expect((await loadConfig(out)).api).toBeUndefined();
      for (const dir of ["public", "specs"]) expect(existsSync(join(out, dir, "static/api.yaml"))).toBe(false);
    });

  it("does not resolve snippet imports from inside restricted blocks", async () => {
    const { source, out, page } = fixture({
      "docs.json": "{}", "snippets/private.mdx": "PRIVATE",
      "index.mdx": '<Visibility for="signed-in">\nimport X from "/snippets/private.mdx"\n\n<X />\n</Visibility>\n\n<X />',
    });
    await migrateFromMintlify(source, out);
    expect(page("index")).not.toContain("PRIVATE");
  });

  it("expands imports inside a Step", async () => {
    const { source, out, page } = fixture({
      "docs.json": "{}", "snippets/x.mdx": "Nested snippet",
      "index.mdx": '<Step title="Start">\n  import X from "/snippets/x.mdx"\n\n  <X />\n</Step>',
    });
    await migrateFromMintlify(source, out);
    expect(page("index")).toContain("Nested snippet");
    expect(page("index")).not.toContain("unavailable");
  });

  it.each(["language", "version"])("lists each %s home page outside the menu", async key => {
    const { source, out, page } = fixture({
      "docs.json": JSON.stringify({ navigation: { [key + "s"]: ["en", "fr"].map(dir => ({ [key]: dir, pages: [] })) } }),
      "en/index.mdx": "English", "fr/index.mdx": "French",
    });
    await migrateFromMintlify(source, out);
    expect(page("en/index")).toBe("English");
    expect(page("fr/index")).toBe("French");
  });

  it.each([
    ["YAML tag", "---yaml\ngroups: [admin]\n---"],
    ["spaced YAML tag", "--- yaml\ngroups: [admin]\n---"],
    ["JSON tag", '---json\n{"groups":["admin"]}\n---'],
    ["merge", "---\nbase: &b\n  groups: [admin]\n<<: *b\n---"],
    ["duplicate groups", "---\ngroups: [admin]\ngroups: []\n---"],
    ["duplicate public", "---\npublic: false\npublic: true\n---"],
    ["invalid with uppercase key", "---\ntitle: A: b\nGROUPS: [admin]\n---"],
    ["invalid with escaped key", '---\ntitle: A: b\n"gr\\u006fups": [admin]\n---'],
    ["invalid with escaped public", '---\ntitle: [\n"p\\x75blic": false\n---'],
    ["unclosed and indented", "---\n  groups: [admin]"],
    ["unclosed and quoted", "---\n'groups': [admin]"],
    ["unclosed and escaped", '---\n"gr\\u006fups": [admin]'],
    ["unclosed flow map", "---\n{groups: [admin]}"],
    ["CR only", "---\rgroups: [admin]\r---\r"],
    ["mixed case", "---\nGroups: [admin]\n---"],
    ["blank first line", "\n---\ngroups: [admin]\n---"],
    ["four dashes", "----\ngroups: [admin]\n----"],
    ["unknown language", "---toml\ngroups = ['admin']\n---"],
    ["mixed-case public", "---\nPublic: false\n---"],
  ])("skips restricted frontmatter (%s)", async (_, header) => {
    const { source, out } = fixture({
      "docs.json": '{"navigation":{"groups":[{"group":"Docs","pages":["staff"]}]}}',
      "staff.mdx": header + "\nPRIVATE",
    });
    const { convertedFiles, warnings } = await migrateFromMintlify(source, out);
    expect(convertedFiles).toEqual([]);
    expect(existsSync(join(out, "pages/staff.mdx"))).toBe(false);
    expect(warnings[0]).toMatch(/^Access warning: Skipped staff\.mdx/);
  });

  it("leaves out a restricted home page even when it heads the menu", async () => {
    const { source, out, page } = fixture({
      "docs.json": '{"navigation":{"groups":[{"group":"Docs","pages":["index","guide"]}]}}',
      "index.mdx": "---\ngroups: [admin]\n---\nPRIVATE",
      "guide.mdx": "Welcome",
    });
    const { convertedFiles, warnings } = await migrateFromMintlify(source, out);
    expect(convertedFiles).toEqual(["guide.mdx"]);
    expect(page("index")).toBe("Welcome");
    expect(warnings[0]).toMatch(/^Access warning: Skipped index\.mdx/);
  });

  it.each<[string, string, Record<string, unknown>, string, RegExp?]>([
    ["plain text", "The public guide", {}, "The public guide"],
    ["empty", "---\n---\nWelcome", {}, "Welcome"],
    ["blank", "---\n\n---\nWelcome", {}, "Welcome"],
    ["comment", "---\n# Notes\n---\nWelcome", {}, "Welcome"],
    ["BOM", "\uFEFF---\ntitle: Welcome\n---\nHello", { title: "Welcome" }, "Hello"],
    ["scalar", "---\nhello\n---\nWelcome", {}, "---\nhello\n---\nWelcome"],
    ["list", "---\n- public\n- groups\n---\nWelcome", {}, "---\n- public\n- groups\n---\nWelcome"],
    ["four dashes", "----\nNote: read: this\n----\nMore", {}, "----\nNote: read: this\n----\nMore"],
    ["rule before a title", "----\ntitle: Example\n----\nMore", {}, "----\ntitle: Example\n----\nMore"],
    ["blank first line", "\n---\nNote: read: this\n---\nMore", {}, "\n---\nNote: read: this\n---\nMore"],
    ["date title", "---\ntitle: 2024-01-15\n---\nWelcome", { title: "2024-01-15" }, "Welcome"],
    ["time title", "---\ntitle: 12:30\n---\nWelcome", { title: "12:30" }, "Welcome"],
    ["duplicate title", "---\ntitle: First\nicon: book\nsidebarTitle: Guide\ntitle: Last\n---\nWelcome",
      { title: "Last", icon: "book", sidebarTitle: "Guide" }, "Welcome"],
    ["valid", "---\ntitle: Public groups\n---\nWelcome", { title: "Public groups" }, "Welcome"],
    ["YAML tag", "--- yaml\ntitle: Welcome\n---\nHello", { title: "Welcome" }, "Hello"],
    ["JSON tag", '---json\n{"title":"Hello"}\n---\nWelcome', { title: "Hello" }, "Welcome"],
    ["body starts with dashes", "---\ntitle: [\n---\n---\nWelcome: read: this", {},
      "---\nWelcome: read: this", /kept.*body/i],
    ["colon", "---\ntitle: Setup: first steps\ndescription: Start here\n---\nWelcome",
      { title: "Setup: first steps", description: "Start here" }, "Welcome", /kept.*title.*description/i],
    ["incomplete list", "---\ntitle: [\n---\nWelcome", {}, "Welcome", /kept.*body.*left out.*rest/i],
    ["hidden", "---\ntitle: [\nhidden: true\n---\nWelcome", { hidden: true }, "Welcome", /hidden/i],
    ["unclosed", "---\ntitle: Setup\n\n# Welcome\nMore text", { title: "Setup" },
      "title: Setup\n\n# Welcome\nMore text", /kept.*all.*text/i],
  ])("writes a readable menu page (%s)", async (_, input, fields, body, warning) => {
    const { source, out, page } = fixture({
      "docs.json": '{"navigation":{"groups":[{"group":"Docs","pages":["guide"]}]}}',
      "guide.mdx": input,
    });
    const { convertedFiles, warnings } = await migrateFromMintlify(source, out);
    expect(convertedFiles).toEqual(["guide.mdx"]);
    const routes = await discoverPages(join(out, "pages"));
    const guide = routes.find(route => route.id === "guide")!;
    expect(guide.frontmatter).toMatchObject({ title: "guide", hidden: false, ...fields });
    expect(matter(page("guide")).content).toBe(body);
    expect(page("guide")).not.toContain("title: [");
    expect(page("guide")).not.toContain("title: Setup: first steps");
    if (warning) expect(warnings.find(w => w.startsWith("guide.mdx:"))).toMatch(warning);
  });

  it("skips a page with unreadable frontmatter only if it mentions access", async () => {
    const { source, out, page } = fixture({
      "docs.json": "{}", "typo.mdx": "---\ntitle: [\n---\nVisible", "secret.mdx": "---\ntitle: [\ngroups: admin\n---\nPRIVATE",
    });
    const { warnings, convertedFiles } = await migrateFromMintlify(source, out);
    expect(convertedFiles).toEqual(["typo.mdx"]);
    expect(page("typo")).toContain("Visible");
    expect(warnings[0]).toMatch(/^Access warning: Skipped secret\.mdx/);
  });

  it("reports all unlinked files of a restricted site in one warning", async () => {
    const images = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ["images/" + i + ".png", "PRIVATE"]));
    const { source, out } = fixture({
      "docs.json": "{}", "index.mdx": "![Shown](/images/shown.png)", "images/shown.png": "PUBLIC", "admin.mdx": "---\ngroups: [admin]\n---\nPRIVATE", ...images,
    });
    const { warnings } = await migrateFromMintlify(source, out);
    const access = warnings.filter(warning => warning.startsWith("Access warning"));
    expect(access).toHaveLength(2);
    expect(access[1]).toMatch(/Skipped 12 file\(s\).*images\/0\.png.* and 2 more\.$/);
    expect(existsSync(join(out, "public/images/shown.png"))).toBe(true);
    expect(existsSync(join(out, "public/images/0.png"))).toBe(false);
  });

  it("normalizes exclusions and directory names", async () => {
    const { source, out } = fixture({
      "docs.json": "{}", ".mintignore": "café/\nre\u0301serve/",
      "cafe\u0301/hidden.md": "PRIVATE", "réserve/hidden.md": "PRIVATE",
    });
    expect((await migrateFromMintlify(source, out)).pages).toBe(0);
  });

  it("copies supported static files at their original addresses and warns about other types", async () => {
    const { source, out } = fixture({
      "docs.json": "{}", "images/logo.png": "Logo", "static/docs.pdf": "PDF", "public/list.json": "{}",
      "static/logo.psd": "Source",
    });
    const { warnings } = await migrateFromMintlify(source, out);
    for (const path of ["images/logo.png", "static/docs.pdf", "public/list.json"]) {
      expect(existsSync(join(out, "public", path))).toBe(true);
    }
    expect(existsSync(join(out, "public/static/logo.psd"))).toBe(false);
    expect(warnings.join()).toMatch(/public\/list.json: Review before publishing/);
    expect(warnings.join()).toContain("static/logo.psd");
  });

  it.each(["missing asset: /missing.png", "Missing navigation page: missing", "Duplicate page: index"])(
    "reports %s", async expected => {
      const { source, out } = fixture({
        "docs.json": '{"navigation":{"pages":["missing"]}}', "index.md": "![image](/missing.png)",
        "index.mdx": "![image](/missing.png)",
      });
      expect((await migrateFromMintlify(source, out)).warnings.join()).toContain(expected);
    });

  it("stops a circular snippet at the first repeated file", async () => {
    const { source, out, page } = fixture({
      "docs.json": "{}", "index.mdx": '<Snippet file="a.mdx" />',
      "snippets/a.mdx": 'First\n\n<Snippet file="b.mdx" />', "snippets/b.mdx": '<Snippet file="a.mdx" />',
    });
    const { warnings } = await migrateFromMintlify(source, out);
    expect(page("index").match(/First/g)).toHaveLength(1);
    expect(warnings.join()).toContain("snippets/b.mdx: Cannot inline snippet: a.mdx");
  });

  it("names the file when the build cannot read frontmatter", async () => {
    const { source } = fixture({ "broken.mdx": "---\ntitle: [\n---\nHello" });
    await expect(discoverPages(source)).rejects.toThrow(/Invalid frontmatter in .*broken\.mdx/);
  });

  it("ignores case and surrounding spaces in exclusions, including defaults", async () => {
    const { source, out } = fixture({
      "docs.json": "{}", ".mintignore": "   /Internal/   \r\n", "internal/plan.mdx": "PRIVATE",
      "CONTRIBUTING.MD": "PRIVATE", "nested/readme.MD": "PRIVATE", "ok.mdx": "Hello",
    });
    expect((await migrateFromMintlify(source, out)).convertedFiles).toEqual(["ok.mdx"]);
  });

  it.each(["navigable", "all"])("respects %s indexing and visible groups", async indexing => {
    const { source, out, page } = fixture({
      "docs.json": JSON.stringify({ seo: { indexing }, navigation: { groups: [
        { hidden: true, pages: ["both", "secret"] }, { pages: ["both", "guide"] },
      ] } }),
      "both.mdx": "Both", "secret.mdx": "Hidden", "extra.mdx": "Extra", "guide/index.mdx": "Guide",
    });
    await migrateFromMintlify(source, out);
    expect(page("both")).toBe("Both");
    expect(page("guide/index")).toBe("Guide");
    for (const id of ["secret", "extra"]) expect(page(id).includes("hidden: true")).toBe(indexing !== "all");
  });

  it.each([["Welcome", false], ["---\nhidden: true\n---\nWelcome", true]])("lists an unlisted home page unless it is hidden itself", async (home, hidden) => {
    const { source, out, page } = fixture({
      "docs.json": JSON.stringify({ navigation: { pages: ["guide"] } }), "index.mdx": home, "guide.mdx": "Guide", "extra.mdx": "Extra",
    });
    await migrateFromMintlify(source, out);
    expect(page("index").includes("hidden: true")).toBe(hidden);
    expect(page("extra")).toContain("hidden: true");
  });

  it("hides unlisted pages by default and maps encoded redirect destinations", async () => {
    const { source, out, page } = fixture({
      "docs.json": '{"redirects":[{"source":"/old","destination":"/two%20words?q#part"}]}',
      "two words.mdx": "Read by address",
    });
    await migrateFromMintlify(source, out);
    expect(page("two-words")).toContain("hidden: true");
    expect((await loadConfig(out)).redirects).toEqual([{ from: "/old", to: "/two-words?q#part" }]);
  });

  it("inserts converted snippet children at the expression and leaves code literal", async () => {
    const { source, out, page } = fixture({
      "docs.json": "{}",
      "snippets/box.mdx": "Before {children} after. Use `{children}`.",
      "start.mdx": 'import Box from "/snippets/box.mdx"\n\n<Box>**text** <Tip>here</Tip></Box>',
    });
    const { warnings } = await migrateFromMintlify(source, out);
    expect(page("start")).toContain('Before **text** <Callout type="tip">here</Callout> after. Use `{children}`.');
    expect(warnings).toEqual([]);
  });

  it("expands consecutive imports and keeps children below the snippet", async () => {
    const { source, out, page } = fixture({
      "docs.json": "{}", "snippets/a.mdx": "FIRST", "snippets/b.mdx": "SECOND {plant}",
      "start.mdx": 'import A from "/snippets/a.mdx"\nimport Box from "/snippets/b.mdx"\n\n<A />\n\n<Box plant="OAKVALUE">Child</Box>',
    });
    const result = await migrateFromMintlify(source, out);
    expect(page("start")).toMatch(/FIRST\s+SECOND OAKVALUE\s+Child/);
    expect(result.warnings.join()).toMatch(/start.mdx: .*<Box>/);
  });

  it("excludes ignored pages, referenced files and symlinks before copying or expanding", async () => {
    const { source, out, page } = fixture({
      "docs.json": JSON.stringify({
        name: "Forest & Lake",
        navigation: { pages: ["start"] },
        redirects: { $ref: "link.json" },
        openapi: "private.json",
      }),
      ".mintignore": "style-guide/\n*.draft.mdx\nimages/*\n!images/open.png\n!images/open-link.png\nprivate.json\n",
      "style-guide/private.mdx": "PRIVATE", "nested/note.draft.mdx": "PRIVATE",
      "images/private.png": "PRIVATE", "images/open.png": "PUBLISHED",
      "public/README.md": "PRIVATE", "LICENSE.md": "PRIVATE", "CHANGELOG.md": "PRIVATE",
      "CONTRIBUTING.md": "PRIVATE", "node_modules/package/docs.mdx": "PRIVATE", ".agents/docs.mdx": "PRIVATE",
      "private.json": "PRIVATE",
      "start.mdx": '<Snippet file="style-guide/private.mdx" />\n\n![photo](/images/private.png)\n\n<Snippet file="outside/data.mdx" />',
    });
    writeFileSync(join(root, "data.mdx"), "PRIVATE");
    writeFileSync(join(root, "redirects.json"), '[{"source":"/a","destination":"/b"}]');
    symlinkSync(root, join(source, "outside"), "dir");
    symlinkSync(join(root, "redirects.json"), join(source, "link.json"));
    symlinkSync(join(root, "data.mdx"), join(source, "images/open-link.png"));
    const result = await migrateFromMintlify(source, out);
    expect(result.convertedFiles).toEqual(["start.mdx"]);
    expect(result.redirects).toBe(0);
    expect(result.warnings.join()).toContain("link.json");
    expect(result.warnings.join()).toContain("start.mdx: Cannot inline snippet: style-guide/private.mdx");
    expect(page("start")).not.toContain("PRIVATE");
    expect(readFileSync(join(out, "index.html"), "utf8")).toContain("<title>Forest &amp; Lake</title>");
    expect(readFileSync(join(out, "public/images/open.png"), "utf8")).toBe("PUBLISHED");
    for (const file of ["public/images/private.png", "public/images/open-link.png", "specs/private.json"]) {
      expect(existsSync(join(out, file))).toBe(false);
    }
  });

  it("loads nested references, reports unused settings and keeps hidden pages off the sidebar", async () => {
    const { source, out, page } = fixture({
      "docs.json": JSON.stringify({
        navigation: { $ref: "./config/nav.json" }, redirects: { $ref: ".mintlify/redirects.json" },
        footer: { links: [] }, banner: {}, analytics: {}, logo: { light: "a.svg", dark: "b.svg" },
      }),
      "config/nav.json": JSON.stringify({ tabs: [
        { tab: "Docs", productGroups: [{ group: "Products", products: [{ product: "Trees", menu: [
          { item: "Learn", groups: [{ $ref: "guide.json" }, { group: "Staff", hidden: true, pages: ["staff"] }] },
        ] }] }] },
        { $ref: "../docs.json" }, { $ref: "../../escape.json" },
      ] }),
      "config/guide.json": '{"group":"Guide","pages":["intro"]}',
      ".mintlify/redirects.json": '[{"source":"/start","destination":"/intro.mdx"},{"source":"/old/:slug*","destination":"/:slug*"}]',
      "intro.mdx": "# Hello", "staff.mdx": "# Internal",
    });
    writeFileSync(join(root, "escape.json"), '{"tab":"Outside","pages":["escape"]}');
    const result = await migrateFromMintlify(source, out);
    const config = await loadConfig(out);
    const nav = JSON.stringify(buildNavigation(await discoverPages(join(out, "pages")), config));
    for (const text of ["Products", "Trees", "Learn", "Guide", "intro"]) expect(nav).toContain(text);
    expect(nav).not.toMatch(/Staff|staff|Outside/);
    expect(page("staff")).toContain("hidden: true");
    expect(result.redirects).toBe(1);
    expect(config.redirects).toEqual([{ from: "/start", to: "/intro" }]);
    for (const key of ["footer.links", "banner", "analytics", "logo.dark", "escape.json", "../docs.json", ":slug*"]) {
      expect(result.warnings.some(w => w.startsWith("docs.json:") && w.includes(key))).toBe(true);
    }
  });

  it("converts list tabs, mixed imports, snippets and heading links without changing code", async () => {
    const code = "print('fir')  \n  print('oak')";
    const { source, out, page } = fixture({
      "docs.json": "{}",
      "_snippets/plant.mdx": "Grow {plant} with {note}.\n\n```py\n" + code + "\n```",
      "intro.mdx": [
        'import Widget from "./widget.js"', 'import Plant from "/_snippets/plant.mdx"', "",
        "export const description = [", "  'one',", "", "  'two'", "]", "",
        "## Planting {#custom-id}", "", "[go](#custom-id) [https://example.org]", "",
        "<Steps>", '  <Step title="Choose">', '    <Plant plant="OAKVALUE" note="&lt;em&gt;{x} **bold**" unused="lost" />',
        "  </Step>", "</Steps>", "", "1. Try", "",
        '   <Snippet file="plant.mdx" plant="Maple" note="Tree" />', "",
        "   <Tabs>", "   {/* Note */}", '   <Tab title="Sample">', "   <CodeGroup>",
        "     ```py [demo] highlight={1} name={test}", "     print('fir')  ", "       print('oak')", "     ```",
        "   </CodeGroup>", "   </Tab>", "   </Tabs>", "", "{/* a */ code /* b */}",
      ].join("\n"),
    });
    const { warnings } = await migrateFromMintlify(source, out);
    const body = page("intro");
    expect(warnings.join()).not.toMatch(/Could not parse|could not match/);
    expect(warnings.join()).toContain("intro.mdx: Cannot run imported JavaScript");
    expect(warnings.join()).toMatch(/intro.mdx.*unused/);
    expect(body).toContain('id="custom-id"');
    expect(body).toContain('items={["Sample"]}');
    expect(body).toMatch(/<CodeGroup>\s+```py title="demo" \{1\}/);
    expect(body).not.toMatch(/highlight=|name=|<pre>|<em>|\{x\}|\{\/\* a/);
    const text = extractMdxText(body).text;
    for (const value of ["OAKVALUE", "Maple", "<em>{x} **bold**", "https://example.org"]) expect(text).toContain(value);
    const samples: string[] = [];
    visit(mdxParser.parse(body), "code", node => { samples.push(node.value); });
    expect(samples.filter(sample => sample === code)).toHaveLength(3);
    expect(samples.some(sample => sample.includes("export const description") && sample.includes("\n\n"))).toBe(true);
  });

  it("retains frontmatter, endpoint and component text, and reports unsupported fields by page", async () => {
    const { source, out, page } = fixture({
      "docs.json": JSON.stringify({
        navigation: { languages: [{ language: "en", pages: ["en/users"] }, { language: "fr", pages: ["fr/users"] }] },
        redirects: [{ source: "/people", destination: "/en/users.mdx#list" }],
      }),
      "en/users.mdx": [
        "---", "title: Users", "description: User list", "sidebar-title: All", "api: GET https://example.org/users",
        "noindex: true", "custom: retained", "---", "## List", "",
        '<Accordion title="Users" description="Details">Read</Accordion>', "",
        '<Frame hint="Hint">Image</Frame>', "", '<Card cta="Try it" unknown="value">', "  Body", "</Card>", "",
        '<Tooltip headline="Heading" href="https://example.org" tip="Help">Term</Tooltip>', "",
        '<ResponseField name="users" pre="Before" post="After" />', "", '<Badge color="blue" shape="pill">Tier 1</Badge>',
      ].join("\n"),
      "fr/users.mdx": "---\nurl: https://example.org/fr\n---\n",
    });
    const { warnings } = await migrateFromMintlify(source, out);
    const body = page("en/users");
    expect(warnings.join()).not.toContain("Could not parse");
    for (const key of ["noindex", "custom", "unknown"]) expect(warnings.some(w => w.startsWith("en/users.mdx:") && w.includes(key))).toBe(true);
    for (const text of ["title: Users", "description: User list", "sidebarTitle: All", "custom: retained", "GET https://example.org/users",
      "Details", "Hint", "Try it", "Heading", "https://example.org", "Before", "After", "Tier 1"]) expect(body).toContain(text);
    expect(body).not.toMatch(/Badge|pill|blue/);
    expect(page("fr/users")).toContain("](<https://example.org/fr>)");
    expect((await loadConfig(out)).redirects).toEqual([
      { from: "/people", to: "/users#list" }, { from: "/en/users", to: "/users" },
    ]);
  });

  it("bounds repeated snippet expansion and reports the affected page", async () => {
    const files: Record<string, string> = { "docs.json": "{}", "page.mdx": '<Snippet file="0.mdx" />' };
    for (let i = 0; i < 14; i++) files["snippets/" + i + ".mdx"] = ('<Snippet file="' + (i + 1) + '.mdx" />\n\n').repeat(2);
    const { source, out } = fixture(files);
    const result = await migrateFromMintlify(source, out, { dryRun: true });
    expect(result.warnings.some(w => w.startsWith("page.mdx") && w.includes("expansion limit"))).toBe(true);
    expect(result.warnings.length).toBeLessThan(500);
  });
});
