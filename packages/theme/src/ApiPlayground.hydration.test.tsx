import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { act } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApiPlayground, ApiReference, AsyncApiReference } from "@tomehq/components";

it("hydrates relative servers before switching samples to the browser origin", async () => {
  const getEndpoint = {
    method: "get" as const,
    path: "/users",
    parameters: [],
    responses: [],
    tags: [],
    deprecated: false,
  };
  const element = <ApiPlayground endpoint={getEndpoint} baseUrl="/v1" />;
  const container = document.createElement("div");
  container.innerHTML = renderToString(element);
  expect(container.textContent).toContain("https://api.example.com/v1/users");
  const onRecoverableError = vi.fn();
  let root: ReturnType<typeof hydrateRoot>;
  await act(async () => {
    root = hydrateRoot(container, element, { onRecoverableError });
  });
  try {
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.textContent).toContain(window.location.origin + "/v1/users");
  } finally {
    act(() => root.unmount());
  }
});

it("hydrates complete API cards before collapsing the interactive details", async () => {
  const element = <>
    <ApiReference showPlayground manifest={{
      title: "Pets", version: "1", tags: [], servers: [{ url: "/v1", description: "Primary server" }],
      endpoints: [{ method: "get", path: "/pets", tags: ["Pets"], deprecated: false,
        parameters: [{ name: "petId", in: "query", type: "string", required: false }],
        responses: [{ statusCode: "200", description: "Found pets" }] }],
    }} />
    <AsyncApiReference manifest={{
      title: "Updates", version: "1", tags: [], servers: [],
      channels: [{ name: "updates", tags: ["Events"],
        publish: { summary: "New pets", message: { payload: { petName: "string" } } },
        subscribe: { summary: "Listen for pets", message: { description: "Notification" } },
      }],
    }} />
  </>;
  const container = document.createElement("div");
  container.innerHTML = renderToString(element);
  for (const value of ["Primary server", "petId", "Found pets", "New pets", "petName", "Listen for pets", "Notification"]) {
    expect(container.textContent).toContain(value);
  }
  expect(container.innerHTML).toMatch(/<p>[^<>]+<\/p><pre/);
  const onRecoverableError = vi.fn();
  let root: ReturnType<typeof hydrateRoot>;
  await act(async () => { root = hydrateRoot(container, element, { onRecoverableError }); });
  try {
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.textContent).not.toMatch(/Found pets|Notification/);
    const toggles = container.querySelectorAll<HTMLButtonElement>('[data-testid="tag-section"] > div > button');
    expect(toggles).toHaveLength(2);
    act(() => toggles.forEach(toggle => toggle.click()));
    expect(container.textContent).toContain("Found pets");
    expect(container.textContent).toContain("Notification");
  } finally {
    act(() => root.unmount());
  }
});
