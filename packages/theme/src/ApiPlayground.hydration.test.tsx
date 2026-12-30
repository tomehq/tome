import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { act } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApiPlayground } from "@tomehq/components";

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
