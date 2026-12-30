import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EditorPage from "./EditorPage.js";

vi.mock("@tomehq/editor", async importOriginal => ({
  ...await importOriginal<typeof import("@tomehq/editor")>(),
  TomeEditor: ({ content, onChange }: { content: string; onChange: (text: string) => void }) => (
    <textarea aria-label="Page content" value={content} onChange={(event) => onChange(event.target.value)} />
  ),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function openDraft(publish: () => Promise<Response>, save?: (body: { content: string }) => Promise<Response>) {
  const page = { id: "pg1", path: "guides/setup", title: "Setup", status: "draft", revision: 1, source: "---\ntitle: Setup\n---\n\nStart here" };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/comments")) return Response.json([]);
    if (path === "/api/editor/pages") return Response.json({ branch: "main", folders: ["pages"], pages: [page] });
    if (path === "/api/editor/pages/pg1" && init.method === "GET") return Response.json(page);
    if (path === "/api/editor/pages/pg1" && init.method === "PUT" && save) {
      const { source } = JSON.parse(String(init.body));
      const prefix = "---\ntitle: Setup\n---\n\n";
      expect(source.startsWith(prefix)).toBe(true);
      return save({ content: source.slice(prefix.length) });
    }
    if (path === "/api/editor/pages/pg1/publish" && init.method === "POST") return publish();
    throw new Error(`Unexpected request to ${path}`);
  });
  const user = { id: "u1", email: "owner@example.test", name: null, avatarUrl: null, plan: "cloud", createdAt: "" };
  render(<EditorPage slug="my-docs" token="test" user={user} />);
  await screen.findByDisplayValue("Setup");
  return screen.getByRole("button", { name: "Publish" });
}

it("keeps the editable document separate from the editor page heading", async () => {
  await openDraft(vi.fn());
  const draft = screen.getByRole("document", { name: "Page draft" });
  expect(draft).toContainElement(screen.getByLabelText("Page content"));
  expect(draft).not.toContainElement(screen.getByRole("heading", { name: "Editor", level: 1 }));
});

it("shows the API error, keeps the draft, and clears the error while retrying", async () => {
  const user = userEvent.setup();
  const error = "This file changed in GitHub. Use another path.";
  let finish!: (response: Response) => void;
  const retry = new Promise<Response>((resolve) => { finish = resolve; });
  const publish = vi.fn()
    .mockResolvedValueOnce(Response.json({ error }, { status: 409 }))
    .mockReturnValueOnce(retry);
  const button = await openDraft(publish);

  await user.click(button);
  expect(await screen.findByText(error)).toBeVisible();
  expect(screen.getByText("draft")).toBeVisible();
  expect(button).toBeEnabled();

  await user.click(button);
  expect(screen.queryByText(error)).not.toBeInTheDocument();
  expect(button).toBeDisabled();
  finish(Response.json({ ok: true, method: "github", commitSha: "123456789" }));
  expect(await screen.findByText("Committed to GitHub (1234567)")).toBeVisible();
  expect(screen.getByText("published")).toBeVisible();
});

it("discards without reopening a published file that may be too large", async () => {
  await openDraft(vi.fn());
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({
      branch: "main", folders: ["pages"], pages: [{ path: "guides/setup", status: "published" }],
    }));
  vi.stubGlobal("fetch", fetch);
  try {
    await userEvent.click(screen.getByRole("button", { name: "Discard draft" }));
    expect(await screen.findByText("Draft discarded.")).toBeVisible();
    expect(screen.getByText("published")).toBeVisible();
    expect(screen.queryByDisplayValue("Setup")).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/pg1?revision=1"), expect.objectContaining({ method: "DELETE" }));
  } finally {
    confirm.mockRestore();
  }
});

it("shows the success label after committing a saved draft", async () => {
  const user = userEvent.setup();
  const button = await openDraft(async () => Response.json({ ok: true, method: "github" }));
  await user.click(button);
  expect(await screen.findByText("Committed to GitHub")).toBeVisible();
  expect(button).toBeDisabled();
});

