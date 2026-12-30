import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import DocsUpdates from "./DocsUpdates";

const status = {
  enabled: false, provider: "anthropic", connected: true, available: true, used: 1, limit: 20,
  runs: [{ id: 2, repository: "org/site", pr: 7, state: "failed", can_retry: 1, charged: 0, reason: "Check the app permissions." }],
};

it("associates a rejected check with its pull request number", async () => {
  const api = vi.fn().mockResolvedValueOnce({ ...status, enabled: true }).mockRejectedValue(new Error("PR not merged"));
  render(<DocsUpdates api={api} token="alice" slug="site" />);
  const number = await screen.findByLabelText("Merged pull request number");
  await userEvent.type(number, "45{Enter}");
  await screen.findByRole("alert");
  expect(number).toBeInvalid();
  expect(number).toHaveAccessibleDescription("PR not merged");
});

it("explains the data transfer and reloads after each owner action", async () => {
  const api = vi.fn().mockResolvedValueOnce(status).mockResolvedValue({ ...status, enabled: true });
  const user = userEvent.setup();
  render(<DocsUpdates api={api} token="alice" slug="site" />);
  expect(await screen.findByText(/title, description and code changes.*Anthropic/)).toBeInTheDocument();
  expect(screen.getByText(/builds a preview.*public unless your site is protected/)).toBeInTheDocument();
  expect(screen.getByRole("switch")).not.toBeChecked();
  expect(screen.getByRole("link", { name: "#7" })).toHaveAttribute("href", "https://github.com/org/site/pull/7");
  await user.click(screen.getByRole("switch"));
  await user.type(await screen.findByLabelText("Merged pull request number"), "45{Enter}");
  await user.click(screen.getByRole("button", { name: "Retry check for #7" }));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(7));
  expect(api.mock.calls.map(([path]) => path.split("/").at(-1)))
    .toEqual(["status", "settings", "status", "start", "status", "retry", "status"]);
  expect(api.mock.calls[3][1]).toEqual({ token: "alice", method: "POST", body: { number: 45 } });
  expect(api.mock.calls[5][1].body).toEqual({ id: 2 });
});

it("disables new checks at the limit and keeps the off switch usable", async () => {
  const api = vi.fn().mockResolvedValue({ ...status, enabled: true, used: 20 });
  render(<DocsUpdates api={api} token="alice" slug="site" />);
  expect(await screen.findByText(/reached the monthly limit/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Start check" })).toBeDisabled();
  expect(screen.getByRole("switch")).toBeEnabled();
});

it("hides Retry when a check has used all six attempts", async () => {
  const api = vi.fn().mockResolvedValue({ ...status, enabled: true, runs: [{ ...status.runs[0], can_retry: 0 }] });
  render(<DocsUpdates api={api} token="alice" slug="site" />);
  expect(await screen.findByText("Failed")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Retry check for #7" })).not.toBeInTheDocument();
});
