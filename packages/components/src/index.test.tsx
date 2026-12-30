import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Callout, CodeGroup, Tabs, Tab, Card, CardGroup, Steps, Step, Accordion, PackageManager, TypeTable, FileTree, LinkCard, CardGrid } from "./index.js";

// ── Callout ───────────────────────────────────────────────

describe("Callout", () => {
  it("shows danger for older Docusaurus imports", () => {
    render(<Callout type="error">Do not proceed</Callout>);
    expect(screen.getByText("DANGER")).toBeInTheDocument();
  });

  it("renders children", () => {
    render(<Callout>Some info text</Callout>);
    expect(screen.getByText("Some info text")).toBeInTheDocument();
  });

  it("renders optional title", () => {
    render(<Callout title="Heads up">Content</Callout>);
    expect(screen.getByText("Heads up")).toBeInTheDocument();
  });

  it("does not render title element when title is omitted", () => {
    const { container } = render(<Callout>Content</Callout>);
    // No title div should exist
    expect(container.querySelector("[style*='fontWeight: 600']")).toBeNull();
  });

  it("renders all type variants without throwing", () => {
    const types = ["info", "warning", "tip", "danger"] as const;
    for (const type of types) {
      const { unmount } = render(<Callout type={type}>Text</Callout>);
      unmount();
    }
  });

  it("defaults to info type when type is omitted", () => {
    const { container } = render(<Callout>Text</Callout>);
    const el = container.firstElementChild as HTMLElement;
    expect(el.style.borderLeft).toBe("3px solid var(--tome-blue, #1d4ed8)");
  });
});

// ── Tabs ──────────────────────────────────────────────────

describe("Tabs", () => {
  function renderTabs() {
    return render(
      <Tabs items={["First", "Second", "Third"]}>
        <div>Content A</div>
        <div>Content B</div>
        <div>Content C</div>
      </Tabs>
    );
  }

  it("shows the content of a single Tab", () => {
    render(<Tabs items={["npm"]}><Tab>npm install</Tab></Tabs>);
    expect(screen.getByText("npm install")).toBeVisible();
  });

  it("ignores whitespace between Tab elements when matching labels to panels", () => {
    render(
      <Tabs items={["npm", "yarn"]}>
        <Tab>npm install</Tab>{" \n "}
        <Tab>yarn add</Tab>
      </Tabs>
    );
    expect(screen.getByText("npm install")).toBeVisible();
    expect(screen.queryByText("yarn add")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "yarn" }));
    expect(screen.getByText("yarn add")).toBeVisible();
    expect(screen.queryByText("npm install")).not.toBeInTheDocument();
  });

  it("moves focus, selection and the visible panel together with wrapping arrows", () => {
    renderTabs();
    const tabs = screen.getAllByRole("tab");
    fireEvent.keyDown(tabs[0], { key: "ArrowLeft" });
    const last = tabs.at(-1)!;
    expect(last).toHaveFocus();
    expect(last).toHaveAttribute("aria-selected", "true");
    expect(tabs[0]).toHaveAttribute("tabindex", "-1");
    const panel = screen.getByRole("tabpanel");
    expect(last).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toHaveAttribute("aria-labelledby", last.id);
    fireEvent.keyDown(last, { key: "ArrowRight" });
    expect(tabs[0]).toHaveFocus();
    // Alt+ArrowLeft is Back in many browsers.
    expect(fireEvent.keyDown(tabs[0], { key: "ArrowLeft", altKey: true })).toBe(true);
    expect(tabs[0]).toHaveFocus();
  });

  it("renders all tab labels", () => {
    renderTabs();
    expect(screen.getByText("First")).toBeInTheDocument();
    expect(screen.getByText("Second")).toBeInTheDocument();
    expect(screen.getByText("Third")).toBeInTheDocument();
  });

  it("shows first tab content by default", () => {
    renderTabs();
    expect(screen.getByText("Content A")).toBeInTheDocument();
  });

  it("switches content on tab click", () => {
    renderTabs();
    fireEvent.click(screen.getByText("Second"));
    expect(screen.getByText("Content B")).toBeInTheDocument();
  });

  it("shows correct content after switching multiple times", () => {
    renderTabs();
    fireEvent.click(screen.getByText("Third"));
    expect(screen.getByText("Content C")).toBeInTheDocument();
    fireEvent.click(screen.getByText("First"));
    expect(screen.getByText("Content A")).toBeInTheDocument();
  });
});

