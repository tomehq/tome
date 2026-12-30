import React from "react";
import { EndpointCard } from "@tomehq/components";
import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("virtual:tome/config", () => ({
  default: { name: "Docs", theme: { mode: "light" } },
}));
vi.mock("virtual:tome/routes", () => ({
  routes: [{ id: "index", urlPath: "/", isMdx: true, frontmatter: { title: "Home" } }],
  navigation: [], versions: null, i18n: null,
}));
vi.mock("virtual:tome/page-loader", () => ({
  default: async () => ({
    default: Page,
    meta: { frontmatter: { title: "Home" }, headings: [] },
  }),
}));

const initialize = vi.fn();
const draw = vi.fn(async (id: string, source: string) => ({ svg: `<svg id="${id}"><title>${source}</title></svg>` }));
const loadMermaid = vi.fn(() => ({ default: { initialize, render: draw } }));
vi.mock("https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs", () => loadMermaid());
vi.mock("https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.mjs", () => ({
  default: {
    render(source: string, el: HTMLElement, options: { displayMode: boolean }) {
      el.textContent = options.displayMode ? source : "inline";
    },
  },
}));

afterEach(() => {
  document.getElementById("tome-katex-css")?.remove();
  draw.mockClear();
});

type Components = Record<string, React.ElementType>;
function Page({ components }: { components: Components }) {
  const { pre: Pre, Tabs, Tab, div: Div = "div" } = components;
  return <>
    <Pre><code>example</code></Pre>
    <Tabs items={["First", "Later"]}>
      <Tab>Start</Tab>
      <Tab>
        <Div className="tome-mermaid" data-mermaid={btoa("graph TD; A-->B")} />
        <Div className="tome-math tome-math-block" data-math={btoa("x^2")} />
      </Tab>
    </Tabs>
  </>;
}

async function openPage() {
  const { default: App, loadInitialPage } = await import("./entry.js");
  const result = render(<App {...await loadInitialPage("index")} />);
  await screen.findByText("Start");
  return result.container;
}

it("adds only one copy button when both the MDX pre and page effects run", async () => {
  const container = await openPage();
  expect(container.querySelectorAll(".tome-content pre .tome-copy-btn")).toHaveLength(1);
});

it("leaves copying a supplied API example to the endpoint card", async () => {
  const card = render(<div className="tome-content">
    <EndpointCard defaultExpanded endpoint={{
      method: "get", path: "/pets", tags: [], parameters: [], responses: [], deprecated: false,
      codeSamples: [{ language: "ts", label: "SDK", code: "sdk.listPets()" }],
    }} />
  </div>);
  await openPage();
  expect(card.getByText("Copy SDK")).toBeTruthy();
  expect(card.container.querySelector(".tome-copy-btn")).toBeNull();
});

it("draws diagrams and math when their tab mounts and remounts", async () => {
  const container = await openPage();
  expect(draw).not.toHaveBeenCalled();
  expect(document.getElementById("tome-katex-css")).toBeNull();
  for (let visit = 0; visit < 2; visit++) {
    fireEvent.click(screen.getByText("Later"));
    await waitFor(() => {
      expect(container.querySelector(".tome-mermaid svg")).toBeTruthy();
      expect(container.querySelector(".tome-math")?.textContent).toBe("x^2");
    });
    expect(document.getElementById("tome-katex-css")).toBeTruthy();
    fireEvent.click(screen.getByText("First"));
  }
  expect(loadMermaid).toHaveBeenCalledTimes(1);
  expect(draw).toHaveBeenCalledTimes(2);
});

it("redraws for the active theme and shows the original source on failure", async () => {
  const container = await openPage();
  fireEvent.click(screen.getByText("Later"));
  await waitFor(() => expect(container.querySelector(".tome-mermaid svg")).toBeTruthy());
  expect(initialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: "default" }));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  draw.mockRejectedValueOnce(new Error("Invalid diagram"));
  document.documentElement.classList.add("dark");
  try {
    await screen.findByText("graph TD; A-->B");
    expect(initialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: "dark" }));
  } finally {
    warn.mockRestore();
    document.documentElement.classList.remove("dark");
  }
});
