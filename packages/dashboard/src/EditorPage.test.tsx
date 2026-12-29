import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EditorPage from "./EditorPage.js";

vi.mock("@tomehq/editor", () => ({
  TomeEditor: ({ content, onChange }: { content: string; onChange: (text: string) => void }) => (
    <textarea aria-label="Page content" value={content} onChange={(event) => onChange(event.target.value)} />
  ),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function openDraft(publish: () => Promise<Response>, save?: (body: { content: string }) => Promise<Response>) {
  const page = { id: "pg1", path: "guides/setup", title: "Setup", status: "draft", content: "Start here" };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    if (path === "/api/editor/pages") return Response.json([page]);
    if (path === "/api/editor/pages/pg1" && init.method === "GET") return Response.json(page);
    if (path === "/api/editor/pages/pg1" && init.method === "PUT" && save) return save(JSON.parse(String(init.body)));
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
  expect(await screen.findByText("Published & committed to GitHub (1234567)")).toBeVisible();
  expect(screen.getByText("published")).toBeVisible();
});

it("shows the success label after a direct publish", async () => {
  const user = userEvent.setup();
  const button = await openDraft(async () => Response.json({ ok: true, method: "direct" }));
  await user.click(button);
  expect(await screen.findByText("Published")).toBeVisible();
  expect(button).toBeDisabled();
});

it("shows GitHub success without a SHA if the commit ID is missing", async () => {
  const user = userEvent.setup();
  const button = await openDraft(async () => Response.json({ ok: true, method: "github" }));
  await user.click(button);
  expect(await screen.findByText("Published & committed to GitHub")).toBeVisible();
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
    return Response.json({ ok: true, method: "direct" });
  }, save);

  await user.type(screen.getByLabelText("Page content"), " today");
  await user.click(button);

  expect(await screen.findByText("Published")).toBeVisible();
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

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save your changes. Try publishing again.");
  expect(screen.getByText("Unsaved changes")).toBeVisible();
  expect(screen.getByText("draft")).toBeVisible();
  expect(button).toBeEnabled();
  expect(save).toHaveBeenCalledTimes(1);
  expect(publish).not.toHaveBeenCalled();

  save.mockResolvedValueOnce(Response.json({ ok: true }));
  await user.click(button);
  expect(await screen.findByText("Published")).toBeVisible();
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ content: "Start here today" }));
  expect(publish).toHaveBeenCalledTimes(1);
});

async function startAutosave() {
  let finish!: (response: Response) => void;
  const saving = new Promise<Response>((resolve) => { finish = resolve; });
  const save = vi.fn().mockReturnValueOnce(saving).mockResolvedValueOnce(Response.json({ ok: true }));
  const publish = vi.fn().mockResolvedValue(Response.json({ ok: true, method: "direct" }));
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
    expect(screen.getByText("Published")).toBeVisible();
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
  expect(screen.getByText("Published")).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(save).toHaveBeenCalledTimes(2);
});