describe("component customization", () => {
  it("spreads attributes and merges styles on each root", () => {
    const attrs = { id: "example", className: "custom", style: { marginBottom: 37 }, "aria-label": "demo", "data-key": "key" };
    for (const element of [
      <Callout {...attrs}>Note</Callout>,
      <Tabs {...attrs} items={["One"]}>Panel</Tabs>,
      <CodeGroup {...attrs}><pre>code</pre></CodeGroup>,
      <Card {...attrs} title="Plain" />,
      <Card {...attrs} title="Linked" href="/guide" />,
      <CardGroup {...attrs}>Cards</CardGroup>,
      <CardGrid {...attrs}>Grid</CardGrid>,
      <LinkCard {...attrs} title="Link" href="/docs" />,
      <Steps {...attrs}>Steps</Steps>,
      <Step {...attrs}>Step</Step>,
      <Accordion {...attrs} title="Details">Panel</Accordion>,
      <PackageManager {...attrs} command="install" />,
      <TypeTable {...attrs} name="Props" fields={[]} />,
      <FileTree {...attrs}>Files</FileTree>,
    ]) {
      const { container, unmount } = render(element);
      const root = container.firstElementChild!;
      expect(root).toHaveAttribute("id", "example");
      expect(root).toHaveAttribute("aria-label", "demo");
      expect(root).toHaveAttribute("data-key", "key");
      expect(root).toHaveClass("custom");
      expect(root).toHaveStyle({ marginBottom: "37px" });
      if (root.tagName === "A") {
        expect(root).toHaveClass(root.textContent === "Linked" ? "tome-card" : "tome-link-card");
        expect(root).toHaveStyle({ textDecoration: "none" });
      }
      unmount();
    }
  });

  it("keeps short text, emoji, known icons and nodes but hides unknown icon names", () => {
    const { container } = render(<>
      {["rocket", "new-icon42", "constructor", "API", "🚀", "book", <b>custom</b>].map((icon, i) =>
        <Card key={i} title="Example" icon={icon} />)}
    </>);
    expect(container.querySelectorAll("span")).toHaveLength(4);
    expect(container.querySelector("svg")).toBeTruthy();
    expect(container).toHaveTextContent("API");
    expect(container).toHaveTextContent("🚀");
    expect(container.querySelector("b")).toHaveTextContent("custom");
  });
});

it.each([
  ["add foo", "npm add foo", "pnpm add foo"],
  ["install foo && cd site", "npm install foo && cd site", "pnpm add foo && cd site"],
  ["install -E react", "npm install -E react", "pnpm add -E react"],
  ["install --prod", "npm install --prod", "pnpm install --prod"],
  ["install --save-dev eslint \\\n  @eslint/js", "npm install --save-dev eslint \\\n  @eslint/js", "pnpm add -D eslint \\\n  @eslint/js"],
  ["ci --omit=dev", "npm ci --omit=dev", "pnpm ci --omit=dev"],
  ['run say "two  spaces"', 'npm run say "two  spaces"', 'pnpm run say "two  spaces"'],
])("puts the package manager in front of %s", (command, npm, pnpm) => {
  const { container } = render(<PackageManager command={command} />);
  expect(container.querySelector("code")?.textContent).toBe(npm);
  fireEvent.click(screen.getByRole("tab", { name: "pnpm" }));
  expect(container.querySelector("code")?.textContent).toBe(pnpm);
});

