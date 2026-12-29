import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { getEditorMarkdown } from "@tomehq/editor";
import EditorPage from "./EditorPage.js";

const original = [
  "---", "title: 'Guide' # keep", "---", "", "Hello world", "",
  "| A | B |", "|------|----|", "| 1 | 2 |", "", "<Callout>Important</Callout>", "",
  "<script>window.hacked=true</script>", "", '```js title="tome.config.js"', "const x = {};", "```", "",
].join("\r\n");

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(status = "draft") {
  const page = { id: "a", path: "pages/a.mdx", status, source: original, revision: 0 };
  const other = { ...page, id: "b", path: "pages/b.md", source: "Second page" };
  const saves: string[] = [];
  const requests: string[] = [];
  const publishes: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    requests.push(init.method + " " + path);
    if (path.endsWith("/comments")) return Response.json([]);
    if (path.endsWith("/pages")) return Response.json({ branch: "main", folders: ["pages"], pages: [page, other] });
    if (path.endsWith("/b")) return Response.json(other);
    if (path.endsWith("/publish")) {
      const body = JSON.parse(String(init.body));
      publishes.push(body);
      return Response.json(body.pull ? { pullRequest: "https://example.org/pull/1" } : { revision: 2 });
    }
    if (init.method === "PUT") {
      saves.push(JSON.parse(String(init.body)).source);
      return Response.json({ revision: saves.length });
    }
    if (path.endsWith("/versions")) return Response.json([{ id: "v", created_at: "Yesterday" }]);
    if (path.endsWith("/versions/v")) return Response.json({ source: original });
    if (path.endsWith("/a")) return Response.json(page);
    throw new Error("Unexpected request " + path);
  });
  const user = { id: "u", email: "owner@example.test", name: null, avatarUrl: null, plan: "cloud", createdAt: "" };
  render(<EditorPage slug="demo" token="test" user={user} />);
  await screen.findByText("Hello world", { selector: ".tiptap > p" });
  type Editor = NonNullable<Parameters<typeof getEditorMarkdown>[0]>;
  const { editor } = document.querySelector(".tiptap") as HTMLElement & { editor: Editor };
  async function type(text: string) {
    await act(async () => {
      const end = editor.state.doc.firstChild!.nodeSize - 1;
      editor.view.dispatch(editor.state.tr.insertText(text, 1, end));
    });
  }
  return { saves, type, requests, publishes, editor };
}

it("keeps the body selection when Shift+Tab passes through the page title", async () => {
  await open();
  const surface = document.querySelector<HTMLElement>(".ProseMirror")!;
  const text = surface.querySelector("p")!.firstChild!;
  const panel = document.querySelector("dialog")!;
  panel.showModal = () => { panel.open = true; };
  await act(async () => {
    surface.focus();
    window.getSelection()!.setBaseAndExtent(text, 6, text, 11);
  });
  fireEvent.keyDown(surface, { key: "Tab", shiftKey: true });
  const title = screen.getByLabelText<HTMLInputElement>("Page title");
  await act(async () => {
    title.focus();
    title.select();
  });
  fireEvent.keyDown(title, { key: "Tab", shiftKey: true });
  fireEvent.click(screen.getByRole("button", { name: "Comment" }));
  expect(panel.querySelector("blockquote")).toHaveTextContent("world");
});

it("saves a visual edit exactly and restores a snapshot with its original bytes", async () => {
  const { saves, type } = await open();
  expect(document.querySelector(".tiptap table")).toBeInTheDocument();
  expect(document.querySelector(".tiptap script")).toBeNull();
  expect(screen.getByText("<script>window.hacked=true</script>")).toBeVisible();
  await type("Hello reader");
  fireEvent.click(screen.getByText("History"));
  fireEvent.click(await screen.findByText("Yesterday UTC"));
  expect(saves).toEqual([original.replace("world", "reader")]);
  fireEvent.click(await screen.findByText("Restore as draft"));
  fireEvent.click(screen.getByText("Save now"));
  await screen.findByText("Saved");
  expect(saves[1]).toBe(original);
});

it("keeps unsafe edits on screen and stops autosave and switching modes until fixed", async () => {
  const { saves, type } = await open();
  vi.useFakeTimers();
  await type("Hello reader");
  await type("Hello {reader}");
  expect(screen.getByRole("alert")).toHaveTextContent("can’t be saved");
  expect(screen.getByText("Source")).toBeDisabled();
  await act(() => vi.advanceTimersByTimeAsync(2500));
  expect(saves).toEqual([]);
  expect(screen.getByText("Hello {reader}")).toBeVisible();
  await type("Hello reader");
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(saves).toEqual([original.replace("world", "reader")]);
});

const latest = original.replace("world", "world!");