it("shows GitHub success without a SHA if the commit ID is missing", async () => {
  const user = userEvent.setup();
  const button = await openDraft(async () => Response.json({ ok: true, method: "github" }));
  await user.click(button);
  expect(await screen.findByText("Committed to GitHub")).toBeVisible();
});

it("saves the newest text before publishing immediately after typing", async () => {
  const user = userEvent.setup();
  let saved = "Start here";
  const save = vi.fn(async ({ content }: { content: string }) => {
    saved = content;
    return Response.json({ ok: true });
  });
  const published: string[] = [];
  const button = await openDraft(async () => {
    published.push(saved);
    return Response.json({ ok: true, method: "github" });
  }, save);

  await user.type(screen.getByLabelText("Page content"), " today");
  await user.click(button);

  expect(await screen.findByText("Committed to GitHub")).toBeVisible();
  expect(published).toEqual(["Start here today"]);
  expect(save).toHaveBeenCalledTimes(1);
});

it("keeps the draft and shows an error if the save fails", async () => {
  const user = userEvent.setup();
  const publish = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  const save = vi.fn().mockResolvedValue(Response.json({ error: "Save failed" }, { status: 500 }));
  const button = await openDraft(publish, save);

  await user.type(screen.getByLabelText("Page content"), " today");
  await user.click(button);

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save your changes. Save failed");
  expect(screen.getByText("Unsaved changes")).toBeVisible();
  expect(screen.getByText("draft")).toBeVisible();
  expect(button).toBeEnabled();
  expect(save).toHaveBeenCalledTimes(1);
  expect(publish).not.toHaveBeenCalled();

  save.mockResolvedValueOnce(Response.json({ ok: true }));
  await user.click(button);
  expect(await screen.findByText("Committed to GitHub")).toBeVisible();
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ content: "Start here today" }));
  expect(publish).toHaveBeenCalledTimes(1);
});

async function startAutosave() {
  let finish!: (response: Response) => void;
  const saving = new Promise<Response>((resolve) => { finish = resolve; });
  const save = vi.fn().mockReturnValueOnce(saving).mockResolvedValueOnce(Response.json({ ok: true }));
  const publish = vi.fn().mockResolvedValue(Response.json({ ok: true, method: "github" }));
  const button = await openDraft(publish, save);
  const editor = screen.getByLabelText("Page content");
  vi.useFakeTimers();
  fireEvent.change(editor, { target: { value: "First" } });
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(save).toHaveBeenCalledTimes(1);
  return { save, publish, button, finish, editor };
}

it.each([true, false])("waits for a running autosave before publishing (save succeeds: %s)", async (success) => {
  const { save, publish, button, finish } = await startAutosave();
  fireEvent.click(button);
  expect(publish).not.toHaveBeenCalled();
  expect(button).toBeDisabled();
  await act(async () => { finish(Response.json({}, { status: success ? 200 : 500 })); });
  expect(save).toHaveBeenCalledTimes(1);
  if (success) {
    expect(publish).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Committed to GitHub")).toBeVisible();
  } else {
    expect(publish).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save your changes.");
  }
});

it("keeps the two-second delay for edits made during an ordinary autosave", async () => {
  const { save, finish, editor } = await startAutosave();
  fireEvent.change(editor, { target: { value: "Newest" } });
  await act(async () => { finish(Response.json({ ok: true })); });
  await act(() => vi.advanceTimersByTimeAsync(1999));
  expect(save).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Unsaved changes")).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(save.mock.calls.map(([draft]) => draft.content)).toEqual(["First", "Newest"]);
  expect(screen.getByText("Saved")).toBeVisible();
});

