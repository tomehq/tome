import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { it } from "vitest";

const packages = resolve(import.meta.dirname, "../..");

it.each(["core", "cli", "components"])("loads built %s entry points in plain Node", (pkg) => {
  const cwd = resolve(packages, pkg);
  if (!existsSync(resolve(cwd, "dist"))) {
    throw new Error(`Missing packages/${pkg}/dist. Run pnpm build before testing.`);
  }

  const manifest = JSON.parse(readFileSync(resolve(cwd, "package.json"), "utf8"));
  // Resolve core through its public export map. Components publishes TSX for Vite.
  const entries = manifest.exports
    ? Object.keys(manifest.exports).map(key => manifest.name + key.slice(1))
    : [pkg === "components" ? "./dist/index.js" : manifest.main];
  execFileSync(process.execPath, [
    "--input-type=module", "--eval",
    "for (const entry of process.argv.slice(1)) await import(entry)",
    ...entries,
  ], { cwd, stdio: "pipe" });
}, 15000);
