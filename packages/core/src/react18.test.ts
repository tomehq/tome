// @vitest-environment jsdom
import { resolve } from "node:path";
import { build } from "vite";
import { expect, it, vi } from "vitest";

it("renders and hydrates the theme and API styles with React 18", async () => {
  // Resolve both the theme and its components against this package's React 18 pair.
  const theme = resolve(__dirname, "../../theme/src") + "/";
  const result = await build({
    root: resolve(__dirname, ".."),
    configFile: false, logLevel: "silent",
    resolve: {
      dedupe: ["react", "react-dom"],
      alias: { "virtual:tome": theme + "__virtual_stubs", "test-entry": theme + "entry.tsx" },
    },
    oxc: { jsx: { development: false } },
    define: { "process.env.NODE_ENV": '"production"', __TOME_VERSION__: '"test"' },
    plugins: [{
      name: "react-18-test",
      resolveId: id => id.endsWith("/fixture") ? id : null,
      load: id => id.endsWith("/fixture") ? `
        import { createElement, version } from "react";
        import { renderToString } from "react-dom/server";
        import { hydrateRoot } from "react-dom/client";
        import App from "test-entry";
        export { version, renderToString, hydrateRoot };
        export const page = (ref) => createElement("div", { ref }, createElement(App, {
          initialPageId: "api",
          initialPage: {
            isApiReference: true, frontmatter: { title: "API" }, headings: [],
            apiManifest: { title: "API", version: "1", tags: [], servers: [], endpoints: [] }
          }
        }));
      ` : null,
    }],
    build: {
      write: false,
      rolldownOptions: { output: { codeSplitting: false } },
      lib: { entry: "fixture", formats: ["es"], fileName: "fixture" },
    },
  });
  const chunk = (Array.isArray(result) ? result[0] : result).output[0];
  const { page, version, renderToString, hydrateRoot } = await import(
    "data:text/javascript;base64," + Buffer.from(chunk.code).toString("base64")
  );
  expect(version).toMatch(/^18\./);
  const container = document.createElement("div");
  container.innerHTML = renderToString(page());
  const css = Array.from(container.querySelectorAll("style"), tag => tag.textContent).join("");
  expect.soft(css.includes(".tome-api-nav > button")).toBe(true);
  expect.soft(css).not.toMatch(/&(?:gt|quot|#x27);/);
  const article = container.querySelector(".tome-grain");
  const onRecoverableError = vi.fn();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const mounted = vi.fn();
  const root = hydrateRoot(container, page(mounted), { onRecoverableError });
  try {
    await vi.waitFor(() => expect(mounted).toHaveBeenCalled());
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.querySelector(".tome-grain")).toBe(article);
  } finally {
    root.unmount();
    vi.unstubAllGlobals();
  }
}, 30000);