it("saves edits made while viewing a snapshot before restoring it", async () => {
  const { saves, type } = await open();
  fireEvent.click(screen.getByText("History"));
  fireEvent.click(await screen.findByText("Yesterday UTC"));
  const restore = await screen.findByText("Restore as draft");
  await type("Hello world!");
  await act(async () => { fireEvent.click(restore); });
  fireEvent.click(screen.getByText("Save now"));
  await screen.findByText("Saved");
  expect(saves).toEqual([latest, original]);
});

it("marks edits immediately, converts once after a pause and saves after two seconds", async () => {
  const { saves, type, editor } = await open();
  const serialize = vi.spyOn(editor.storage.markdown.serializer, "serialize");
  vi.useFakeTimers();
  await type("Hello");
  await type("Hello world!");
  expect(screen.getByText("Unsaved changes")).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(399));
  expect(serialize).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(serialize).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(1599));
  expect(saves).toEqual([]);
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(saves).toEqual([latest]);
  expect(serialize).toHaveBeenCalledTimes(1);
});

it.each(["Save now", "pages/b.md", "Publish", "Open pull request", "History"])(
  "saves the last keystroke before %s", async action => {
    const { saves, type, requests, publishes } = await open("published");
    await type("Hello world!");
    expect(screen.getByText("Unsaved changes")).toBeVisible();
    await act(async () => { fireEvent.click(screen.getByText(action)); });
    expect(requests[2]).toBe("GET /api/editor/pages/a/comments");
    expect(requests[3]).toBe("PUT /api/editor/pages/a");
    expect(saves).toEqual([latest]);
    if (action === "pages/b.md") expect(await screen.findByText("Second page")).toBeVisible();
    if (action === "History") expect(await screen.findByText("Yesterday UTC")).toBeVisible();
    if (action === "Publish" || action === "Open pull request") {
      expect(publishes).toEqual([{ revision: 1, pull: action !== "Publish" }]);
      fireEvent.click(screen.getByText("Source"));
      expect(screen.getByLabelText("Page source")).toHaveValue(latest.replace(/\r\n/g, "\n"));
    }
  },
);

it("joins pending body edits with new metadata before switching mode", async () => {
  const { type, saves } = await open();
  await type("Hello world!");
  fireEvent.change(screen.getByLabelText("Page title"), { target: { value: "New" } });
  fireEvent.click(screen.getByText("Source"));
  const changed = latest.replace("'Guide'", '"New"');
  expect(screen.getByLabelText("Page source")).toHaveValue(changed.replace(/\r\n/g, "\n"));
  fireEvent.click(screen.getByText("Save now"));
  await screen.findByText("Saved");
  expect(saves).toEqual([changed]);
});

it("downloads the newest bytes even without an API save", async () => {
  const { type, saves } = await open();
  const create = vi.fn((_blob: Blob) => "blob:test");
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = create;
    static revokeObjectURL = vi.fn();
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.useFakeTimers();
  await type("Hello world!");
  fireEvent.click(screen.getByText("Download"));
  vi.useRealTimers();
  const reader = new FileReader();
  const content = new Promise(resolve => { reader.onload = () => resolve(reader.result); });
  reader.readAsText(create.mock.calls[0][0]);
  expect(await content).toBe(latest);
  expect(saves).toEqual([]);
});

it.each(["Back", "popstate", "beforeunload"])("flushes the newest text on %s", async action => {
  const { type, saves } = await open();
  const assign = vi.fn();
  vi.stubGlobal("location", { assign, href: "https://example.org/project" });
  await type("Hello world!");
  await act(async () => {
    if (action === "Back") fireEvent.click(screen.getByText("‹ Back to demo"));
    else {
      const event = new Event(action, { cancelable: true });
      window.dispatchEvent(event);
      if (action === "beforeunload") expect(event.defaultPrevented).toBe(true);
    }
  });
  expect(saves).toEqual([latest]);
  if (action !== "beforeunload") expect(assign).toHaveBeenCalledOnce();
});

it.each(["Source", "Download", "Save now", "History", "Publish", "Open pull request", "pages/b.md", "‹ Back to demo", "beforeunload", "popstate"])(
  "blocks %s when the pending edit cannot be saved", async action => {
    const { saves, type, requests } = await open();
    // A leading space changes the Markdown round trip, detected on flush.
    await type(" Hello world");
    expect(screen.getByText("Save now")).toBeVisible();
    await act(async () => {
      if (action === "beforeunload" || action === "popstate") {
        const event = new Event(action, { cancelable: true });
        window.dispatchEvent(event);
        if (action === "beforeunload") expect(event.defaultPrevented).toBe(true);
      } else fireEvent.click(screen.getByText(action));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("can’t be saved");
    expect(screen.getByText("Source")).toBeDisabled();
    expect(document.querySelector(".tiptap > p")?.textContent).toBe(" Hello world");
    expect(requests).toEqual(["GET /api/editor/pages", "GET /api/editor/pages/a", "GET /api/editor/pages/a/comments"]);
    expect(saves).toEqual([]);
  },
);
