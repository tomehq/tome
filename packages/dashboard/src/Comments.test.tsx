import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import EditorPage from "./EditorPage";
import { Comments } from "./Comments";
import { locate } from "./quote";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("posts, retries, replies and resolves without editing or saving the source", async () => {
  const page = { id: "a", path: "pages/a.md", source: "{expression}", status: "draft", revision: 3 };
  const notes: Record<string, unknown>[] = [];
  const saves = vi.fn();
  const ids: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const body = init.body && JSON.parse(String(init.body));
    if (path.endsWith("/pages")) return Response.json({ pages: [page], folders: ["pages"], branch: null });
    if (path.endsWith("/a")) {
      if (init.method !== "GET") saves();
      return Response.json(page);
    }
    if (path.endsWith("/comments")) {
      if (init.method === "GET") return Response.json(notes);
      ids.push(body.id);
      if (ids.length === 1) return Response.json({ error: "Try again" }, { status: 503 });
      notes.push({ ...body, author: "Robin", mine: true, canDelete: true });
    } else if (init.method === "PATCH") {
      Object.assign(notes[0], body, { resolver: "Robin", resolved: "today" });
    } else throw new Error("Unexpected request " + path);
    return Response.json({ ok: true });
  });
  const user = { id: "u", email: "robin@example.test", name: null, avatarUrl: null, plan: "team", createdAt: "" };
  render(<EditorPage slug="docs" token="test" user={user} />);
  const field = await screen.findByLabelText<HTMLTextAreaElement>("Page source");
  const panel = document.querySelector("dialog")!;
  panel.showModal = () => { panel.open = true; };
  panel.close = () => { panel.open = false; };
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  field.focus();
  field.setSelectionRange(1, 11);
  fireEvent.blur(field);
  click("Comment");
  expect(panel.querySelector("blockquote")).toHaveTextContent("expression");
  const input = screen.getByLabelText("Comment on selection");
  const text = "<img src=x>\nhello";
  fireEvent.change(input, { target: { value: text } });
  click("Post comment");
  expect(await screen.findByText("Try again")).toBeVisible();
  expect(input).toHaveValue(text);
  expect(input).toHaveAccessibleDescription("Try again");
  click("Post comment");
  await screen.findByText("1 open comment");
  expect(ids[0]).toBe(ids[1]);
  expect(panel.querySelector("article p")?.textContent).toBe(text);
  expect(panel.querySelector("img")).toBeNull();
  click("Close");
  click("Comment");
  expect(panel.querySelector("blockquote")).toBeNull();
  click("Reply");
  fireEvent.change(screen.getByLabelText("Reply to Robin"), { target: { value: "Checking" } });
  click("Post reply");
  await screen.findByText("Checking");
  expect(notes[1].parent).toBe(ids[0]);
  click("Resolve");
  await screen.findByText("No open comments. Select text in the editor or comment on the whole page.");
  expect(await screen.findByText("Comment resolved.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  click("Resolved");
  expect(screen.getByText(/Resolved by Robin/)).toBeVisible();
  expect(screen.queryByText("1 open comment")).toBeNull();
  notes[1].text = "Checked";
  fireEvent.focus(window);
  await waitFor(() => expect(screen.getByText("Checked")).toBeVisible());
  click("Close");
  expect(field).toHaveValue(page.source);
  expect(screen.queryByText("Unsaved changes")).toBeNull();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 2100)); });
  expect(saves).not.toHaveBeenCalled();
});

it("refreshes after a lost post and gives an edited retry a new ID", async () => {
  const page = { id: "a", path: "pages/a.md", source: "{expression}", status: "draft", revision: 0 };
  const notes: { id: string; text: string }[] = [];
  const ids: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/pages")) return Response.json({
      pages: [page, { ...page, id: "b", path: "pages/b.md" }], folders: ["pages"], branch: null,
    });
    if (path.endsWith("/a")) return Response.json(page);
    if (init.method === "GET") return Response.json(notes);
    const note = JSON.parse(String(init.body));
    ids.push(note.id);
    if (notes.some(row => row.id === note.id)) return Response.json({ duplicate: true }, { status: 409 });
    notes.push(note);
    if (notes.length === 1) throw new Error("Connection lost");
    return Response.json({});
  });
  const user = { id: "u", email: "robin@example.test", name: null, avatarUrl: null, plan: "team", createdAt: "" };
  render(<EditorPage slug="docs" token="test" user={user} />);
  const trigger = await screen.findByRole("button", { name: "Comment" });
  const panel = document.querySelector("dialog")!;
  panel.showModal = () => { panel.open = true; };
  fireEvent.click(trigger);
  const field = screen.getByLabelText("Comment on page");
  const post = screen.getByRole("button", { name: "Post comment" });
  fireEvent.change(field, { target: { value: "First" } });
  panel.close = () => { panel.open = false; };
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  fireEvent.click(screen.getByRole("button", { name: /pages\/b.md/ }));
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("unposted comment"));
  fireEvent.click(trigger);
  expect(field).toHaveValue("First");
  fireEvent.click(post);
  await screen.findByText("Connection lost");
  fireEvent.change(field, { target: { value: "Changed" } });
  fireEvent.click(post);
  await screen.findByText(/earlier comment was posted/);
  expect(panel.querySelector("article p")).toHaveTextContent("First");
  expect(field).toHaveValue("Changed");
  fireEvent.click(post);
  await screen.findByText("2 open comments");
  expect(ids[2]).not.toBe(ids[0]);
});

it("uses context to distinguish repeated text and never jumps to an ambiguous quote", () => {
  const quote = { mode: "source" as const, text: "here", before: "go ", after: "!" };
  expect(locate("here or go here!", quote)).toBe(11);
  expect(locate("go here! go here!", quote)).toBe(-1);
  expect(locate("wrong here", quote)).toBe(-1);
  const passage = { ...quote, before: "This belongs ", after: " in the first sentence." };
  expect(locate("Unrelated here in another sentence.", passage)).toBe(-1);
  expect(locate("This belongs here now. Also here.", passage)).toBe(13);
  expect(locate("here or here in the first sentence.", passage)).toBe(8);
  expect(locate("This belongs here or here in the first sentence.", passage)).toBe(-1);
  expect(locate("gone", quote)).toBe(-1);
});

it.each(["Reply", "Edit"])("asks before %s discards a changed draft", async action => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  vi.stubGlobal("fetch", async () => Response.json([{ id: "n", author: "Robin", mine: true, text: "Original" }]));
  render(<Comments endpoint="/comments" token="test" unposted={{ current: false }}
    selected={{ current: undefined }} jump={vi.fn()} onCount={vi.fn()} />);
  const dialog = document.querySelector("dialog")!;
  dialog.showModal = () => { dialog.open = true; };
  fireEvent.click(screen.getByText("Comment"));
  fireEvent.click(await screen.findByText("Edit"));
  expect(confirm).not.toHaveBeenCalled();
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: "Keep me" } });
  fireEvent.click(screen.getByText(action));
  expect(confirm).toHaveBeenCalledOnce();
  expect(input).toHaveValue("Keep me");
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByText(action));
  expect(input).toHaveValue(action === "Edit" ? "Original" : "");
  fireEvent.click(screen.getByText("Reply"));
  expect(confirm).toHaveBeenCalledTimes(2);
});
