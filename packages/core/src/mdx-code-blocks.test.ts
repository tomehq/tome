import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { assert, expect, it, vi } from "vitest";
import { extractCodeFenceMetas, parseCodeMeta, processMarkdown, sanitizeHtml } from "./markdown.js";
import { extractMdxText } from "./mdx-text.js";
import tomePlugin from "./vite-plugin.js";
import { convertMintlifyContent } from "./mint-content.js";

const docs = createRequire(new URL("../../docs/package.json", import.meta.url));
const runtime = pathToFileURL(docs.resolve("react/jsx-runtime")).href;

async function compileMdx(source: string): Promise<string> {
  const rollup = tomePlugin({ root: process.cwd() }).find(p => p.name === "@mdx-js/rollup")!;
  const compiled = await (rollup.transform as Function)(source, "/page.mdx");
  return compiled.code;
}

async function renderMdx(source: string) {
  const code = (await compileMdx(source)).replace('"react/jsx-runtime"', JSON.stringify(runtime));
  const { default: Page } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
  // Load the real JSX components through Vite without adding DOM types to core.
  const components = await vi.importActual("../../components/src/index.tsx");
  const page = docs("react").createElement(Page, { components });
  return docs("react-dom/server").renderToStaticMarkup(page) as string;
}

function fence(info: string, code: string) {
  return ["```" + info, code, "```"].join("\n");
}

async function renderBoth(source: string) {
  const markdown = (await processMarkdown(source, "/page.md")).html;
  expect(sanitizeHtml(await renderMdx(source))).toBe(markdown);
  return markdown;
}

it("keeps embedded fences identical across pages that load new languages", async () => {
  const kotlin = fence("kotlin", 'fun main() { println("hi") }');
  const swift = fence("swift", "let n = 42");
  const nested = ["````markdown", kotlin, swift, "````"].join("\n");
  const before = await renderBoth(nested);
  await renderBoth(kotlin + "\n\n" + swift);
  expect(await renderBoth(nested)).toBe(before);
});

it.each([
  ["kotlin", "val n = 1"],
  ["swift", "let n = 42"],
  ["csharp", "int n = 1;"],
  ["hcl", 'name = "sample"'],
  ["powershell", 'Write-Host "hi"'],
  ["xml", '<tag id="one" />'],
  ["JSON", '{"n": 1}'],
  ["c++", "int n = 1;"],
  ["objective-c", "int n = 1;"],
  ["shell-session", '$ echo "hello"'],
])("highlights %s with its bundled grammar", async (lang, code) => {
  const html = await renderBoth(fence(lang + ' title="Sample" {1}', code));
  expect(html).toContain("tome-code-title");
  expect(html).toContain("tome-line-highlight");
  expect(html).toMatch(/<code>.*<span style="color:.*<span style="color:/);
});

it("preserves ANSI colors without displaying escape sequences", async () => {
  const html = await renderBoth(fence("ansi", "\x1b[31mred\x1b[0m"));
  expect(html).toMatch(/<span style="color:#[\da-f]+;--shiki-dark:#[\da-f]+">red<\/span>/i);
  expect(html).not.toContain("[31m");
  expect(html).not.toContain("[0m");
});

it.each(["text", "plaintext", "txt", "plain"])("renders %s as plain text", async lang => {
  const html = await renderBoth(fence(lang, "<x> && y"));
  expect(html).toContain("&lt;x&gt; &amp;&amp; y");
  expect(html).not.toContain('<span style="color:');
});

it("compiles diagrams and math as overridable divs with CodeGroup labels", async () => {
  const source = [
    "<CodeGroup>",
    fence('mermaid title="Flow"', "graph TD; A-->B"),
    fence("math", "x^2"),
    "</CodeGroup>",
  ].join("\n\n");
  const html = await renderMdx(source);
  expect(html).toContain(">Flow</button>");
  expect(html).toContain(">math</button>");
  expect((await compileMdx(source)).match(/_components\.div/g)).toHaveLength(2);
});

it("renders unknown languages as readable text with all fence options", async () => {
  const sample = (lang: string) => fence(lang + ' title="Sample" showLineNumbers {1}', "<x> && y");
  const html = await renderBoth(sample("unknown-lang"));
  expect(html).toBe(await renderBoth(sample("text")));
  expect(html).toContain("&lt;x&gt; &amp;&amp; y");
  expect(html).toContain("data-line-numbers");
  expect(html).toContain("tome-line-highlight");
  expect(html).toContain(">Sample</div>");
});