it("saves a newer edit after the running autosave and before publishing", async () => {
  const { save, publish, button, finish, editor } = await startAutosave();
  fireEvent.change(editor, { target: { value: "Newest" } });
  fireEvent.click(button);

  expect(save).toHaveBeenCalledTimes(1);
  expect(publish).not.toHaveBeenCalled();
  await act(async () => { finish(Response.json({ ok: true })); });
  expect(save.mock.calls.map(([draft]) => draft.content)).toEqual(["First", "Newest"]);
  expect(save.mock.invocationCallOrder[1]).toBeLessThan(publish.mock.invocationCallOrder[0]);
  expect(screen.getByText("Committed to GitHub")).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(save).toHaveBeenCalledTimes(2);
});

async function withFiles(save: (body: unknown) => Promise<Response>, publish = vi.fn()) {
  const pages = ["one", "two"].map(id => ({ id, path: "pages/" + id + ".mdx", revision: 4, status: "draft", source: "{" + id + "}" }));
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const [, id, operation] = new URL(url).pathname.split("/pages").pop()!.split("/");
    if (!id) return Response.json({ pages, folders: ["pages"], branch: "release" });
    if (operation === "comments") return Response.json([]);
    if (operation === "publish") return publish(JSON.parse(String(init.body)));
    if (init.method === "PUT") return save(JSON.parse(String(init.body)));
    return Response.json(pages.find(page => page.id === id));
  });
  const user = { id: "u1", email: "owner@example.test", name: null, avatarUrl: null, plan: "cloud", createdAt: "" };
  render(<EditorPage slug="my-docs" token="test" user={user} />);
  return screen.findByLabelText("Page source");
}

it("flushes immediately on switch and keeps the old page open after a failed save", async () => {
  const save = vi.fn().mockResolvedValueOnce(Response.json({ error: "Offline" }, { status: 500 }))
    .mockResolvedValueOnce(Response.json({ revision: 5 }));
  const field = await withFiles(save);
  fireEvent.change(field, { target: { value: "{unsaved}" } });
  const other = screen.getByText("pages/two.mdx");
  fireEvent.click(other);
  expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
  expect(field).toHaveValue("{unsaved}");
  fireEvent.click(other);
  expect(await screen.findByDisplayValue("{two}")).toBeVisible();
  expect(save.mock.calls).toEqual([[{ source: "{unsaved}", revision: 4 }], [{ source: "{unsaved}", revision: 4 }]]);
});

it("publishes a reloaded draft and shows both versions before a conflict PR", async () => {
  const publish = vi.fn().mockResolvedValueOnce(Response.json({
    error: "File changed", conflict: { sha: "remote", source: "<script>unsafe()</script>" },
  }, { status: 409 })).mockResolvedValueOnce(Response.json({ pullRequest: "https://github.com/example/docs/pull/9" }));
  await withFiles(vi.fn(), publish);
  const button = screen.getByRole("button", { name: "Publish" });
  expect(button).toBeEnabled();
  fireEvent.click(button);
  expect(await screen.findByText("<script>unsafe()</script>")).toBeVisible();
  expect(screen.getByText("{one}", { selector: "mark" })).toBeVisible();
  expect(document.querySelector("script")).toBeNull();
  expect(screen.getByText("Load theirs")).toBeVisible();
  fireEvent.click(screen.getByText("Keep mine as a pull request"));
  expect(await screen.findByText("View pull request")).toHaveAttribute("href", "https://github.com/example/docs/pull/9");
  expect(publish.mock.calls).toEqual([[{ revision: 4, pull: false }], [{ revision: 4, pull: true, reviewed: "remote" }]]);
});

