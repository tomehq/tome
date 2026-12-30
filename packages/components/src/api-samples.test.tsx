import { execFile, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { ApiPlayground } from "./ApiPlayground.js";
import type { ApiEndpoint } from "./api.js";
import { allSamples } from "./api-samples.js";

const endpoint: ApiEndpoint = {
  method: "post",
  path: "/items",
  tags: [],
  deprecated: false,
  responses: [],
  parameters: [
    {
      name: "filter",
      in: "query",
      type: "object",
      required: false,
      style: "deepObject",
      example: { status: "a&b" },
    },
    { name: "sort", in: "query", type: "object", required: false, example: { by: "id", limit: 3 } },
    {
      name: "range",
      in: "query",
      type: "object",
      required: false,
      explode: false,
      example: { start: "a,b", end: 5 },
    },
    { name: "X-Test", in: "header", type: "string", required: false, example: "It's great!" },
  ],
  requestBody: {
    required: true,
    contentType: "application/x-www-form-urlencoded",
    example: { tags: ["a", "b"] },
  },
};
const path = "/items?filter%5Bstatus%5D=a%26b&by=id&limit=3&range=start,a%2Cb,end,5";
const body = "tags=a&tags=b";
const customer: ApiEndpoint = {
  ...endpoint,
  parameters: [
    { name: "created", in: "query", style: "deepObject", type: "integer", required: false },
    { name: "X-Test", in: "header", type: "string", required: false, example: "It's great!" },
  ],
  requestBody: {
    required: true,
    contentType: "application/x-www-form-urlencoded",
    fields: [
      { name: "name", type: "string" },
      { name: "expand", type: "string[]" },
      { name: "address", type: "object" },
      { name: "items", type: "object[]" },
    ].map((field) => ({ ...field, style: "deepObject", file: false, required: false })),
    example: {
      name: "Jo Doe",
      expand: ["plan", "a&b"],
      address: { city: "New York", lines: ["1+2"] },
      items: [{ active: false, amount: 0 }],
    },
  },
};
const customerBody =
  "name=Jo+Doe&expand%5B0%5D=plan&expand%5B1%5D=a%26b" +
  "&address%5Bcity%5D=New+York&address%5Blines%5D%5B0%5D=1%2B2" +
  "&items%5B0%5D%5Bactive%5D=false&items%5B0%5D%5Bamount%5D=0";
const origin = "http://127.0.0.1";
const run = promisify(execFile);

function preview(language: string) {
  fireEvent.click(screen.getByText(language));
  return screen.getByTestId("code-samples").querySelector("code")!.textContent!;
}

describe("request samples", () => {
  it.each([
    ["Go", 'http.NewRequest("POST", ', 'strings.NewReader("tags=a&tags=b")', "client.Do(req)"],
    [
      "Java",
      "URI.create(",
      '.method("POST", HttpRequest.BodyPublishers.ofString("tags=a&tags=b"))',
      ".send(request,",
    ],
    ["C#", 'new HttpMethod("POST"), ', 'Encoding.UTF8.GetBytes("tags=a&tags=b")', "SendAsync(request)"],
    ["Python", "requests.post(", 'data="tags=a&tags=b".encode("utf-8")', "print(response."],
  ])("encodes objects and form arrays in %s", (label, method, payload, send) => {
    render(<ApiPlayground endpoint={endpoint} baseUrl={origin} />);
    const code = preview(label);
    for (const text of [method, JSON.stringify(origin + path), payload, "X-Test", "It's great!", send])
      expect(code).toContain(text);
  });

  it.each([
    ["simple", true, "x=a%2Cb,y=z"],
    ["label", false, ".x,a%2Cb,y,z"],
    ["label", true, ".x=a%2Cb.y=z"],
    ["matrix", false, ";id=x,a%2Cb,y,z"],
    ["matrix", true, ";x=a%2Cb;y=z"],
  ] as const)("serializes %s path objects with explode=%s", (style, explode, expected) => {
    const operation: ApiEndpoint = {
      ...endpoint,
      path: "/items/{id}",
      parameters: [
        {
          name: "id",
          in: "path",
          type: "object",
          required: true,
          style,
          explode,
          example: { x: "a,b", y: "z" },
        },
      ],
    };
    render(<ApiPlayground endpoint={operation} baseUrl={origin} />);
    expect(preview("JavaScript")).toContain(JSON.stringify(origin + "/items/" + expected));
  });

  it("prepares C# content headers for unsupported bodies without dereferencing null", () => {
    const samples = allSamples({
      method: "POST",
      url: origin,
      headers: { "Content-Type": "application/xml" },
    });
    const code = samples.find((s) => s.language === "csharp")!.code;
    expect(code).toContain("request.Content = new ByteArrayContent(Array.Empty<byte>());");
    expect(code).toContain(
      'request.Content.Headers.TryAddWithoutValidation("Content-Type", "application/xml")'
    );
  });

  it("quotes cURL URL, header and body as shell literals", () => {
    const [sample] = allSamples({
      method: "POST",
      url: origin,
      headers: { "X-Test": "It's great!" },
      body: "ok!",
    });
    expect(sample.code).toContain("'" + origin + "'");
    expect(sample.code).toContain("-H 'X-Test: It'\\''s great!'");
    expect(sample.code).toContain("-d 'ok!'");
  });

  it("reads only headers for HEAD", () => {
    const [curl, js] = allSamples({ method: "HEAD", url: origin, headers: {} });
    expect(curl.code).toContain("curl --head ");
    expect(js.code).toContain("response.headers");
    expect(js.code).not.toMatch(/response\.(json|text)\(/);
  });

  it("uses the same nested form data in all six samples", () => {
    render(<ApiPlayground endpoint={customer} baseUrl={origin} />);
    for (const tab of ["cURL", "JavaScript", "Go", "Java", "Python", "C#"]) {
      expect(preview(tab)).toContain(customerBody);
    }
  });

  const runtimes = [
    {
      label: "cURL",
      command: "sh",
      args: ["-c"],
      available: spawnSync("curl", ["--version"]).status === 0 && process.platform !== "win32",
    },
    { label: "JavaScript", command: process.execPath, args: ["--input-type=module", "-e"], available: true },
    {
      label: "Python",
      command: "python3",
      args: ["-c"],
      available: spawnSync("python3", ["-c", "import requests"]).status === 0,
    },
  ];
  for (const { label, command, args, available } of runtimes) {
    it.skipIf(!available).each([
      { style: "form", operation: endpoint, path, body },
      { style: "deepObject", operation: customer, path: "/items?created=1700000000", body: customerBody },
    ])("matches Send over loopback for " + label + " with $style", async ({ style, operation, path, body }) => {
      const received: unknown[] = [];
      const server = createServer(async (req, res) => {
        let data = "";
        for await (const part of req) data += part;
        received.push({
          method: req.method,
          path: req.url,
          custom: req.headers["x-test"],
          type: req.headers["content-type"],
          body: data,
        });
        res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      try {
        const baseUrl = origin + ":" + (server.address() as AddressInfo).port;
        render(<ApiPlayground endpoint={operation} baseUrl={baseUrl} />);
        fireEvent.click(screen.getByTestId("playground-toggle"));
        if (style === "deepObject") {
          fireEvent.change(screen.getByLabelText(/created/), { target: { value: "1700000000" } });
        }
        const code = preview(label);
        expect(code.match(/https?:\/\/[^/]+/g)).toEqual([baseUrl]);
        fireEvent.click(screen.getByTestId("send-request"));
        await screen.findByTestId("response-status");
        await run(command, [...args, code], {
          env: { ...process.env, NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1" },
        });
        const expected = {
          method: "POST",
          path,
          custom: "It's great!",
          type: operation.requestBody!.contentType,
          body,
        };
        expect(received).toEqual([expected, expected]);
      } finally {
        server.close();
        server.closeAllConnections();
      }
    });
  }
});
