import { mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { Plugin } from "vite";

async function removeInterruptedBuilds(root: string) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const match = /^\.tome-ssr-(\d+)-[a-zA-Z0-9]{6}$/.exec(entry.name);
    if (!match || !entry.isDirectory()) continue;
    try {
      process.kill(Number(match[1]), 0);
      continue;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") continue;
    }
    await rm(join(root, entry.name), { recursive: true, force: true });
  }
}

export type Render = (id: string) => Promise<string>;

// Keep the parent environment available to Vite. Even packages loaded directly
// by Node in the renderer see only the production flag.
function workerRenderer(worker: Worker): Render {
  let stopped: Error | undefined;
  let rejectPage: ((error: Error) => void) | undefined;
  function stop(error: Error) {
    stopped = error;
    rejectPage?.(error);
  }
  worker.on("error", stop);
  worker.on("exit", code => stop(new Error(`Page renderer exited with code ${code}`)));

  // emitPages renders one page at a time.
  return id => new Promise<string>((resolve, reject) => {
    if (stopped) return reject(stopped);
    rejectPage = reject;
    worker.once("message", ({ html, error }) => {
      rejectPage = undefined;
      if (error !== undefined) reject(new Error(error));
      else resolve(html);
    });
    worker.postMessage(id);
  });
}

// Build once with the same virtual modules and MDX transforms as the client.
// Load pages separately so a failed import affects only the pages that use it.
export async function withRenderer<T>(
  root: string, plugins: Plugin[], base: string, version: string,
  emit: (render: Render) => Promise<T>,
) {
  const { build } = await import("vite");
  await removeInterruptedBuilds(root);
  const outDir = await mkdtemp(join(root, `.tome-ssr-${process.pid}-`));
  let worker: Worker | undefined;
  try {
    let render: Render;
    try {
      await build({
        root, base, configFile: false, publicDir: false, logLevel: "silent",
        oxc: { jsx: { development: false } },
        define: {
          __TOME_VERSION__: JSON.stringify(version),
          "process.env.NODE_ENV": '"production"',
          "process.env": "{}",
          "globalThis.process.env": "{}",
        },
        resolve: { alias: { "~tome": root }, dedupe: ["react", "react-dom"] },
        plugins: [...plugins, {
          name: "tome-renderer",
          async resolveId(id, importer, options) {
            if (id === "virtual:tome/server") return "\0" + id;
            // Project aliases may only exist in the client build. Defer a
            // missing import until Node loads the page that needs it.
            const resolved = await this.resolve(id, importer, { ...options, skipSelf: true });
            return resolved ?? { id, external: true };
          },
          load(id) {
            if (id === "\0virtual:tome/server") return `
              import { createElement } from "react";
              import { renderToString } from "react-dom/server";
              import App, { loadInitialPage } from "@tomehq/theme/entry";
              import { parentPort } from "node:worker_threads";
              parentPort.on("message", async id => {
                try {
                  const page = createElement(App, await loadInitialPage(id));
                  parentPort.postMessage({ html: renderToString(page) });
                } catch (error) {
                  const cause = error?.cause ?? error;
                  parentPort.postMessage({ error: cause?.message ?? String(cause) });
                }
              });
            `;
          },
        }],
        ssr: { noExternal: ["@tomehq/theme", "@tomehq/components"] },
        build: {
          ssr: true, outDir,
          rollupOptions: { input: "virtual:tome/server", output: { entryFileNames: "server.mjs", chunkFileNames: "[hash].mjs" } },
        },
      });
      worker = new Worker(join(outDir, "server.mjs"), {
        env: { NODE_ENV: "production" }, execArgv: [],
      });
      render = workerRenderer(worker);
    } catch (error) {
      // A browser-only import in a shared override affects every route.
      render = async () => { throw error; };
    }
    return await emit(render);
  } finally {
    await worker?.terminate();
    await rm(outDir, { recursive: true, force: true });
  }
}
