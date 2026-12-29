import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  mkdtempSync,
  rmSync,
  symlinkSync,
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} from "fs";
import { createRequire } from "module";
import { join, dirname, matchesGlob } from "path";
import { tmpdir } from "os";
import { execSync, spawn, spawnSync } from "child_process";
import { fileURLToPath } from "url";
import { stripVTControlCharacters } from "util";

const __dir = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = join(__dir, "cli.ts");
const ROOT = join(__dir, "..", "..", "..");
const TSX = join(ROOT, "node_modules", ".bin", "tsx");

describe("built CLI link checks", () => {
  let site: string;

  beforeEach(() => {
    site = mkdtempSync(join(tmpdir(), "tome-build-"));
    mkdirSync(join(site, "pages"));
    mkdirSync(join(site, "public"));
    writeFileSync(join(site, "index.html"), "<html><head></head><body></body></html>");
  });

  afterEach(() => rmSync(site, { recursive: true, force: true }));

  function build() {
    const result = spawnSync(process.execPath, [join(__dir, "../dist/cli.js"), "build"], {
      cwd: site,
      encoding: "utf8",
      // Keep npx pagefind and git off PATH for this isolated build.
      env: { ...process.env, PATH: "", NO_COLOR: "1" },
    });
    if (result.error) throw result.error;
    return { status: result.status, output: result.stdout + result.stderr };
  }

  it("checks static MDX links and headings inside JSX, ignoring comments and computed targets", () => {
    // Import the page through Rollup with the same React runtime as the docs site.
    symlinkSync(join(ROOT, "packages/docs/node_modules"), join(site, "node_modules"), "junction");
    writeFileSync(join(site, "index.html"), `
      <script type="module">
        import Guide from "virtual:tome/page/guide";
        console.log(Guide);
      </script>
    `);
    writeFileSync(join(site, "tome.config.mjs"), 'export default { name: "Docs", strictLinks: true }');
    writeFileSync(join(site, "pages/index.md"), "[nested](/guide#install-1) [explicit](/guide#custom)");
    writeFileSync(join(site, "pages/guide.mdx"), [
      "---", "title: Guide", "---",
      'export const url = "/dynamic"', "",
      '<a href={url}>computed</a>',
      '{/* <a href="/commented-out">comment</a> */}', "",
      "<section>", "", "## Install", "", "## Install", "",
      '<h3 id={"custom"}>Heading</h3>',
      '<a href={"/guide"}>literal</a>', "",
      "[nested](/absent)", "", '<a href={"/missing"}>missing</a>', "</section>",
    ].join("\n"));
    const { status, output } = build();
    expect(output).toContain("2 broken links found (5 total checked)");
    expect(output).toMatch(/guide.mdx:18\s+→ \/absent/);
    expect(output).toMatch(/guide.mdx:20\s+→ \/missing/);
    expect(status).toBe(1);
  });

  it("omits drafts from navigation and checks remote pages and locale fallbacks", () => {
    writeFileSync(join(site, "tome.config.mjs"), `
      export default {
        name: "Docs", strictLinks: true, math: true,
        navigation: [{ group: "Docs", pages: ["index", "draft", "remote"] }],
        i18n: { defaultLocale: "en", locales: ["en", "fr"], fallback: true },
        contentSources: [{ name: "test", async fetchPages() {
          return [{ id: "remote", format: "md", content: "## News\\n\\n[fallback](/fr/guide#setup-1)" }];
        } }],
      };
    `);
    mkdirSync(join(site, "pages/en"));
    writeFileSync(join(site, "pages/en/index.md"), "[remote](/remote#news)");
    writeFileSync(join(site, "pages/en/draft.md"), "---\ndraft: true\n---\n# Draft");
    writeFileSync(join(site, "pages/en/guide.md"), "## Setup\n\n$x^2$\n\n## Setup");
    const { status, output } = build();
    expect(output).toContain("5 internal links checked — all valid");
    expect(status).toBe(0);
  });

  it("reports links to drafts in content and unknown navigation entries", () => {
    writeFileSync(join(site, "tome.config.mjs"), `
      export default { name: "Docs", strictLinks: true,
        navigation: [{ group: "Docs", pages: ["draft", "unknown"] }] };
    `);
    writeFileSync(join(site, "pages/draft.md"), "---\ndraft: true\n---\n# Draft");
    writeFileSync(join(site, "pages/index.md"), "[draft](/draft)");
    const { status, output } = build();
    expect(output).toContain("2 broken links found (2 total checked)");
    expect(output).toContain('Page "draft" does not exist');
    expect(output).toContain('Navigation references page "unknown"');
    expect(status).toBe(1);
  });

  it("checks snippet and plugin output with line numbers in the original page", () => {
    mkdirSync(join(site, "snippets"));
    writeFileSync(join(site, "snippets/shared.md"), "## Included\n\n[bad](/from-snippet)");
    writeFileSync(join(site, "remark.mjs"), `
      export default () => async tree => {
        tree.children.push({ type: "heading", depth: 2, children: [{type: "text", value: "Inserted"}] });
      };
    `);
    writeFileSync(join(site, "rehype.mjs"), `
      export default () => tree => {
        tree.children.find(node => node.properties?.id === "original").properties.id = "renamed";
        tree.children.push({ type: "element", tagName: "a", properties: { href: "/from-plugin" }, children: [] });
      };
    `);
    writeFileSync(join(site, "tome.config.mjs"), `
      export default { name: "Docs", strictLinks: true, plugins: {
        remark: [new URL("./remark.mjs", import.meta.url).href],
        rehype: [new URL("./rehype.mjs", import.meta.url).href],
      }};
    `);
    writeFileSync(join(site, "pages/index.md"), [
      "---", "title: Test", "---", "## Original", "",
      '::snippet{file="shared.md"}', "",
      "[a](/#included) [b](/#inserted) [c](/#renamed) [d](/#original)",
    ].join("\n"));
    const { status, output } = build();
    expect(output).toContain("3 broken links found (6 total checked)");
    expect(output).toMatch(/index.md:6\s+→ \/from-snippet/);
    expect(output).toMatch(/index.md:8\s+→ \/#original/);
    expect(output).toContain("/from-plugin");
    expect(status).toBe(1);
  });

  it("checks relative old-version links and absolute links across versions", () => {
    writeFileSync(join(site, "tome.config.mjs"), `
      export default { name: "Docs", strictLinks: true,
        versioning: { current: "v2", versions: ["v2", "v1"] } };
    `);
    mkdirSync(join(site, "pages/v1"));
    mkdirSync(join(site, "pages/v2"));
    writeFileSync(join(site, "pages/v1/index.md"), "[old](./guide#old) [latest](/guide#new)");
    writeFileSync(join(site, "pages/v1/guide.md"), "## Old");
    writeFileSync(join(site, "pages/v2/guide.md"), "## New\n\n[archive](/v1/guide#old)");
    const { status, output } = build();
    expect(output).toContain("3 internal links checked — all valid");
    expect(status).toBe(0);
  });

  it.each([false, true])("reports post-build errors with strictLinks=%s", strict => {
    writeFileSync(join(site, "pages/index.md"), "# Home");
    // Block creation of the image directory and remove the source after bundling.
    writeFileSync(join(site, "public/og"), "file");
    writeFileSync(join(site, "tome.config.mjs"), `
      import { unlinkSync } from "node:fs";
      export default {
        name: "Docs",
        strictLinks: ${strict},
        tomePlugins: [{ hooks: { buildEnd() { unlinkSync("pages/index.md"); } } }],
      };
    `);
    const { status, output } = build();
    expect(output).toMatch(/OG image generation skipped\s+Reason: .*og/);
    expect(output).toMatch(/Link check could not run: .*ENOENT.*index.md/);
    expect(status).toBe(strict ? 1 : 0);
  });

  it.each([false, true])("checks generated API routes and static files with strictLinks=%s", strict => {
    writeFileSync(join(site, "tome.config.mjs"), `
      export default {
        name: "Docs", strictLinks: ${strict}, basePath: "/docs/",
        api: { spec: "api.json", path: "/events" },
      };
    `);
    writeFileSync(join(site, "api.json"), JSON.stringify({
      openapi: "3.0.0", info: { title: "Events", version: "1" }, paths: {},
    }));
    writeFileSync(join(site, "public/file name.pdf"), "contents");
    writeFileSync(join(site, "pages/index.md"),
      "[api](/docs/events) [file](/docs/file%20name.pdf#page=2) [missing](/docs/missing.pdf)");
    const { status, output } = build();
    expect(output).toContain("1 broken link found (3 total checked)");
    expect(output).toContain("/docs/missing.pdf");
    expect(status).toBe(strict ? 1 : 0);
  });
});

describe("CLI init command", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tome-cli-test-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  function runInit(name?: string): string {
    const args = name ? `init ${name}` : "init";
    return execSync(`${TSX} ${CLI_PATH} ${args}`, {
      cwd: tmpDir,
      encoding: "utf-8",
      env: { ...process.env, NODE_NO_WARNINGS: "1" },
    });
  }

  // ── Directory structure ───────────────────────────────────

  it("creates project directory with subdirectories", () => {
    runInit("test-docs");
    const dir = join(tmpDir, "test-docs");
    expect(existsSync(join(dir, "pages"))).toBe(true);
    expect(existsSync(join(dir, "public"))).toBe(true);
    expect(existsSync(join(dir, "styles"))).toBe(true);
  });

  // ── tome.config.js ───────────────────────────────────────

  it("writes tome.config.js with project name", () => {
    runInit("test-docs");
    const config = readFileSync(
      join(tmpDir, "test-docs", "tome.config.js"),
      "utf-8",
    );
    expect(config).toContain('name: "test-docs"');
    expect(config).toContain("navigation");
  });

  // ── package.json ──────────────────────────────────────────

  it("writes package.json with project name and dependencies", () => {
    runInit("test-docs");
    const pkg = JSON.parse(
      readFileSync(join(tmpDir, "test-docs", "package.json"), "utf-8"),
    );
    expect(pkg.name).toBe("test-docs");
    expect(pkg.scripts.dev).toBe("tome dev");
    expect(pkg.scripts.build).toBe("tome build");
    expect(pkg.devDependencies["@tomehq/cli"]).toBeDefined();
    expect(pkg.dependencies?.["@tomehq/core"]).toBeUndefined();
    expect(pkg.devDependencies["@tomehq/core"]).toBeUndefined();
    expect(pkg.devDependencies["@tomehq/theme"]).toBeDefined();
  });

  it("deploys with the package manager and lockfile from the init instructions", () => {
    const output = stripVTControlCharacters(runInit("test-docs"));
    const read = (path: string) => readFileSync(join(tmpDir, "test-docs", path), "utf8");
    const manager = output.match(/^\s*(\w+) install\s*$/m)?.[1];
    expect(manager).toBe("npm");
    expect(read("pages/tutorials/getting-started.md")).toContain(`\n${manager} install\n`);

    expect(read("pages/tutorials/deploy.md")).toContain("npm run build\nnpm run deploy");
    expect(read("pages/reference/cli.md")).toContain("tome build\ntome deploy");

    // Use the YAML parser already installed for @tomehq/core.
    const { parse } = createRequire(join(ROOT, "packages/core/package.json"))("yaml");
    const workflow = parse(read(".github/workflows/deploy.yml"));
    const steps: { uses?: string; with?: Record<string, string>; run?: string }[] =
      workflow.jobs.deploy.steps;
    const node = steps.find(step => step.uses?.startsWith("actions/setup-node@"));
    expect(node?.with?.cache).toBe(manager);
    expect(node?.with?.["cache-dependency-path"] ?? "package-lock.json").toBe("package-lock.json");
    expect(node?.with?.["node-version"]).toBe("^22.22.2");
    expect(steps.some(step => step.uses?.startsWith("pnpm/action-setup@"))).toBe(false);

    const ignored = read(".gitignore").split(/\r?\n/).filter(Boolean);
    expect(ignored.some(pattern => matchesGlob("package-lock.json", pattern.replace(/^\//, "")))).toBe(false);
    const pkg = JSON.parse(read("package.json"));
    const commands = steps.filter(step => step.run);
    expect(commands[0].run).toBe(`${manager} ci`);
    expect(commands[1].run).toBe(`${manager} run build`);
    expect(pkg.scripts.build).toBe("tome build");

    const env = { TOME_TOKEN: "${{ secrets.TOME_TOKEN }}" };
    expect(commands.slice(2)).toMatchObject([
      { if: "github.event_name == 'pull_request'", run: "npx tome deploy --preview", env },
      { if: "github.event_name == 'push'", run: "npx tome deploy", env },
    ]);
  });

  // ── Starter pages ────────────────────────────────────────

  it("writes index.md with welcome content", () => {
    runInit("test-docs");
    const index = readFileSync(
      join(tmpDir, "test-docs", "pages", "index.md"),
      "utf-8",
    );
    expect(index).toContain("# test-docs");
    expect(index).toContain("title:");
  });

  it("writes tutorials/getting-started.md", () => {
    runInit("test-docs");
    const gs = readFileSync(
      join(tmpDir, "test-docs", "pages", "tutorials", "getting-started.md"),
      "utf-8",
    );
    expect(gs).toContain("title: Getting Started");
  });

  it("writes guides/components.mdx", () => {
    runInit("test-docs");
    const comp = readFileSync(
      join(tmpDir, "test-docs", "pages", "guides", "components.mdx"),
      "utf-8",
    );
    expect(comp).toContain("title: Using Components");
    expect(comp).toContain("Callout");
  });

  // ── index.html & entry.tsx ────────────────────────────────

  it("writes index.html with tome-root div", () => {
    runInit("test-docs");
    const html = readFileSync(
      join(tmpDir, "test-docs", "index.html"),
      "utf-8",
    );
    expect(html).toContain("tome-root");
    expect(html).toContain("entry.tsx");
  });

  it("writes .tome/entry.tsx", () => {
    runInit("test-docs");
    const entry = readFileSync(
      join(tmpDir, "test-docs", ".tome", "entry.tsx"),
      "utf-8",
    );
    expect(entry).toContain("@tomehq/theme/entry");
  });

  // ── .gitignore ────────────────────────────────────────────

  it("writes .gitignore", () => {
    runInit("test-docs");
    const gi = readFileSync(
      join(tmpDir, "test-docs", ".gitignore"),
      "utf-8",
    );
    expect(gi).toContain("node_modules/");
    expect(gi).toContain("out/");
  });

  // ── Default name ──────────────────────────────────────────

  it("uses 'my-docs' as default name when no argument given", () => {
    runInit();
    expect(existsSync(join(tmpDir, "my-docs"))).toBe(true);
    const pkg = JSON.parse(
      readFileSync(join(tmpDir, "my-docs", "package.json"), "utf-8"),
    );
    expect(pkg.name).toBe("my-docs");
  });

  // ── Error: directory already exists ───────────────────────

  it("fails when target directory already exists", () => {
    mkdirSync(join(tmpDir, "existing-dir"));
    expect(() => runInit("existing-dir")).toThrow();
  });

  // ── Success output ────────────────────────────────────────

  it("outputs success message with project name", () => {
    const output = runInit("test-docs");
    expect(output).toContain("test-docs");
  });
});

// ── algolia:init command (TOM-16) ─────────────────────────

describe("CLI algolia:init command", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tome-algolia-test-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  function runAlgoliaInit(extraArgs = ""): string {
    return execSync(`${TSX} ${CLI_PATH} algolia:init ${extraArgs}`, {
      cwd: tmpDir,
      encoding: "utf-8",
      env: { ...process.env, NODE_NO_WARNINGS: "1" },
    });
  }

  it("generates .docsearch.json file", () => {
    runAlgoliaInit();
    expect(existsSync(join(tmpDir, ".docsearch.json"))).toBe(true);
  });

  it("generates valid JSON with required fields", () => {
    runAlgoliaInit();
    const content = readFileSync(join(tmpDir, ".docsearch.json"), "utf-8");
    const config = JSON.parse(content);
    expect(config).toHaveProperty("index_name");
    expect(config).toHaveProperty("start_urls");
    expect(config).toHaveProperty("selectors");
    expect(config.selectors).toHaveProperty("lvl0");
    expect(config.selectors).toHaveProperty("text");
  });

  it("uses default URL when no tome.config.js exists", () => {
    runAlgoliaInit();
    const config = JSON.parse(readFileSync(join(tmpDir, ".docsearch.json"), "utf-8"));
    expect(config.start_urls[0]).toBe("https://YOUR_DOCS_URL");
  });

  it("respects --url flag", () => {
    runAlgoliaInit("--url https://docs.example.com");
    const config = JSON.parse(readFileSync(join(tmpDir, ".docsearch.json"), "utf-8"));
    expect(config.start_urls[0]).toBe("https://docs.example.com");
    expect(config.sitemap_urls[0]).toBe("https://docs.example.com/sitemap.xml");
  });

  it("reads site name from tome.config.js when available", () => {
    const { writeFileSync: wfs } = require("fs");
    wfs(
      join(tmpDir, "tome.config.js"),
      `export default { name: "Acme Docs" };\n`,
    );
    runAlgoliaInit();
    const config = JSON.parse(readFileSync(join(tmpDir, ".docsearch.json"), "utf-8"));
    expect(config.index_name).toBe("acme-docs");
  });

  it("includes tome-content selectors for text", () => {
    runAlgoliaInit();
    const config = JSON.parse(readFileSync(join(tmpDir, ".docsearch.json"), "utf-8"));
    expect(config.selectors.text).toContain("tome-content");
  });

  it("outputs success message", () => {
    const output = runAlgoliaInit();
    expect(output).toContain(".docsearch.json");
  });
});

// ── deploy command (TOM-22) ───────────────────────────────

describe("CLI deploy command", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tome-deploy-cli-test-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  const deploy = (args: string[]) => spawnSync(TSX, [CLI_PATH, "deploy", ...args], {
    cwd: tmpDir, encoding: "utf-8", env: { ...process.env, TOME_TOKEN: "local-test" },
  });

  describe.each([{ args: [] }, { args: ["--preview", "--branch", "test"] }])("deploy $args", ({ args }) => {
    it("rejects a subpath before collecting files", () => {
      writeFileSync(join(tmpDir, "tome.config.mjs"), 'export default { basePath: "/docs/" }');
      const result = deploy(args);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Tome Cloud serves docs from the root");
      expect(result.stderr).toContain("basePath");
      expect(result.stderr).toContain("tome build");
    });

    it("explains missing builds at the root", () => {
      writeFileSync(join(tmpDir, "tome.config.js"), 'export default { basePath: "/" }');
      const result = deploy(args);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("tome build");
      expect(result.stderr).not.toContain("basePath");
    });
  });

  it("fails when not logged in (no auth token)", () => {
    // Use a fake HOME so ~/.tome/config does not exist
    const fakeHome = mkdtempSync(join(tmpdir(), "tome-fake-home-"));

    try {
      execSync(`${TSX} ${CLI_PATH} deploy`, {
        cwd: tmpDir,
        encoding: "utf-8",
        env: {
          ...process.env,
          NODE_NO_WARNINGS: "1",
          HOME: fakeHome,
        },
      });
      // Should not reach here
      expect.unreachable("deploy should have failed");
    } catch (err: any) {
      expect(err.status).not.toBe(0);
      expect(err.stderr || err.stdout).toMatch(/Not logged in|tome login/);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });
});

// ── mcp command ──────────────────────────────────────────

describe("CLI mcp command", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tome-mcp-cli-test-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("fails when mcp.json manifest is missing", () => {
    try {
      execSync(`${TSX} ${CLI_PATH} mcp --outDir out`, {
        cwd: tmpDir,
        encoding: "utf-8",
        env: { ...process.env, NODE_NO_WARNINGS: "1" },
      });
      expect.unreachable("mcp should have failed");
    } catch (err: any) {
      expect(err.status).not.toBe(0);
      expect(err.stderr).toContain("MCP manifest not found");
    }
  });

  it("does not write banner to stdout (protocol channel)", () => {
    try {
      execSync(`${TSX} ${CLI_PATH} mcp --outDir out`, {
        cwd: tmpDir,
        encoding: "utf-8",
        env: { ...process.env, NODE_NO_WARNINGS: "1" },
      });
    } catch (err: any) {
      // stdout must be clean — banner goes to stderr
      const stdout = err.stdout || "";
      expect(stdout).not.toContain("Tome");
      expect(stdout).not.toContain("Starting MCP server");
      // stderr should have the banner
      expect(err.stderr).toContain("Starting MCP server");
    }
  });

  it("starts server and responds to MCP protocol", async () => {
    // Create a minimal manifest
    const outDir = join(tmpDir, "out");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "mcp.json"), JSON.stringify({
      name: "Test Docs",
      version: "1.0.0",
      pages: [{ url: "/hello", title: "Hello", description: "Test page", headings: [], tags: [] }],
    }));

    const proc = spawn(TSX, [CLI_PATH, "mcp", "--outDir", "out"], {
      cwd: tmpDir,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, NODE_NO_WARNINGS: "1" },
    });

    const stdout = await new Promise<string>((resolve) => {
      let output = "";
      proc.stdout.on("data", (d: Buffer) => { output += d.toString(); });

      // Send initialize message (newline-delimited JSON per MCP SDK)
      setTimeout(() => {
        const msg = JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "initialize",
          params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1.0" } },
        });
        proc.stdin.write(msg + "\n");
      }, 2000);

      setTimeout(() => {
        proc.kill();
        resolve(output);
      }, 4000);
    });

    const response = JSON.parse(stdout.trim().split("\n")[0]);
    expect(response.result.serverInfo.name).toBe("Test Docs");
    expect(response.result.capabilities).toHaveProperty("tools");
    expect(response.result.capabilities).toHaveProperty("resources");
  }, 10000);
});
