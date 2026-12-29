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
  fireEvent.click(screen.getByRole("button", { name: "Tabs" }));
  fireEvent.click(screen.getByText("pages/two.mdx"));
  await screen.findByDisplayValue("{two}");
  expect(save).toHaveBeenCalledWith({ revision: 4, source: '{one}\n<Tabs items={["Tab 1", "Tab 2"]}>\n<Tab>\n\n</Tab>\n<Tab>\n\n</Tab>\n</Tabs>' });
});
