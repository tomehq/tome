import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ApiPlayground } from "./ApiPlayground.js";
import type { ApiEndpoint } from "./api.js";

// ── Fixtures ────────────────────────────────────────────

const getEndpoint: ApiEndpoint = {
  method: "get",
  path: "/users/{id}",
  operationId: "getUser",
  summary: "Get a user",
  description: "Retrieve a user by ID",
  tags: ["Users"],
  parameters: [
    { name: "id", in: "path", description: "User ID", required: true, type: "string" },
    { name: "fields", in: "query", description: "Fields to include", required: false, type: "string" },
    { name: "X-Request-Id", in: "header", description: "Request ID", required: false, type: "string" },
  ],
  requestBody: undefined,
  responses: [
    { statusCode: "200", description: "Successful response", schema: { id: "123", name: "Alice" } },
    { statusCode: "404", description: "User not found" },
  ],
  deprecated: false,
};

const postEndpoint: ApiEndpoint = {
  method: "post",
  path: "/users",
  operationId: "createUser",
  summary: "Create a user",
  tags: ["Users"],
  parameters: [],
  requestBody: {
    contentType: "application/json",
    required: true,
    description: "User data",
    schema: { name: "Alice", email: "alice@example.com" },
  },
  responses: [{ statusCode: "201", description: "Created" }],
  deprecated: false,
};

// ── Helpers ─────────────────────────────────────────────

function mockFetchSuccess(body: unknown, status = 200, statusText = "OK") {
  return vi.fn().mockResolvedValue({
    status,
    statusText,
    headers: new Headers({ "content-type": "application/json", "x-request-id": "abc" }),
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  });
}

function mockFetchFailure(message: string) {
  return vi.fn().mockRejectedValue(new Error(message));
}

beforeEach(() => {
  vi.restoreAllMocks();
});

// ── Tests ───────────────────────────────────────────────

describe("ApiPlayground", () => {
  it("renders 'Try it out' button", () => {
    render(<ApiPlayground endpoint={getEndpoint} baseUrl="https://api.test.com" />);
    expect(screen.getByTestId("playground-toggle")).toBeInTheDocument();
    expect(screen.getByText("Try it out")).toBeInTheDocument();
  });

  it("shows parameter input fields when expanded", () => {
    render(<ApiPlayground endpoint={getEndpoint} baseUrl="https://api.test.com" />);
    fireEvent.click(screen.getByTestId("playground-toggle"));

    expect(screen.getByTestId("param-input-id")).toBeInTheDocument();
    expect(screen.getByTestId("param-input-fields")).toBeInTheDocument();
    expect(screen.getByTestId("param-input-X-Request-Id")).toBeInTheDocument();
  });

  it("shows auth input when auth config is provided", () => {
    render(<ApiPlayground endpoint={getEndpoint} baseUrl="https://api.test.com" auth={{ type: "bearer" }} />);
    fireEvent.click(screen.getByTestId("playground-toggle"));
    expect(screen.getByTestId("auth-input")).toBeInTheDocument();
    expect(screen.getByText("Bearer Token")).toBeInTheDocument();
  });

  it("does not show auth input when no auth config", () => {
    render(<ApiPlayground endpoint={getEndpoint} baseUrl="https://api.test.com" />);
    fireEvent.click(screen.getByTestId("playground-toggle"));
    expect(screen.queryByTestId("auth-input")).not.toBeInTheDocument();
  });

  it("shows request body textarea for POST endpoints", () => {
    render(<ApiPlayground endpoint={postEndpoint} baseUrl="https://api.test.com" />);
    fireEvent.click(screen.getByTestId("playground-toggle"));
    expect(screen.getByTestId("request-body")).toBeInTheDocument();
  });

  it("does not show request body textarea for GET endpoints", () => {
    render(<ApiPlayground endpoint={getEndpoint} baseUrl="https://api.test.com" />);
    fireEvent.click(screen.getByTestId("playground-toggle"));
    expect(screen.queryByTestId("request-body")).not.toBeInTheDocument();
  });

  it("shows 'Send Request' button when expanded", () => {
    render(<ApiPlayground endpoint={getEndpoint} baseUrl="https://api.test.com" />);
    fireEvent.click(screen.getByTestId("playground-toggle"));
    expect(screen.getByTestId("send-request")).toBeInTheDocument();
    expect(screen.getByText("Send Request")).toBeInTheDocument();
  });

  it("displays response status after a request", async () => {
    const fetchMock = mockFetchSuccess({ id: "1", name: "Alice" });
    vi.stubGlobal("fetch", fetchMock);

    render(<ApiPlayground endpoint={getEndpoint} baseUrl="https://api.test.com" />);
    fireEvent.click(screen.getByTestId("playground-toggle"));
    fireEvent.click(screen.getByTestId("send-request"));

    await waitFor(() => {
      expect(screen.getByTestId("response-status")).toBeInTheDocument();
    });

    expect(screen.getByTestId("response-status").textContent).toContain("200");
    expect(screen.getByTestId("response-status").textContent).toContain("OK");
  });

  it("displays response body as formatted JSON", async () => {
    const data = { id: "1", name: "Alice" };
    const fetchMock = mockFetchSuccess(data);
    vi.stubGlobal("fetch", fetchMock);

    render(<ApiPlayground endpoint={getEndpoint} baseUrl="https://api.test.com" />);
    fireEvent.click(screen.getByTestId("playground-toggle"));
    fireEvent.click(screen.getByTestId("send-request"));

    await waitFor(() => {
      expect(screen.getByTestId("response-body")).toBeInTheDocument();
    });

    expect(screen.getByTestId("response-body").textContent).toBe(JSON.stringify(data, null, 2));
  });

  it("shows error message on network failure", async () => {
    const fetchMock = mockFetchFailure("Failed to fetch");
    vi.stubGlobal("fetch", fetchMock);

    render(<ApiPlayground endpoint={getEndpoint} baseUrl="https://api.test.com" />);
    fireEvent.click(screen.getByTestId("playground-toggle"));
    fireEvent.click(screen.getByTestId("send-request"));

    await waitFor(() => {
      expect(screen.getByTestId("playground-error")).toBeInTheDocument();
    });

    expect(screen.getByTestId("playground-error").textContent).toBe("Failed to fetch");
  });

  it("substitutes path parameters in URL", async () => {
    const fetchMock = mockFetchSuccess({ id: "42" });
    vi.stubGlobal("fetch", fetchMock);

    render(<ApiPlayground endpoint={getEndpoint} baseUrl="https://api.test.com" />);
    fireEvent.click(screen.getByTestId("playground-toggle"));

    const idInput = screen.getByTestId("param-input-id");
    fireEvent.change(idInput, { target: { value: "42" } });
    fireEvent.click(screen.getByTestId("send-request"));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    const calledUrl = fetchMock.mock.calls[0][0];
    expect(calledUrl).toContain("/users/42");
    expect(calledUrl).not.toContain("{id}");
  });
});