it.each([
  ["install", "npm install", "yarn install", "pnpm install", "bun install"],
  ["i", "npm i", "yarn install", "pnpm install", "bun install"],
  ["install foo", "npm install foo", "yarn add foo", "pnpm add foo", "bun add foo"],
  ["install constructor", "npm install constructor", "yarn add constructor", "pnpm add constructor", "bun add constructor"],
  ["install -D foo", "npm install -D foo", "yarn add -D foo", "pnpm add -D foo", "bun add -D foo"],
  ["install --save-dev foo", "npm install --save-dev foo", "yarn add -D foo", "pnpm add -D foo", "bun add -D foo"],
  ["install -g foo", "npm install -g foo", "npm install -g foo", "pnpm add -g foo", "bun add -g foo"],
  ["install foo --save-dev", "npm install foo --save-dev", "yarn add foo -D", "pnpm add foo -D", "bun add foo -D"],
  ["install foo --global", "npm install foo --global", "npm install foo --global", "pnpm add foo -g", "bun add foo -g"],
  ["run dev", "npm run dev", "yarn run dev", "pnpm run dev", "bun run dev"],
  ["run publish", "npm run publish", "yarn run publish", "pnpm run publish", "bun run publish"],
  ["run dev -- --port 3000", "npm run dev -- --port 3000", "yarn run dev --port 3000", "pnpm run dev --port 3000", "bun run dev --port 3000"],
  ["exec foo", "npx foo", "yarn dlx foo", "pnpm dlx foo", "bunx foo"],
  ["npx foo", "npx foo", "yarn dlx foo", "pnpm dlx foo", "bunx foo"],
  ["create x@latest my-app", "npm create x@latest my-app", "yarn create x@latest my-app", "pnpm create x@latest my-app", "bun create x@latest my-app"],
  ['run say "a -- b"', 'npm run say "a -- b"', 'yarn run say "a -- b"', 'pnpm run say "a -- b"', 'bun run say "a -- b"'],
  ["create x app -- --template y", "npm create x app -- --template y", "yarn create x app --template y", "pnpm create x app --template y", "bun create x app --template y"],
  ["init", "npm init", "yarn init", "pnpm init", "bun init"],
  ["init -y", "npm init -y", "yarn init -y", "pnpm init -y", "bun init -y"],
  ["init x app", "npm init x app", "yarn create x app", "pnpm create x app", "bun create x app"],
  ["uninstall foo", "npm uninstall foo", "yarn remove foo", "pnpm remove foo", "bun remove foo"],
  ["ci", "npm ci", "yarn install --frozen-lockfile", "pnpm install --frozen-lockfile", "bun install --frozen-lockfile"],
  ["npm config list", "npm config list", "npm config list", "npm config list", "npm config list"],
  ["npm install foo && npm run dev", ...Array(4).fill("npm install foo && npm run dev")],
  ["yarn add foo", ...Array(4).fill("yarn add foo")],
  ...[
    "npm install --save-exact foo", "npm install foo --legacy-peer-deps", "npm install --legacy-peer-deps",
    "npm uninstall -g foo", "npm run dev --workspace=site", "npm init -w packages/docs", "npx -y foo",
  ].map(command => [command, ...Array(4).fill(command)]),
])("shows working commands for %s", (input, ...expected) => {
  for (const command of /^(npm|npx|yarn) /.test(input) ? [input] : [input, "npm " + input]) {
    const { container, unmount } = render(<PackageManager command={command} />);
    for (const [i, tab] of screen.getAllByRole("tab").entries()) {
      fireEvent.click(tab);
      expect(container.querySelector("code")?.textContent).toBe(expected[i]);
    }
    unmount();
  }
});

// ── Card ──────────────────────────────────────────────────

describe("Card", () => {
  it("renders the title", () => {
    render(<Card title="My Card" />);
    expect(screen.getByText("My Card")).toBeInTheDocument();
  });

  it("renders optional icon", () => {
    render(<Card title="Card" icon="🚀" />);
    expect(screen.getByText("🚀")).toBeInTheDocument();
  });

  it("renders children", () => {
    render(<Card title="Card">Some description</Card>);
    expect(screen.getByText("Some description")).toBeInTheDocument();
  });

  it("wraps in anchor tag when href is provided", () => {
    const { container } = render(<Card title="Card" href="/docs" />);
    const link = container.querySelector("a");
    expect(link).toBeTruthy();
    expect(link?.getAttribute("href")).toBe("/docs");
  });

  it("renders as div (no anchor) when href is omitted", () => {
    const { container } = render(<Card title="Card" />);
    expect(container.querySelector("a")).toBeNull();
  });
});

// ── CardGroup ─────────────────────────────────────────────

