import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { searchChatIndex, type ChatSection } from "./chat.js";

function section(text: string, fields: Partial<ChatSection> = {}): ChatSection {
  return { title: "Docs", heading: "", url: "/docs/start", text, ...fields };
}

it("filters both scopes before scoring, using the build defaults", () => {
  const sections = ["en", "fr"].flatMap(locale =>
    ["v1", "v2"].map(version => section("hello", { locale, version }))
  );
  const index = { sections, currentVersion: "v2", defaultLocale: "en" };
  expect(searchChatIndex(index, "hello")).toEqual([sections[1]]);
  expect(searchChatIndex(index, "hello", { locale: "fr" })).toEqual([sections[3]]);
  expect(searchChatIndex(index, "hello", { version: "v1", locale: "fr" })).toEqual([sections[2]]);
  expect(searchChatIndex(index, "hello", { locale: "de" })).toEqual([]);
  expect(searchChatIndex({ sections }, "hello")).toEqual([]);
});

it("prefers headings and titles, with a small current-page boost", () => {
  const body = section("deployment");
  const heading = section("details", { url: "/docs/other", heading: "Deployment" });
  const title = section("details", { url: "/docs/third", title: "Deployment" });
  const currentPage = "https://example.org/docs/start/#intro";
  const index = { sections: [body, heading, title] };
  expect(searchChatIndex(index, "deployment", { currentPage })).toEqual([heading, title, body]);
  const tied = section("deployment", { url: "/docs/other" });
  expect(searchChatIndex({ sections: [tied, body] }, "deployment", { currentPage })).toEqual([body, tied]);
  expect(searchChatIndex(index, "garlic", { currentPage })).toEqual([]);
  expect(searchChatIndex(index, "  ")).toEqual([]);
});

it("never truncates sections to fit the budget", () => {
  const short = section("sample");
  const long = section("sample ".repeat(20));
  const index = { sections: [long, short] };
  const maxChars = short.title.length + short.url.length + short.text.length;
  expect(searchChatIndex(index, "sample", { maxChars })).toEqual([short]);
  expect(searchChatIndex(index, "sample", { maxChars: maxChars - 1 })).toEqual([]);
});

it.each([
  ["tome.config.js", "Edit tome.config.js", "Tome configuration"],
  ["basePath", "Set basePath here", "Other settings"],
  ["--preview", "Run deploy --preview", "Open a preview"],
  ["redirects", "Add a redirect", "Open a link"],
  ["category", "Browse categories", "Open a link"],
  ["如何安装软件", "安装软件包", "网站部署"],
  ["วิธีติดตั้งโปรแกรม", "ติดตั้งซอฟต์แวร์", "เว็บไซต์"],
  ["検索方法", "検索を有効にする", "画像の設定"],
])("matches %s", (question, answer, other) => {
  const target = section(answer);
  expect(searchChatIndex({ sections: [section(other), target] }, question)[0]).toBe(target);
});

it("loads and searches the built export in a realm without Node globals or builtins", () => {
  execFileSync(process.execPath, ["--experimental-vm-modules", "--input-type=module", "-e", `
    import { createContext, SourceTextModule } from "node:vm";
    import { readFileSync } from "node:fs";
    const context = createContext({});
    function load(url) {
      if (url.protocol !== "file:") throw Error("Unexpected import " + url);
      return new SourceTextModule(readFileSync(url, "utf8"), { context, identifier: url.href });
    }
    async function importChat(entry) {
      const module = load(new URL(import.meta.resolve(entry)));
      await module.link((name, parent) => load(new URL(name, parent.identifier)));
      await module.evaluate();
      return module.namespace;
    }
    const chat = await importChat("@tomehq/core/chat");
    const { exports } = JSON.parse(readFileSync("package.json", "utf8"));
    for (const path of Object.keys(exports)) {
      if (path.startsWith("./chat-")) await importChat("@tomehq/core" + path.slice(1));
    }
    const index = { sections: [{ title: "Settings", url: "/", heading: "", text: "basePath" }] };
    if (!chat.searchChatIndex(index, "basePath").length) throw Error("Missing result");
  `], { cwd: resolve(import.meta.dirname, ".."), stdio: "pipe" });
});