it("warns at the original fence and renders ordinary TypeScript after a Twoslash error", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const sample = (flag: string) => [
      "---", "title: Example", "---", "",
      fence(`ts ${flag} title="bad.ts" {1}`, 'const n: number = "bad";\nconst s: string = false;'),
    ].join("\n");
    expect(await renderBoth(sample("twoslash"))).toBe(await renderBoth(sample("")));
    expect(warn).toHaveBeenCalledTimes(2);
    for (const page of ["/page.md", "/page.mdx"]) {
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(page + ":5"));
    }
    for (const [message] of warn.mock.calls) {
      expect(message).toContain("Twoslash");
      expect(message).toContain("Type 'string' is not assignable to type 'number'");
      expect(message).not.toContain("Type 'boolean'");
    }
  } finally {
    warn.mockRestore();
  }
}, 30000);

it("trims blank edges but preserves the indentation of the first line", async () => {
  const html = await renderBoth(fence("yaml", "\n  \n    foo: 1\n    bar: 2  \n  "));
  expect(html).toMatch(/<code><span class="line"><span[^>]*> {4}foo</);
  expect(html).toMatch(/<\/span>\n<span class="line"><span[^>]*> {4}bar</);
  expect(html).toContain(">2</span></span></code>");
});

it("parses adjacent line ranges and preserves punctuation in languages", async () => {
  for (const lang of ["js", "c++", "objective-c", "shell-session"]) {
    expect(parseCodeMeta(lang + "{1,3}")).toEqual({ lang, highlightLines: [1, 3] });
    expect(extractCodeFenceMetas(fence(lang + "{1,3}", "test"))).toEqual(["{1,3}"]);
  }
  const code = "const n = 1;\nconst m = 2;\nconst k = 3;";
  const html = await renderBoth(fence("js{1,3}", code));
  expect(html).toBe(await renderBoth(fence("js {1,3}", code)));
  expect(html.match(/tome-line-highlight/g)).toHaveLength(2);
});

it.each(["guides/code-blocks.md", "reference/components.md", "components.mdx"])("renders the CodeGroup example from %s", async path => {
  const source = readFileSync(new URL("../../docs/pages/v3/" + path, import.meta.url), "utf8");
  const example = source.match(/^<CodeGroup>\n[\s\S]*?\n<\/CodeGroup>$/m)?.[0];
  assert.isDefined(example, "Missing CodeGroup example");
  const html = await renderMdx(example);
  expect(html).toContain(">npm</button>");
  expect(html).toContain(">pnpm</button>");
});

it("renders identical code in Markdown and compiled MDX", async () => {
  const source = [
    fence('ts title="app.ts" showLineNumbers {1,3} /count/', [
      "const count = 1;",
      "const old = 2; // [!code --]",
      "const next = 3; // [!code ++]",
    ].join("\n")),
    fence("js", "const html = `<div>${value} &amp;</div>`;"),
    fence("unknown-lang", "<x>{`a`}</x>"),
    fence("", "  plain <code> & {text}"),
    fence("diff", "-gone\n+new"),
    fence("text /$$/", "a $$ b"),
    fence("ts twoslash", 'const greeting = "hello";\n//    ^?'),
  ].join("\n\n");
  const html = await renderMdx(source);
  // Normalize React's attribute casing and HTML entities as the browser does.
  expect(sanitizeHtml(html)).toBe((await processMarkdown(source)).html);
  for (const token of [
    "app.ts", "data-line-numbers", "tome-line-highlight", "tome-word-highlight",
    "tome-line-added", "tome-line-removed", "twoslash-popup", "&lt;x&gt;{`a`}&lt;/x&gt;",
    "--shiki-dark", "&lt;div&gt;", "<pre><code>  plain",
  ]) expect(html).toContain(token);
  expect(html).not.toContain("[!code");
  expect(html).toContain('tome-word-highlight">$$</span>');
}, 30000);