describe("CardGroup", () => {
  it("renders children", () => {
    render(
      <CardGroup>
        <Card title="One" />
        <Card title="Two" />
      </CardGroup>
    );
    expect(screen.getByText("One")).toBeInTheDocument();
    expect(screen.getByText("Two")).toBeInTheDocument();
  });

  it("uses default cols=2 in grid", () => {
    const { container } = render(
      <CardGroup>
        <Card title="A" />
      </CardGroup>
    );
    const grid = container.firstElementChild as HTMLElement;
    expect(grid.style.gridTemplateColumns).toContain("2");
  });

  it("accepts custom cols", () => {
    const { container } = render(
      <CardGroup cols={3}>
        <Card title="A" />
      </CardGroup>
    );
    const grid = container.firstElementChild as HTMLElement;
    expect(grid.style.gridTemplateColumns).toContain("3");
  });
});

// ── Steps ─────────────────────────────────────────────────

describe("Steps", () => {
  it("shows the title before the step content without adding a heading", () => {
    render(
      <Steps>
        <Step title="Create project">Run <code>tome init</code>.</Step>
      </Steps>
    );
    expect(screen.getByRole("listitem")).toHaveTextContent(/Create project\s*Run tome init\./);
    expect(screen.getByText("Create project")).toBeVisible();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  it("skips whitespace when numbering steps with or without titles", () => {
    render(
      <Steps>
        <Step title="Install">Run npm install</Step>{" \n "}
        <Step>Start the server</Step>
      </Steps>
    );
    const steps = screen.getAllByRole("listitem");
    expect(steps).toHaveLength(2);
    expect(steps[0]).toHaveTextContent(/^1\s*Install/);
    expect(steps[1]).toHaveTextContent(/^2\s*Start the server/);
  });

  it("renders step numbers starting at 1", () => {
    render(
      <Steps>
        <div>Step A</div>
        <div>Step B</div>
        <div>Step C</div>
      </Steps>
    );
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("renders step content", () => {
    render(
      <Steps>
        <p>Install dependencies</p>
        <p>Run the server</p>
      </Steps>
    );
    expect(screen.getByText("Install dependencies")).toBeInTheDocument();
    expect(screen.getByText("Run the server")).toBeInTheDocument();
  });
});

// ── Accordion ─────────────────────────────────────────────

describe("Accordion", () => {
  it("links both disclosures to a stable panel and reports expansion", () => {
    render(<><Accordion title="Details">Body</Accordion><FileTree.Folder name="Folder">File</FileTree.Folder></>);
    for (const button of screen.getAllByRole("button")) {
      const panel = document.getElementById(button.getAttribute("aria-controls")!);
      expect(panel).toBeEmptyDOMElement();
      expect(button).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(button);
      expect(button).toHaveAttribute("aria-expanded", "true");
      expect(panel).toHaveTextContent(/Body|File/);
    }
  });

  it("renders the title", () => {
    render(<Accordion title="FAQ Item">Answer here</Accordion>);
    expect(screen.getByText("FAQ Item")).toBeInTheDocument();
  });

  it("hides children by default", () => {
    render(<Accordion title="Q">Hidden answer</Accordion>);
    expect(screen.queryByText("Hidden answer")).not.toBeInTheDocument();
  });

  it("shows children after clicking the title button", () => {
    render(<Accordion title="Q">Answer</Accordion>);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByText("Answer")).toBeInTheDocument();
  });

  it("toggles closed again on second click", () => {
    render(<Accordion title="Q">Content</Accordion>);
    const btn = screen.getByRole("button");
    fireEvent.click(btn);
    expect(screen.getByText("Content")).toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.queryByText("Content")).not.toBeInTheDocument();
  });
});

// ── PackageManager ──────────────────────────────────────

describe("PackageManager", () => {
  it("announces a denied copy and clears the message when switching tabs", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("Denied")) } });
    try {
      render(<PackageManager command="npm install foo" />);
      fireEvent.click(screen.getByRole("button", { name: "Copy" }));
      expect(await screen.findByText("Copy failed")).toHaveAttribute("aria-live", "polite");
      fireEvent.keyDown(screen.getByRole("tab", { name: "npm" }), { key: "ArrowRight" });
      expect(screen.getByRole("tabpanel")).toHaveAccessibleName("yarn");
      expect(screen.getByText("Copy")).toBeVisible();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("renders all 4 package manager tabs", () => {
    render(<PackageManager command="install lodash" />);
    expect(screen.getByText("npm")).toBeInTheDocument();
    expect(screen.getByText("yarn")).toBeInTheDocument();
    expect(screen.getByText("pnpm")).toBeInTheDocument();
    expect(screen.getByText("bun")).toBeInTheDocument();
  });

  it("shows npm command by default", () => {
    render(<PackageManager command="install lodash" />);
    expect(screen.getByText("npm install lodash")).toBeInTheDocument();
  });

  it("switches to yarn and shows correct translated command", () => {
    render(<PackageManager command="install lodash" />);
    fireEvent.click(screen.getByText("yarn"));
    expect(screen.getByText("yarn add lodash")).toBeInTheDocument();
  });

  it("switches to pnpm and shows correct translated command", () => {
    render(<PackageManager command="install lodash" />);
    fireEvent.click(screen.getByText("pnpm"));
    expect(screen.getByText("pnpm add lodash")).toBeInTheDocument();
  });

  it("switches to bun and shows correct translated command", () => {
    render(<PackageManager command="install lodash" />);
    fireEvent.click(screen.getByText("bun"));
    expect(screen.getByText("bun add lodash")).toBeInTheDocument();
  });

  it("handles install -D translation correctly", () => {
    render(<PackageManager command="install -D vitest" />);
    expect(screen.getByText("npm install -D vitest")).toBeInTheDocument();
    fireEvent.click(screen.getByText("bun"));
    expect(screen.getByText("bun add -D vitest")).toBeInTheDocument();
  });

  it("renders a copy button", () => {
    render(<PackageManager command="install lodash" />);
    expect(screen.getByText("Copy")).toBeInTheDocument();
  });
});

