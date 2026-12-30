import { closeSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { version } from "../package.json";

export function writeProjectFiles(root: string, projectName: string, cliVersion = version) {
  mkdirSync(join(root, ".tome"), { recursive: true });
  projectFiles(projectName, cliVersion, (path, contents) => {
    const target = join(root, path);
    if (!existsSync(target)) writeFileSync(target, contents);
  });
}

function projectFiles(projectName: string, cliVersion: string, write: (path: string, contents: string) => void, packageName = projectName) {
  write("package.json", JSON.stringify({
    name: packageName,
    private: true,
    type: "module",
    scripts: {
      dev: "tome dev",
      build: "tome build",
      deploy: "tome deploy",
    },
    devDependencies: {
      "@tomehq/cli": `^${cliVersion}`,
      "@tomehq/theme": `^${cliVersion}`,
      react: "^19.0.0",
      "react-dom": "^19.0.0",
    },
  }, null, 2) + "\n");
  write("index.html", `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${projectName.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,wght@0,300;0,400;0,500;0,600;0,700;1,400&family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet" />
    <style>
      *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
      body { -webkit-font-smoothing: antialiased; }
      ::-webkit-scrollbar { width: 6px; height: 6px; }
      ::-webkit-scrollbar-track { background: transparent; }
      ::-webkit-scrollbar-thumb { background: #333; border-radius: 3px; }
    </style>
  </head>
  <body>
    <div id="tome-root"></div>
    <script type="module" src="./.tome/entry.tsx"></script>
  </body>
</html>
`);
  write(".tome/entry.tsx", `// Bootstraps the Tome documentation shell.
// Configure your site in tome.config.js instead.
import "@tomehq/theme/entry";
`);
}

type NavEntry = string | { pages: NavEntry[] };

export function pageIds(entries: NavEntry[]): string[] {
  return entries.flatMap(entry => typeof entry === "string" ? [entry] : pageIds(entry.pages));
}

type Output = string | { source: string };

/** Plan the entire import so dry runs check the same targets as real writes. */
export class MigrationOutput {
  private spellings = new Map<string, string>();
  private files = new Map<string, Output>();

  constructor(source: string, private root: string) {
    this.root = resolve(root);
    if (existsSync(root) && realpathSync(source) === realpathSync(root)) {
      throw new Error("Source and output are the same directory: " + root);
    }
  }

  add(path: string, data: Output) {
    const target = resolve(this.root, path);
    if (!target.startsWith(this.root + sep)) throw new Error("Invalid output path: " + path);
    if (this.files.has(target)) throw new Error("Multiple files would write to " + target);
    const key = target.normalize().toLowerCase();
    const previous = this.spellings.get(key);
    if (previous) throw new Error(`Output paths differ only by case or Unicode spelling: ${previous} and ${path}`);
    this.spellings.set(key, path);
    this.files.set(target, data);
  }

  copyDirectory(source: string, dest: string, warnings: string[]) {
    const stat = lstatSync(source, { throwIfNoEntry: false });
    if (!stat) return;
    const warnLink = (path: string) => {
      // A page scan may already have reported the link in this asset directory.
      const message = path + ": skipped symbolic link";
      if (!warnings.includes(message)) warnings.push(message);
    };
    if (stat.isSymbolicLink()) return warnLink(source);
    for (const entry of readdirSync(source, { withFileTypes: true })) {
      const path = join(source, entry.name);
      const target = join(dest, entry.name);
      if (entry.isSymbolicLink()) warnLink(path);
      if (entry.isDirectory()) this.copyDirectory(path, target, warnings);
      if (entry.isFile()) this.add(target, { source: path });
    }
  }

  finish(dryRun: boolean | undefined, name: string, pages: string[], navigation: NavEntry[] = [], prefix = "") {
    const packageName = name.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "docs";
    projectFiles(name, version, (path, data) => this.add(path, data), packageName);
    const byId = new Map(pages.map(file => [file.replace(/\.mdx?$/, ""), file]));
    if (!byId.has("index")) {
      const first = pageIds(navigation).map(id => byId.get(id) ?? byId.get(id + "/index")).find(Boolean) ?? pages[0];
      const dir = join("pages", prefix);
      const home = first ? this.files.get(resolve(this.root, dir, first)) : undefined;
      this.add(join(dir, first?.endsWith(".mdx") ? "index.mdx" : "index.md"), home ?? "# Documentation\n");
    }

    this.write(dryRun);
  }

  private write(dryRun = false) {
    const conflicts = new Set<string>();
    for (const target of this.files.keys()) {
      const parents: string[] = [];
      for (let path = target; ; path = dirname(path)) {
        parents.push(path);
        if (path === this.root) break;
      }
      for (const path of parents.reverse()) {
        const stat = lstatSync(path, { throwIfNoEntry: false });
        if ((stat && (path === target || !stat.isDirectory())) || (path !== target && this.files.has(path))) {
          conflicts.add(relative(this.root, path) || this.root);
          break;
        }
      }
    }
    if (conflicts.size) throw new Error("Cannot overwrite existing files: " + [...conflicts].join(", "));
    if (dryRun) return;

    const written: string[] = [];
    try {
      for (const [path, data] of this.files) {
        mkdirSync(dirname(path), { recursive: true });
        if (typeof data === "string") {
          const file = openSync(path, "wx");
          written.push(path);
          try {
            writeFileSync(file, data);
          } finally {
            closeSync(file);
          }
        } else {
          copyFileSync(data.source, path, constants.COPYFILE_EXCL);
          written.push(path);
        }
      }
    } catch (error) {
      for (const path of written) unlinkSync(path);
      throw error;
    }
  }
}
