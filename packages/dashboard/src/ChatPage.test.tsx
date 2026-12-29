import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App.js";

const endpoint = "/api/chat/projects/my-docs";
const filtered = endpoint + "?outcome=no_answer";
const question = {
  id: "q1", question: "Where is the API?", outcome: "no_answer",
  page: "/docs/api#setup", createdAt: "2026-12-15T12:00:00Z",
};
const log = {
  enabled: true, used: 123, limit: 500, resetsAt: "2027-01-01T00:00:00Z",
  questions: [question], next: null,
};

function openChat(respond: (path: string, method: string) => Response | Promise<Response>) {
  const request = vi.fn(respond);
  localStorage.setItem("tome_token", "test-token");
  window.history.replaceState(null, "", "/dashboard/project/my-docs/chat");
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    const { pathname, search } = new URL(url);
    if (pathname === "/api/auth/me") return Promise.resolve(Response.json({ name: "Sam", plan: "cloud" }));
    expect(init.headers).toMatchObject({ Authorization: "Bearer test-token" });
    return Promise.resolve(request(pathname + search, init.method!));
  });
  render(<App />);
  return request;
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.getByRole("button", { name });
const remove = () => button("Delete question log");

it("shows loading, retries a failure and displays the account limit and local reset", async () => {
  let resolve!: (response: Response) => void;
  const pending = new Promise<Response>(done => { resolve = done; });
  let first = true;
  const request = openChat(() => {
    if (!first) return Response.json(log);
    first = false;
    return pending;
  });
  expect(await screen.findByRole("status")).toHaveTextContent("Loading questions");
  resolve(new Response(null, { status: 503 }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load");
  await userEvent.click(button("Retry"));
  expect(await screen.findByText("123 of 500 answers used this month")).toBeVisible();
  expect(screen.getByText(/All sites on this account/)).toBeVisible();
  expect(screen.getByText(new Date(log.resetsAt).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" }))).toBeVisible();
  expect(screen.queryByText(/Almost at the limit/)).toBeNull();
  expect(screen.getByText(/90 days/)).toHaveTextContent("We don’t store IP addresses or answers");
  expect(request.mock.calls).toEqual([[filtered, "GET"], [filtered, "GET"]]);
});

it.each([[450, /Almost at the limit/], [500, /hidden from readers until the reset/]] as const)(
  "warns at %i answers", async (used, message) => {
    openChat(() => Response.json({ ...log, used }));
    expect(await screen.findByText(message)).toBeVisible();
  },
);

it("links Community owners to Billing and explains what readers get", async () => {
  openChat(() => Response.json({ ...log, questions: [], limit: 0 }));
  expect(await screen.findByText(/Upgrade from Community/)).toHaveTextContent("links to your docs");
  expect(within(screen.getByRole("main")).getByRole("link", { name: "Billing" })).toHaveAttribute("href", "/dashboard/billing");
  expect(screen.queryByText(/answers used/)).toBeNull();
});

it("explains how to enable chat on a public paid site with an empty log", async () => {
  openChat(() => Response.json({ ...log, questions: [], enabled: false }));
  expect(await screen.findByText("No questions yet.")).toBeVisible();
  expect(screen.getByText("ai: { enabled: true }")).toBeVisible();
  expect(screen.getByText("tome build")).toBeVisible();
  expect(screen.getByText("tome deploy")).toBeVisible();
  expect(screen.getByText(/deploy again/)).toHaveTextContent("don’t need an API key");
  expect(screen.getByText(/Previews/)).toHaveTextContent("password protection or SSO");
  expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
});

it.each([
  ["answered", null, /Every question has been answered/],
  ["answered", "cursor", /No questions marked/],
  ["failed", null, /No questions marked/],
] as const)("distinguishes an empty filter from an empty log (%s, %s)", async (outcome, next, message) => {
  openChat(path => Response.json({ ...log, questions: path === filtered ? [] : [{ ...question, outcome }], next: path === filtered ? null : next }));
  expect(await screen.findByText(message)).toBeVisible();
  expect(remove()).toBeVisible();
});

it("appends pages, keeps rows on failure, retries the cursor and resets it on filter changes", async () => {
  let failed = false;
  const request = openChat(path => {
    if (path === filtered) return Response.json({ ...log, next: "time+id&" });
    if (path === endpoint) return Response.json({ ...log, questions: ["answered", "stopped", "failed"].map(outcome =>
      ({ ...question, id: outcome, outcome, question: outcome })) });
    if (!failed) {
      failed = true;
      return new Response(null, { status: 500 });
    }
    return Response.json({ ...log, questions: [{ ...question, id: "q2", question: "Older?" }] });
  });
  await screen.findByText(question.question);
  expect(button("Not answered")).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(button("Load more"));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.getByText(question.question)).toBeVisible();
  await userEvent.click(button("Retry"));
  await screen.findByText("Older?");
  expect(screen.getAllByRole("listitem")[1]).toHaveFocus();
  expect(screen.getAllByRole("listitem").map(row => row.querySelector("p")?.textContent)).toEqual([question.question, "Older?"]);
  expect(screen.queryByText("Load more")).toBeNull();
  await userEvent.click(button("All"));
  expect(button("All")).toHaveAttribute("aria-pressed", "true");
  for (const label of ["Answered", "Stopped by reader", "Failed"]) expect(await screen.findByText(label)).toBeVisible();
  expect(screen.queryByText("Older?")).toBeNull();
  await userEvent.click(button("Not answered"));
  await screen.findByText(question.question);
  const more = filtered + "&before=time%2Bid%26";
  expect(request.mock.calls.map(([path]) => path)).toEqual([filtered, more, more, endpoint, filtered]);
});

it("renders questions literally and links only single-slash paths to the live site", async () => {
  const unsafe = [null, "", "//bad.test", "/\\bad.test", "/\n/bad.test", "javascript:alert(1)", "https://bad.test/", "relative"];
  const literal = '<img src=x onerror="alert(1)">' + "x".repeat(2000);
  openChat(() => Response.json({ ...log, questions: [{ ...question, question: literal },
    ...unsafe.map((page, id) => ({ ...question, id: String(id), page }))] }));
  const list = within(await screen.findByRole("list"));
  expect(list.getByText(literal)).toBeVisible();
  expect(list.queryByRole("img")).toBeNull();
  expect(list.getAllByRole("link")).toHaveLength(1);
  expect(list.getByRole("link")).toHaveAttribute("href", "https://my-docs.tome.center/docs/api#setup");
  const row = within(list.getAllByRole("listitem")[0]);
  expect(row.getByText("Not answered")).toBeVisible();
  expect(row.getByRole("time")).toHaveAttribute("datetime", question.createdAt);
});

it("confirms deletion for the whole project, keeps questions on failure and preserves usage on success", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  let failed = false;
  const request = openChat((_, method) => {
    if (method === "GET") return Response.json({ ...log, next: "cursor" });
    if (failed) return Response.json({ removed: true });
    failed = true;
    return new Response(null, { status: 500 });
  });
  await screen.findByText(question.question);
  await userEvent.click(remove());
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/all saved questions for my-docs.*can’t be undone/));
  expect(request).toHaveBeenCalledTimes(1);
  await userEvent.click(remove());
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t delete");
  expect(screen.getByText(question.question)).toBeVisible();
  await userEvent.click(remove());
  expect(request).toHaveBeenLastCalledWith(endpoint + "/questions", "DELETE");
  expect(await screen.findByText("No questions yet.")).toBeVisible();
  expect(screen.getByText(/123 of 500/)).toBeVisible();
  expect(screen.queryByText("Load more")).toBeNull();
  expect(button("Not answered")).toHaveFocus();
});