it("renders each imported code label once in steps, lists and mixed groups", async () => {
  const source = [
    "<Steps>", '<Step title="Install">', "<CodeGroup>", fence("sh npm", "echo hello"),
    fence("bash", "echo bye"), "</CodeGroup>", "</Step>", "</Steps>", "",
    "1. Example", "",
    ["<CodeGroup>", fence("mermaid Diagram", "graph TD; A-->B"), fence("ts app.ts", "a()"), "</CodeGroup>"]
      .join("\n").replace(/^/gm, "   "), "",
    "<CodeGroup>", fence("js Demo {1}", "b()"), '<Tab title="Notes">Text</Tab>', "</CodeGroup>",
  ].join("\n");
  const { converted } = convertMintlifyContent(source);
  expect(converted.match(/<CodeGroup>/g)).toHaveLength(2);
  expect(converted).toContain('<Tabs items={["Demo","Notes"]}>');
  const html = await renderMdx(converted);
  for (const label of ["npm", "bash", "Diagram", "app.ts", "Demo", "Notes"]) {
    expect(html.split(">" + label + "</button>")).toHaveLength(2);
  }
  expect(html).not.toContain("tome-code-title");
  expect(html).toContain('data-mermaid="' + Buffer.from("graph TD; A-->B").toString("base64") + '"');
  expect(html).toContain("tome-line-highlight");
});

it("renders the whole imported fence title with inner quotes", async () => {
  const { converted } = convertMintlifyContent(fence('js [say "hi"]', "a()"));
  expect(converted).toContain(`title="say 'hi'"`);
  const html = await renderMdx(converted);
  expect(html.replaceAll("&#x27;", "'")).toContain(">say 'hi'</div>");
});

it("keeps titles in CodeGroup tabs and plain code in search and downloads", async () => {
  const first = fence('js title="demo.js" {1}', "const x = 1;");
  const second = fence("bash", "echo hello");
  const plain = fence("", "plain text");
  const source = ["<CodeGroup>", first, second, plain, "</CodeGroup>"].join("\n\n");
  const html = await renderMdx(source);
  expect(html).toContain(">demo.js</button>");
  expect(html).toContain(">bash</button>");
  expect(html).toContain(">Code</button>");
  expect(html).not.toContain("tome-code-title");
  expect(html).toContain("tome-line-highlight");
  expect(html.match(/echo/g)).toHaveLength(1);
  const closedPanel = html.match(/<strong>bash<\/strong>([\s\S]*?)<\/pre>/)?.[1];
  expect(closedPanel).toMatch(/<code><span class="line"><span[^>]*>echo<\/span><span[^>]*> hello<\/span><\/span><\/code>$/);
  expect(html).toContain('data-code-label="demo.js"');
  expect(extractMdxText(source)).toMatchObject({
    text: "const x = 1;\n\necho hello\n\nplain text",
    markdown: [first, second, plain].join("\n\n"),
  });
});

it("highlights nested fences and leaves Mermaid and math for their own renderers", async () => {
  const html = await renderMdx([
    '<Steps>', '<Step title="Install">', '<Tabs items={["npm"]}>', '<Tab>',
    fence('bash title="Install Tome"', "npm install tome"),
    "</Tab>", "</Tabs>", "</Step>", "</Steps>",
    fence("mermaid", "graph TD; A-->B"), fence("math", "x^2"),
  ].join("\n\n"));
  expect(html).toContain("tome-code-title");
  expect(html).toContain("shiki-themes");
  expect(html).toContain(`data-mermaid="${Buffer.from("graph TD; A-->B").toString("base64")}"`);
  expect(html).toContain(`data-math="${Buffer.from("x^2").toString("base64")}"`);
});

it("treats titles and code as text", async () => {
  const html = await renderMdx(fence('js title="<b>title</b>"', 'const s = "<i>{text}</i>";'));
  expect(html).toContain("&lt;b&gt;title&lt;/b&gt;");
  expect(html).toContain("&lt;i&gt;{text}&lt;/i&gt;");
});

it("compiles highlighted tokens as one HTML string inside the overridable pre", async () => {
  const code = await compileMdx(fence("ts", "const one = 1;\nconst two = one + 1;"));
  expect(code).toContain("_components.pre");
  expect(code).not.toContain("_components.span");
  expect(code.match(/dangerouslySetInnerHTML/g)).toHaveLength(1);
  expect(code).toContain("<span style=");
});

it("keeps HTML inert in titles, code and Twoslash hints", async () => {
  const html = await renderMdx(fence('ts twoslash title="<img src=x>"', [
    'const tag = "</code><img src=x>";',
    "//    ^?",
  ].join("\n")));
  expect(html).not.toContain("<img");
  expect(html).toContain('tome-code-title">&lt;img src=x&gt;');
  const escaped = "&lt;/code&gt;&lt;img src=x&gt;";
  const hint = html.match(/<code class="twoslash-popup-code">([\s\S]*?)<\/code>/)?.[1];
  assert.isDefined(hint);
  expect(hint).toContain(escaped);
  expect(html.replace(hint, "")).toContain(escaped);
}, 30000);
