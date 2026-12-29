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
  vi.unstubAllGlobals();
});

async function open() {
  const page = { id: "a", path: "pages/a.mdx", status: "draft", source: original, revision: 0 };
  const saves: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/pages")) return Response.json({ branch: "main", folders: ["pages"], pages: [page] });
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
  return { saves, type };
}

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