// ── TypeTable ───────────────────────────────────────────

describe("TypeTable", () => {
  const fields = [
    { name: "title", type: "string", required: true, default: undefined, description: "The page title" },
    { name: "color", type: "string", required: false, default: '"blue"', description: "Primary color" },
    { name: "count", type: "number", required: false },
  ];

  it("renders table with property name and type columns", () => {
    render(<TypeTable name="Config" fields={fields} />);
    expect(screen.getByText("Property")).toBeInTheDocument();
    expect(screen.getByText("Type")).toBeInTheDocument();
    expect(screen.getByText("title")).toBeInTheDocument();
    expect(screen.getByText("color")).toBeInTheDocument();
  });

  it("shows required badge for required fields", () => {
    render(<TypeTable name="Config" fields={fields} />);
    expect(screen.getByText("required")).toBeInTheDocument();
  });

  it("shows default value when provided", () => {
    render(<TypeTable name="Config" fields={fields} />);
    expect(screen.getByText('"blue"')).toBeInTheDocument();
  });

  it("shows description when provided", () => {
    render(<TypeTable name="Config" fields={fields} />);
    expect(screen.getByText("The page title")).toBeInTheDocument();
    expect(screen.getByText("Primary color")).toBeInTheDocument();
  });

  it('shows "—" for missing default value', () => {
    render(<TypeTable name="Config" fields={fields} />);
    const dashes = screen.getAllByText("—");
    expect(dashes.length).toBeGreaterThanOrEqual(1);
  });

  it("renders the type name heading", () => {
    render(<TypeTable name="Config" fields={fields} />);
    expect(screen.getByText("Config")).toBeInTheDocument();
  });
});

// ── FileTree ────────────────────────────────────────────

