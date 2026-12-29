import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import tomePlugin from "./vite-plugin.js";
import type { ChatIndex } from "./chat.js";
import { expect, it } from "vitest";
import { searchChatIndex } from "./chat.js";

// Fixed before ranking work. Some v3 pages cover the same material. Count only
// the named page, even if another page could also answer the question.
const questions = [
  ["What version of Node do I need to get started?", "installation"],
  ["How can I keep the old docs online when we release v4?", "guides/versioning"],
  ["Where do I set basePath if my docs live under /docs/?", "configuration"],
  ["Can I give a page a shorter name in the sidebar?", "reference/frontmatter"],
  ["Does a nested index.md get its own URL?", "concepts/file-routing"],
  ["How do I make dark mode follow the system setting?", "theming"],
  ["Can I use a FileTree to show my folder layout?", "components"],
  ["Where do I put my Algolia credentials for search?", "guides/search"],
  ["How can I see what people searched for that returned zero results?", "guides/search-analytics"],
  ["How do I stop the same reader leaving feedback twice?", "guides/feedback-widget"],
  ["Can I pull pages straight from a Notion database?", "guides/content-sources"],
  ["I moved a page. How do I keep old links working?", "guides/redirects"],
  ["Can I import our GitBook without rewriting every page?", "guides/migration"],
  ["How do I hide unfinished work from production but see it locally?", "guides/draft-pages"],
  ["Can a child snippet use variables from its parent?", "guides/snippets"],
  ["How do I show inferred TypeScript types when someone hovers over code?", "guides/code-blocks"],
  ["How do I turn JSDoc comments into API docs?", "guides/typedoc"],
  ["How can I fail CI if an OpenAPI change breaks clients?", "guides/api-diff"],
  ["Can I document events and REST endpoints on the same site?", "guides/asyncapi"],
  ["How do I send a bearer token from the playground?", "api-auth"],
  ["How do I get raw Markdown instead of HTML for a URL?", "guides/content-negotiation"],
  ["How long does an SSO login last?", "guides/sso"],
  ["Who can give a teammate the editor role?", "guides/rbac"],
  ["How do I take the password off my site?", "guides/password-protection"],
  ["What CNAME record should I use for my own domain?", "tutorials/deploy-to-cloud"],
  ["How do I make a --preview deploy expire sooner?", "reference/cli"],
  ["How do I add Google Tag Manager in tome.config.js?", "guides/third-party-analytics"],
  ["Can I remove the Powered by Tome link?", "guides/white-label"],
  ["Which plugin hook lets me change the routes?", "guides/plugins"],
  ["What gets sent to OpenAI when I search locally?", "guides/ai-search"],
];

it("retrieves the expected page from the v3 docs", async () => {
  const root = mkdtempSync(join(tmpdir(), "tome-chat-quality-"));
  try {
    writeFileSync(join(root, "tome.config.js"), 'export default { name: "Tome", ai: { enabled: true } };');
    const pagesDir = resolve(import.meta.dirname, "../../docs/pages/v3");
    const plugin = tomePlugin({ root, pagesDir }).find(p => p.name === "vite-plugin-tome")!;
    await (plugin.configResolved as Function)({ command: "build" });
    const assets = new Map<string, string>();
    await (plugin.generateBundle as Function).call({
      emitFile: (file: { fileName: string; source: string }) => assets.set(file.fileName, file.source),
    }, {}, {});
    const index: ChatIndex = JSON.parse(assets.get("_tome/chat-index.json")!);
    const misses: string[] = [];
    let first = 0;
    let topFive = 0;
    for (const [question, expected] of questions) {
      const results = searchChatIndex(index, question).slice(0, 5);
      const rank = results.findIndex(s => s.url.split("#")[0] === "/" + expected);
      if (rank === 0) first++;
      if (rank >= 0) topFive++;
      if (rank !== 0) misses.push(`${question} → ${expected} (${rank < 0 ? "miss" : rank + 1}), first was ${results[0]?.url}`);
    }
    const report = [`First: ${first}, top five: ${topFive} of ${questions.length}`, ...misses].join("\n");
    // Measured on the v3 docs: 26 first and 29 in the top five.
    expect(first, report).toBeGreaterThanOrEqual(24);
    expect(topFive, report).toBeGreaterThanOrEqual(28);
    for (const question of unanswered) expect(searchChatIndex(index, question), question).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);

const unanswered = [
  "How do I prune hydrangeas?",
  "What is the capital of Mongolia?",
  "Can I refinance my mortgage?",
];