it("inserts a slash command as literal MDX and saves the braces intact", async () => {
  const save = vi.fn().mockResolvedValue(Response.json({ revision: 5 }));
  const field = await withFiles(save);
  fireEvent.change(field, { target: { value: "{one}\n/tabs" } });
  const command = screen.getByRole("button", { name: "Tabs" });
  expect(command.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(command);
  fireEvent.click(screen.getByText("pages/two.mdx"));
  await screen.findByDisplayValue("{two}");
  expect(save).toHaveBeenCalledWith({ revision: 4, source: '{one}\n<Tabs items={["Tab 1", "Tab 2"]}>\n<Tab>\n\n</Tab>\n<Tab>\n\n</Tab>\n</Tabs>' });
});

const editorUser = { id: "u", email: "owner@example.test", name: null, avatarUrl: null, plan: "team", createdAt: "" };

it("only shows an empty list after a successful response", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ error: "Could not list pages" }, { status: 500 }));
  const view = render(<EditorPage slug="docs" token="test" user={editorUser} />);
  expect(screen.queryByText("No pages yet.")).toBeNull();
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not list pages");
  expect(screen.queryByText("No pages yet.")).toBeNull();
  view.unmount();
  vi.stubGlobal("fetch", async () => Response.json({ folders: ["pages"], branch: null, pages: [] }));
  render(<EditorPage slug="docs" token="test" user={editorUser} />);
  expect(await screen.findByText("No pages yet.")).toBeVisible();
  expect(screen.getByRole("button", { name: "+ New" })).toBeEnabled();
});

it("keeps the New Page form open on failure and restores focus on success and Escape", async () => {
  const prototype = HTMLDialogElement.prototype;
  prototype.showModal ??= function () { this.open = true; };
  prototype.close ??= function () { this.open = false; };
  const show = vi.spyOn(prototype, "showModal");
  const close = vi.spyOn(prototype, "close");
  try {
    let finish!: (response: Response) => void;
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ folders: ["pages"], branch: null, pages: [] }))
      .mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(Response.json({ id: "a", path: "pages/guide.md", source: "Hello", revision: 1, status: "draft" }))
      .mockResolvedValue(Response.json([]));
    vi.stubGlobal("fetch", fetch);
    render(<EditorPage slug="docs" token="test" user={editorUser} />);
    expect(await screen.findByText("No pages yet.")).toBeVisible();
    const trigger = screen.getByRole("button", { name: "+ New" });
    await userEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "New Page" });
    expect(show).toHaveBeenCalledOnce();
    const path = screen.getByLabelText("Path inside the pages folder");
    expect(path).toHaveFocus();
    expect(path).toHaveAttribute("autocapitalize", "none");
    expect(path).toHaveAttribute("autocorrect", "off");
    fireEvent.change(path, { target: { value: "guide" } });
    const title = screen.getByLabelText("Title");
    fireEvent.change(title, { target: { value: "Guide" } });
    const create = screen.getByRole("button", { name: "Create Page" });
    await userEvent.click(create);
    expect(create).toBeDisabled();
    fireEvent.submit(dialog.querySelector("form")!);
    expect(fetch).toHaveBeenCalledTimes(2);
    finish(Response.json({ error: "Path taken" }, { status: 409 }));
    expect(dialog).toContainElement(await screen.findByText("Path taken"));
    expect(path).toHaveValue("guide");
    expect(title).toHaveValue("Guide");
    await userEvent.click(create);
    await screen.findByText("draft");
    expect(dialog).not.toBeInTheDocument();
    expect(screen.queryByText("No pages yet.")).toBeNull();
    expect(trigger).toHaveFocus();
    await userEvent.click(trigger);
    fireEvent(await screen.findByRole("dialog", { name: "New Page" }), new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog", { name: "New Page" })).toBeNull();
    expect(trigger).toHaveFocus();
  } finally {
    show.mockRestore();
    close.mockRestore();
  }
});

it.each(["visibilitychange", "pagehide"])("flushes once before the timer on %s", async event => {
  const save = vi.fn(async () => Response.json({ revision: 2 }));
  await openDraft(vi.fn(), save);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  try {
    fireEvent.change(screen.getByLabelText("Page content"), { target: { value: "Newest" } });
    fireEvent(document, new Event("visibilitychange"));
    expect(save).not.toHaveBeenCalled();
    visibility.mockReturnValue("hidden");
    fireEvent(event === "pagehide" ? window : document, new Event(event));
    expect(save).toHaveBeenCalledWith({ content: "Newest" });
    fireEvent(window, new Event("pagehide"));
    await screen.findByText("Saved");
    expect(save).toHaveBeenCalledTimes(1);
  } finally {
    visibility.mockRestore();
  }
});