describe("FileTree", () => {
  it("renders the container", () => {
    const { container } = render(
      <FileTree>
        <FileTree.File name="index.ts" />
      </FileTree>
    );
    expect(container.firstElementChild).toBeTruthy();
  });

  it("FileTree.File renders file name with icon", () => {
    render(
      <FileTree>
        <FileTree.File name="README.md" />
      </FileTree>
    );
    expect(screen.getByText("README.md")).toBeInTheDocument();
    expect(screen.getByText("README.md").querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("FileTree.Folder renders folder name and is collapsed by default", () => {
    render(
      <FileTree>
        <FileTree.Folder name="src">
          <FileTree.File name="app.ts" />
        </FileTree.Folder>
      </FileTree>
    );
    expect(screen.getByText("src")).toBeInTheDocument();
    expect(screen.queryByText("app.ts")).not.toBeInTheDocument();
  });

  it("FileTree.Folder expands when clicked", () => {
    render(
      <FileTree>
        <FileTree.Folder name="src">
          <FileTree.File name="app.ts" />
        </FileTree.Folder>
      </FileTree>
    );
    const folder = screen.getByRole("button", { name: "src", expanded: false });
    expect(folder.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    fireEvent.click(folder);
    expect(screen.getByRole("button", { name: "src", expanded: true })).toBe(folder);
    expect(screen.getByText("app.ts")).toBeInTheDocument();
  });

  it("FileTree.Folder with defaultOpen renders expanded initially", () => {
    render(
      <FileTree>
        <FileTree.Folder name="lib" defaultOpen>
          <FileTree.File name="utils.ts" />
        </FileTree.Folder>
      </FileTree>
    );
    expect(screen.getByText("utils.ts")).toBeInTheDocument();
  });
});

// ── LinkCard ─────────────────────────────────────────────

describe("LinkCard", () => {
  it("renders title and href", () => {
    const { container } = render(<LinkCard href="/docs/config" title="Configuration" />);
    const link = container.querySelector("a");
    expect(link).toBeTruthy();
    expect(link?.getAttribute("href")).toBe("/docs/config");
    expect(screen.getByText("Configuration")).toBeInTheDocument();
  });

  it("renders description when provided", () => {
    render(<LinkCard href="/docs" title="Guide" description="Learn the basics" />);
    expect(screen.getByText("Learn the basics")).toBeInTheDocument();
  });

  it("does not render description when omitted", () => {
    const { container } = render(<LinkCard href="/docs" title="Guide" />);
    expect(container.querySelectorAll("p").length).toBe(0);
  });

  it("renders icon when provided", () => {
    render(<LinkCard href="/docs" title="Guide" icon="📖" />);
    expect(screen.getByText("📖")).toBeInTheDocument();
  });

  it("adds target=_blank for external links", () => {
    const { container } = render(<LinkCard href="https://example.com" title="External" />);
    const link = container.querySelector("a");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("does not add target=_blank for internal links", () => {
    const { container } = render(<LinkCard href="/docs/intro" title="Internal" />);
    const link = container.querySelector("a");
    expect(link?.getAttribute("target")).toBeNull();
    expect(link?.getAttribute("rel")).toBeNull();
  });

  it("respects explicit external prop", () => {
    const { container } = render(<LinkCard href="/api" title="API" external />);
    const link = container.querySelector("a");
    expect(link?.getAttribute("target")).toBe("_blank");
  });

  it("shows → for internal links", () => {
    render(<LinkCard href="/docs" title="Next" />);
    expect(screen.getByText("→")).toBeInTheDocument();
  });

  it("shows ↗ for external links", () => {
    render(<LinkCard href="https://example.com" title="Visit" />);
    expect(screen.getByText("↗")).toBeInTheDocument();
  });
});

// ── CardGrid ─────────────────────────────────────────────

describe("CardGrid", () => {
  it("renders children in grid layout", () => {
    const { container } = render(
      <CardGrid>
        <div>Child A</div>
        <div>Child B</div>
      </CardGrid>
    );
    expect(screen.getByText("Child A")).toBeInTheDocument();
    expect(screen.getByText("Child B")).toBeInTheDocument();
    const grid = container.firstElementChild as HTMLElement;
    expect(grid.style.display).toBe("grid");
  });

  it("defaults to 2 columns", () => {
    const { container } = render(
      <CardGrid>
        <div>A</div>
      </CardGrid>
    );
    const grid = container.firstElementChild as HTMLElement;
    expect(grid.style.gridTemplateColumns).toContain("2");
  });

  it("accepts custom columns", () => {
    const { container } = render(
      <CardGrid columns={3}>
        <div>A</div>
      </CardGrid>
    );
    const grid = container.firstElementChild as HTMLElement;
    expect(grid.style.gridTemplateColumns).toContain("3");
  });
});