describe("requests sent from the form", () => {
  function open(endpoint: ApiEndpoint) {
    const fetchMock = mockFetchSuccess({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    render(<ApiPlayground endpoint={endpoint} baseUrl="https://api.test/v2/" />);
    fireEvent.click(screen.getByTestId("playground-toggle"));
    return fetchMock;
  }
  const submit = () => fireEvent.click(screen.getByTestId("send-request"));
  const fill = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const defaults = {
    signal: expect.any(AbortSignal),
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
  };

  it("clears credentials on server change and sends to the selected server", async () => {
    const fetchMock = mockFetchSuccess({});
    vi.stubGlobal("fetch", fetchMock);
    const servers = [{ url: "http://127.0.0.1/a" }, { url: "http://127.0.0.1/b" }];
    render(
      <ApiPlayground
        endpoint={{ ...getEndpoint, authOptions: [[{ id: "key", type: "bearer" }]] }}
        servers={servers}
        baseUrl={servers[0].url}
      />
    );
    fireEvent.click(screen.getByTestId("playground-toggle"));
    fill("Bearer Token", "first");
    fill("Server", servers[1].url);
    expect(screen.getByTestId("auth-input")).toHaveValue("");
    expect(screen.getByTestId("code-samples")).toHaveTextContent(servers[1].url);
    submit();
    expect(fetchMock).not.toHaveBeenCalled();
    fill("Bearer Token", "second");
    submit();
    expect(fetchMock).toHaveBeenCalledWith(
      servers[1].url + "/users/1",
      expect.objectContaining({
        headers: { Authorization: "Bearer second" },
      })
    );
    await screen.findByTestId("response-status");
  });

  it("rejects javascript servers before preview or Send", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<ApiPlayground endpoint={getEndpoint} baseUrl="javascript:alert(1)" />);
    fireEvent.click(screen.getByTestId("playground-toggle"));
    expect(screen.getByTestId("send-request")).toBeDisabled();
    expect(screen.queryByTestId("code-samples")).toBeNull();
    submit();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows public requests without a configured fallback token", async () => {
    const fetchMock = mockFetchSuccess({});
    vi.stubGlobal("fetch", fetchMock);
    render(<ApiPlayground endpoint={getEndpoint} auth={{ type: "bearer" }} baseUrl="http://127.0.0.1" />);
    fireEvent.click(screen.getByTestId("playground-toggle"));
    submit();
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1/users/1",
      expect.objectContaining({ headers: {} })
    );
    await screen.findByTestId("response-status");
    fill("Bearer Token", "provided");
    submit();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://127.0.0.1/users/1",
      expect.objectContaining({
        headers: { Authorization: "Bearer provided" },
      })
    );
    await screen.findByTestId("response-status");
  });

  it("rejects invalid header values before sending, including secrets", async () => {
    const fetchMock = open({ ...getEndpoint, authOptions: [[{ id: "key", type: "bearer" }]] });
    fill("Bearer Token", "令牌");
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent(/Authorization.*ASCII/);
    expect(screen.getByRole("alert")).not.toHaveTextContent("令牌");
    fill("Bearer Token", "valid");
    fill("X-Request-Id · header string", "café");
    expect(screen.getByRole("alert")).toHaveTextContent(/X-Request-Id.*ASCII/);
    fill("X-Request-Id · header string", "東京");
    expect(screen.getByRole("alert")).toHaveTextContent(/X-Request-Id.*ASCII/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends repeated files from one array input", async () => {
    const fetchMock = open({
      ...postEndpoint,
      requestBody: {
        contentType: "multipart/form-data",
        required: true,
        fields: [{ name: "items", file: true, multiple: true, required: true }],
      },
    });
    const files = [new File(["one"], "one.txt"), new File(["two"], "two.txt")];
    const input = screen.getByLabelText(/items/);
    expect(input).toHaveAttribute("multiple");
    await userEvent.upload(input, files);
    for (const name of ["cURL", "JavaScript", "Python", "Go", "Java", "C#"]) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(screen.getByTestId("code-samples").textContent?.match(/path\/to\/file/g)).toHaveLength(2);
    }
    submit();
    expect(fetchMock.mock.calls[0][1].body.getAll("items")).toEqual(files);
    await screen.findByTestId("response-status");
    expect(screen.getByRole("button", { name: "Response headers" })).toHaveStyle({ minHeight: "44px" });
  });

  it.each(["application/xml", "application/octet-stream", "*/*"])(
    "previews headers only for %s",
    (contentType) => {
      open({ ...postEndpoint, requestBody: { required: true, contentType, example: "not sent" } });
      expect(screen.getByTestId("code-samples")).toHaveTextContent("Content-Type: " + contentType);
      expect(screen.getByTestId("code-samples")).not.toHaveTextContent("not sent");
      expect(screen.getByTestId("send-request")).toBeDisabled();
      expect(screen.queryByTestId("request-body")).toBeNull();
    }
  );

  it("blocks an empty path value, then encodes the path and repeated and joined query arrays", async () => {
    const fetchMock = open({
      ...getEndpoint,
      parameters: [
        { name: "id", in: "path", required: true, type: "string" },
        { name: "q[]", in: "query", type: "string[]", required: false, example: ["one two", "a&b"] },
        { name: "id", in: "query", type: "array", explode: false, required: false, example: ["a,b", "c"] },
        { name: "X-Page", in: "header", type: "integer", required: false, example: 0 },
      ],
    });
    const input = screen.getByLabelText(/id · path/);
    fireEvent.change(input, { target: { value: " " } });
    submit();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a value for id");
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "a/b #?" } });
    submit();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.test/v2/users/a%2Fb%20%23%3F?q%5B%5D=one%20two&q%5B%5D=a%26b&id=a%2Cb,c",
      {
        ...defaults,
        method: "GET",
        headers: { "X-Page": "0" },
        body: undefined,
      }
    );
    await screen.findByTestId("response-body");
  });

  it.each(["bearer", "oauth2", "openIdConnect"] as const)(
    "sends %s with both API keys and hides all credentials",
    async (type) => {
      const fetchMock = open({
        ...getEndpoint,
        authOptions: [
          [
            { id: "login", type },
            { id: "app", type: "apiKey", in: "header", name: "X-Key" },
            { id: "user", type: "apiKey", in: "query", name: "user key" },
          ],
        ],
      });
      screen
        .getAllByTestId("auth-input")
        .forEach((el, i) =>
          fireEvent.change(el, { target: { value: ["secretToken", "hidden", "abc+xyz"][i] } })
        );
      submit();
      expect(fetchMock).toHaveBeenCalledWith("https://api.test/v2/users/1?user%20key=abc%2Bxyz", {
        ...defaults,
        method: "GET",
        headers: { Authorization: "Bearer secretToken", "X-Key": "hidden" },
        body: undefined,
      });
      await screen.findByTestId("response-status");
      for (const language of ["cURL", "JavaScript", "Python", "Go", "Java", "C#"]) {
        fireEvent.click(screen.getByText(language));
        const preview = screen.getByTestId("code-samples");
        expect(preview).toHaveTextContent("Bearer YOUR_TOKEN");
        expect(preview).toHaveTextContent("user%20key=YOUR_API_KEY");
        expect(preview).not.toHaveTextContent(/secretToken|hidden|abc/);
      }
    }
  );

  it("shows one warning and both sample keys when two cookies are required", () => {
    open({
      ...getEndpoint,
      authOptions: [[
        { id: "session", type: "apiKey", in: "cookie", name: "session" },
        { id: "region", type: "apiKey", in: "cookie", name: "region" },
      ]],
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Cookie");
    expect(screen.getByTestId("send-request")).toBeDisabled();
    expect(screen.getByTestId("code-samples")).toHaveTextContent("session=YOUR_API_KEY; region=YOUR_API_KEY");
  });

  it("explains cookie restrictions and allows switching to Basic", async () => {
    const fetchMock = open({
      ...getEndpoint,
      authOptions: [
        [{ id: "browser", type: "apiKey", in: "cookie", name: "session" }],
        [{ id: "other", type: "basic" }],
      ],
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Cookie");
    expect(screen.getByTestId("send-request")).toBeDisabled();
    fill("Authentication", "1");
    fill("Username", "user");
    fill("Password", "pass");
    submit();
    expect(fetchMock).toHaveBeenCalledWith("https://api.test/v2/users/1", {
      ...defaults,
      method: "GET",
      headers: { Authorization: "Basic dXNlcjpwYXNz" },
      body: undefined,
    });
    await screen.findByTestId("response-body");
  });

  it("sends exactly the selected media type, letting the browser add multipart boundaries", async () => {
    const json = { title: "O'Reilly", active: false };
    const fetchMock = open({
      ...postEndpoint,
      requestBody: {
        required: true,
        contentType: "application/json",
        example: json,
        content: [
          { contentType: "application/json", example: json },
          { contentType: "text/plain", example: "a\nb" },
          { contentType: "application/x-www-form-urlencoded", example: { "a b": "c&d+" } },
          {
            contentType: "multipart/form-data",
            example: { name: "Book" },
            fields: [{ name: "file", required: true, file: true }],
          },
        ],
      },
    });
    const url = "https://api.test/v2/users";
    expect(screen.getByTestId("request-body")).toHaveValue(JSON.stringify(json, null, 2));
    fireEvent.change(screen.getByTestId("request-body"), { target: { value: "{" } });
    submit();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("valid JSON");
    fireEvent.change(screen.getByTestId("request-body"), { target: { value: JSON.stringify(json) } });
    expect(screen.queryByRole("alert")).toBeNull();
    for (const [type, body] of [
      ["application/json", JSON.stringify(json, null, 2)],
      ["text/plain", "a\nb"],
      ["application/x-www-form-urlencoded", "a+b=c%26d%2B"],
    ]) {
      fill("Content type", type);
      submit();
      expect(fetchMock).toHaveBeenLastCalledWith(url, {
        ...defaults,
        method: "POST",
        headers: { "Content-Type": type },
        body,
      });
      await screen.findByTestId("response-body");
    }
    fill("Content type", "multipart/form-data");
    const file = new File(["contents"], "readme.txt", { type: "text/plain" });
    await userEvent.upload(screen.getByLabelText(/file \(required\)/), file);
    submit();
    expect(fetchMock).toHaveBeenLastCalledWith(url, {
      ...defaults,
      method: "POST",
      headers: {},
      body: expect.any(FormData),
    });
    const form = fetchMock.mock.calls[3][1].body;
    expect(Array.from(form.keys())).toEqual(["file", "name"]);
    expect(form.get("file")).toBe(file);
    expect(form.get("name")).toBe("Book");
    await screen.findByTestId("response-body");
  });

  it("cancels pending requests and explains network failures", async () => {
    const fetchMock = open(getEndpoint);
    fetchMock.mockImplementationOnce(
      (_, init) =>
        new Promise((_, reject) => {
          init.signal.addEventListener("abort", () => reject(new Error("aborted")));
        })
    );
    submit();
    fireEvent.click(screen.getByText("Cancel"));
    expect(await screen.findByRole("alert")).toHaveTextContent("canceled");
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent(/CORS.*cURL/);
    expect(screen.getByRole("alert")).toHaveTextContent(/redirect/i);
  });
});
