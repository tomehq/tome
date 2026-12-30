import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { parseOpenApiSpec, generateCodeSamples } from "./openapi.js";
import * as examples from "./openapi-example.js";

const { displaySchema, exampleFromSchema } = examples;

// ── HELPERS ──────────────────────────────────────────────

function makeSpec(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    openapi: "3.0.0",
    info: { title: "Test API", version: "1.0.0", description: "A test API" },
    servers: [{ url: "https://api.example.com", description: "Production" }],
    tags: [{ name: "users", description: "User operations" }],
    paths: {
      "/users": {
        get: {
          operationId: "listUsers",
          summary: "List all users",
          tags: ["users"],
          parameters: [
            {
              name: "limit",
              in: "query",
              required: false,
              schema: { type: "integer" },
              description: "Max results",
            },
          ],
          responses: {
            "200": {
              description: "Success",
              content: {
                "application/json": {
                  schema: {
                    type: "array",
                    items: { type: "object" },
                  },
                },
              },
            },
          },
        },
        post: {
          operationId: "createUser",
          summary: "Create a user",
          tags: ["users"],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { name: { type: "string" } },
                },
              },
            },
          },
          responses: {
            "201": { description: "Created" },
            "400": { description: "Bad request" },
          },
        },
      },
      "/users/{id}": {
        get: {
          operationId: "getUser",
          summary: "Get user by ID",
          deprecated: true,
          tags: ["users"],
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
              description: "User ID",
            },
          ],
          responses: {
            "200": { description: "Success" },
            "404": { description: "Not found" },
          },
        },
      },
    },
    ...overrides,
  };
}

function writeSpec(dir: string, spec: Record<string, unknown>, filename = "spec.json"): string {
  const filePath = join(dir, filename);
  writeFileSync(filePath, JSON.stringify(spec, null, 2));
  return filePath;
}

// ── TESTS ───────────────────────────────────────────────

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "tome-openapi-test-"));
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

// ── Basic parsing ───────────────────────────────────────

describe("basic parsing", () => {
  it("parses a valid OpenAPI 3.0 spec from a JSON file", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    expect(manifest).toBeDefined();
    expect(manifest.title).toBe("Test API");
  });

  it("parses a valid OpenAPI 3.0 spec from a YAML file", async () => {
    const yamlContent = `openapi: "3.0.0"
info:
  title: YAML API
  version: "2.0.0"
  description: A YAML test API
servers:
  - url: https://yaml.example.com
    description: YAML Server
paths:
  /items:
    get:
      operationId: listItems
      summary: List items
      responses:
        "200":
          description: OK
`;
    const specPath = join(tmpDir, "spec.yaml");
    writeFileSync(specPath, yamlContent);
    const manifest = await parseOpenApiSpec(specPath);
    expect(manifest.title).toBe("YAML API");
    expect(manifest.version).toBe("2.0.0");
  });

  it("extracts API title and version", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    expect(manifest.title).toBe("Test API");
    expect(manifest.version).toBe("1.0.0");
    expect(manifest.description).toBe("A test API");
  });

  it("extracts server URLs", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    expect(manifest.servers).toHaveLength(1);
    expect(manifest.servers[0].url).toBe("https://api.example.com");
    expect(manifest.servers[0].description).toBe("Production");
  });
});

// ── Endpoint extraction ─────────────────────────────────

describe("endpoint extraction", () => {
  it("extracts GET endpoints with path and summary", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    const getUsers = manifest.endpoints.find(
      (e) => e.method === "get" && e.path === "/users",
    );
    expect(getUsers).toBeDefined();
    expect(getUsers!.summary).toBe("List all users");
    expect(getUsers!.path).toBe("/users");
  });

  it("extracts POST endpoints with request body", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    const postUsers = manifest.endpoints.find(
      (e) => e.method === "post" && e.path === "/users",
    );
    expect(postUsers).toBeDefined();
    expect(postUsers!.requestBody).toBeDefined();
    expect(postUsers!.requestBody!.required).toBe(true);
    expect(postUsers!.requestBody!.contentType).toBe("application/json");
  });

  it("extracts multiple methods on the same path", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    const usersEndpoints = manifest.endpoints.filter(
      (e) => e.path === "/users",
    );
    expect(usersEndpoints).toHaveLength(2);
    const methods = usersEndpoints.map((e) => e.method).sort();
    expect(methods).toEqual(["get", "post"]);
  });

  it("extracts operation IDs and tags", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    const getUsers = manifest.endpoints.find(
      (e) => e.operationId === "listUsers",
    );
    expect(getUsers).toBeDefined();
    expect(getUsers!.tags).toContain("users");

    // Also check tags at manifest level
    expect(manifest.tags).toHaveLength(1);
    expect(manifest.tags[0].name).toBe("users");
    expect(manifest.tags[0].description).toBe("User operations");
  });

  it("marks deprecated endpoints", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    const getUser = manifest.endpoints.find(
      (e) => e.operationId === "getUser",
    );
    expect(getUser).toBeDefined();
    expect(getUser!.deprecated).toBe(true);

    // Non-deprecated endpoints should be false
    const listUsers = manifest.endpoints.find(
      (e) => e.operationId === "listUsers",
    );
    expect(listUsers!.deprecated).toBe(false);
  });
});

// ── Parameter extraction ────────────────────────────────

describe("parameter extraction", () => {
  it("extracts path parameters with type", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    const getUser = manifest.endpoints.find(
      (e) => e.operationId === "getUser",
    );
    expect(getUser).toBeDefined();
    const idParam = getUser!.parameters.find((p) => p.name === "id");
    expect(idParam).toBeDefined();
    expect(idParam!.in).toBe("path");
    expect(idParam!.required).toBe(true);
    expect(idParam!.type).toBe("string");
    expect(idParam!.description).toBe("User ID");
  });

  it("extracts query parameters with required flag", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    const listUsers = manifest.endpoints.find(
      (e) => e.operationId === "listUsers",
    );
    expect(listUsers).toBeDefined();
    const limitParam = listUsers!.parameters.find(
      (p) => p.name === "limit",
    );
    expect(limitParam).toBeDefined();
    expect(limitParam!.in).toBe("query");
    expect(limitParam!.required).toBe(false);
    expect(limitParam!.type).toBe("integer");
    expect(limitParam!.description).toBe("Max results");
  });

  it("extracts header parameters", async () => {
    const spec = makeSpec({
      paths: {
        "/secure": {
          get: {
            operationId: "secureEndpoint",
            summary: "Secure endpoint",
            parameters: [
              {
                name: "X-Api-Key",
                in: "header",
                required: true,
                schema: { type: "string" },
                description: "API key",
              },
            ],
            responses: {
              "200": { description: "OK" },
            },
          },
        },
      },
    });
    const specPath = writeSpec(tmpDir, spec);
    const manifest = await parseOpenApiSpec(specPath);
    const endpoint = manifest.endpoints.find(
      (e) => e.operationId === "secureEndpoint",
    );
    expect(endpoint).toBeDefined();
    const headerParam = endpoint!.parameters.find(
      (p) => p.name === "X-Api-Key",
    );
    expect(headerParam).toBeDefined();
    expect(headerParam!.in).toBe("header");
    expect(headerParam!.required).toBe(true);
    expect(headerParam!.type).toBe("string");
  });
});

// ── Request/response bodies ─────────────────────────────

describe("request/response bodies", () => {
  it("extracts request body schema and content type", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    const createUser = manifest.endpoints.find(
      (e) => e.operationId === "createUser",
    );
    expect(createUser).toBeDefined();
    expect(createUser!.requestBody).toBeDefined();
    expect(createUser!.requestBody!.contentType).toBe("application/json");
    expect(createUser!.requestBody!.required).toBe(true);
    expect(createUser!.requestBody!.schema).toBeDefined();
    const schema = createUser!.requestBody!.schema as Record<string, unknown>;
    expect(schema.type).toBe("object");
  });

  it("extracts response status codes and descriptions", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    const getUser = manifest.endpoints.find(
      (e) => e.operationId === "getUser",
    );
    expect(getUser).toBeDefined();
    expect(getUser!.responses).toHaveLength(2);
    const r200 = getUser!.responses.find((r) => r.statusCode === "200");
    const r404 = getUser!.responses.find((r) => r.statusCode === "404");
    expect(r200).toBeDefined();
    expect(r200!.description).toBe("Success");
    expect(r404).toBeDefined();
    expect(r404!.description).toBe("Not found");
  });

  it("handles multiple response types", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    const createUser = manifest.endpoints.find(
      (e) => e.operationId === "createUser",
    );
    expect(createUser).toBeDefined();
    expect(createUser!.responses).toHaveLength(2);

    const statusCodes = createUser!.responses
      .map((r) => r.statusCode)
      .sort();
    expect(statusCodes).toEqual(["201", "400"]);
  });

  it("extracts response content type and schema", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    const listUsers = manifest.endpoints.find(
      (e) => e.operationId === "listUsers",
    );
    expect(listUsers).toBeDefined();
    const r200 = listUsers!.responses.find((r) => r.statusCode === "200");
    expect(r200).toBeDefined();
    expect(r200!.contentType).toBe("application/json");
    expect(r200!.schema).toBeDefined();
    const schema = r200!.schema as Record<string, unknown>;
    expect(schema.type).toBe("array");
  });
});

// ── Error handling ──────────────────────────────────────

describe("error handling", () => {
  it("throws on invalid/malformed spec", async () => {
    const specPath = join(tmpDir, "invalid.json");
    writeFileSync(specPath, JSON.stringify({ invalid: true }));
    await expect(parseOpenApiSpec(specPath)).rejects.toThrow();
  });

  it("throws on missing file", async () => {
    const specPath = join(tmpDir, "nonexistent.json");
    await expect(parseOpenApiSpec(specPath)).rejects.toThrow();
  });
});

// ── Edge cases ──────────────────────────────────────────

describe("edge cases", () => {
  it("handles spec with no paths", async () => {
    const spec = makeSpec({ paths: {} });
    const specPath = writeSpec(tmpDir, spec);
    const manifest = await parseOpenApiSpec(specPath);
    expect(manifest.endpoints).toEqual([]);
  });

  it("handles spec with no servers", async () => {
    const spec = makeSpec();
    delete (spec as Record<string, unknown>).servers;
    const specPath = writeSpec(tmpDir, spec);
    const manifest = await parseOpenApiSpec(specPath);
    expect(manifest.servers).toEqual([]);
  });

  it("handles spec with no tags", async () => {
    const spec = makeSpec();
    delete (spec as Record<string, unknown>).tags;
    const specPath = writeSpec(tmpDir, spec);
    const manifest = await parseOpenApiSpec(specPath);
    expect(manifest.tags).toEqual([]);
  });

  it("handles array schema types", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    const listUsers = manifest.endpoints.find(
      (e) => e.operationId === "listUsers",
    );
    const r200 = listUsers!.responses.find((r) => r.statusCode === "200");
    const schema = r200!.schema as Record<string, unknown>;
    expect(schema.type).toBe("array");
  });
});

// ── Code sample generation ─────────────────────────────

describe("generateCodeSamples", () => {
  it("generates curl for GET without body", () => {
    const samples = generateCodeSamples({
      method: "get",
      path: "/users",
      baseUrl: "https://api.example.com",
    });
    const curl = samples.find((s) => s.language === "curl")!;
    expect(curl.code).toContain("curl -X GET 'https://api.example.com/users'");
    expect(curl.code).not.toContain("-d");
  });

  it("generates curl for POST with JSON body", () => {
    const samples = generateCodeSamples({
      method: "post",
      path: "/users",
      baseUrl: "https://api.example.com",
      requestBody: {
        contentType: "application/json",
        example: { name: "Alice", email: "alice@test.com" },
      },
    });
    const curl = samples.find((s) => s.language === "curl")!;
    expect(curl.code).toContain('curl -X POST');
    expect(curl.code).toContain("-H 'Content-Type: application/json'");
    expect(curl.code).toContain("--data-raw '" + JSON.stringify({ name: "Alice", email: "alice@test.com" }, null, 2) + "'");
  });

  it("generates JavaScript fetch code", () => {
    const samples = generateCodeSamples({
      method: "get",
      path: "/items",
      baseUrl: "https://api.example.com",
    });
    const js = samples.find((s) => s.language === "javascript")!;
    expect(js.label).toBe("JavaScript");
    expect(js.code).toContain('await fetch("https://api.example.com/items"');
    expect(js.code).toContain('method: "GET"');
    expect(js.code).toContain("await response.json()");
  });

  it("generates Python requests code", () => {
    const samples = generateCodeSamples({
      method: "get",
      path: "/items",
      baseUrl: "https://api.example.com",
    });
    const py = samples.find((s) => s.language === "python")!;
    expect(py.label).toBe("Python");
    expect(py.code).toContain("import requests");
    expect(py.code).toContain("requests.get(");
    expect(py.code).toContain("response.json()");
  });

  it("generates Go net/http code", () => {
    const samples = generateCodeSamples({
      method: "get",
      path: "/items",
      baseUrl: "https://api.example.com",
    });
    const go = samples.find((s) => s.language === "go")!;
    expect(go.label).toBe("Go");
    expect(go.code).toContain('http.NewRequest("GET"');
    expect(go.code).toContain("client.Do(req)");
    expect(go.code).toContain("defer resp.Body.Close()");
  });

  it("includes auth header when auth is configured (bearer)", () => {
    const samples = generateCodeSamples({
      method: "get",
      path: "/secure",
      baseUrl: "https://api.example.com",
      auth: { type: "bearer" },
    });

    const curl = samples.find((s) => s.language === "curl")!;
    expect(curl.code).toContain("-H 'Authorization: Bearer YOUR_TOKEN'");

    const js = samples.find((s) => s.language === "javascript")!;
    expect(js.code).toContain('"Authorization": "Bearer YOUR_TOKEN"');

    const py = samples.find((s) => s.language === "python")!;
    expect(py.code).toContain('"Authorization": "Bearer YOUR_TOKEN"');

    const go = samples.find((s) => s.language === "go")!;
    expect(go.code).toContain('req.Header.Set("Authorization", "Bearer YOUR_TOKEN")');
  });

  it("includes custom auth header when specified", () => {
    const samples = generateCodeSamples({
      method: "get",
      path: "/secure",
      baseUrl: "https://api.example.com",
      auth: { type: "apiKey", header: "X-Custom-Key" },
    });
    const curl = samples.find((s) => s.language === "curl")!;
    expect(curl.code).toContain("-H 'X-Custom-Key: YOUR_API_KEY'");
  });

  it("substitutes path parameters with example values", () => {
    const samples = generateCodeSamples({
      method: "get",
      path: "/users/{id}/posts/{postId}",
      baseUrl: "https://api.example.com",
      parameters: [
        { name: "id", in: "path", example: "abc-123" },
        { name: "postId", in: "path", example: 42 },
      ],
    });
    const curl = samples.find((s) => s.language === "curl")!;
    expect(curl.code).toContain("https://api.example.com/users/abc-123/posts/42");
    expect(curl.code).not.toContain("{id}");
    expect(curl.code).not.toContain("{postId}");
  });

  it("keeps path param placeholder when no example is provided", () => {
    const samples = generateCodeSamples({
      method: "get",
      path: "/users/{id}",
      baseUrl: "https://api.example.com",
      parameters: [{ name: "id", in: "path" }],
    });
    const curl = samples.find((s) => s.language === "curl")!;
    expect(curl.code).toContain("/users/{id}");
  });

  it("includes query parameters in URL", () => {
    const samples = generateCodeSamples({
      method: "get",
      path: "/users",
      baseUrl: "https://api.example.com",
      parameters: [
        { name: "limit", in: "query", example: 10 },
        { name: "offset", in: "query", example: 0 },
      ],
    });
    const curl = samples.find((s) => s.language === "curl")!;
    expect(curl.code).toContain("limit=10");
    expect(curl.code).toContain("offset=0");
  });

  it("does not include body for GET even if requestBody specified", () => {
    const samples = generateCodeSamples({
      method: "get",
      path: "/search",
      baseUrl: "https://api.example.com",
      requestBody: {
        contentType: "application/json",
        example: { q: "test" },
      },
    });
    const curl = samples.find((s) => s.language === "curl")!;
    expect(curl.code).not.toContain("-d");
    expect(curl.code).not.toContain("Content-Type");
  });

  it("returns all four language samples", () => {
    const samples = generateCodeSamples({
      method: "get",
      path: "/test",
    });
    expect(samples).toHaveLength(4);
    expect(samples.map((s) => s.language)).toEqual(["curl", "javascript", "python", "go"]);
  });
});

// ── Code samples in parsed endpoint data ────────────────

describe("code samples in parsed endpoints", () => {
  it("includes codeSamples array on each parsed endpoint", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    for (const ep of manifest.endpoints) {
      expect(ep.codeSamples).toBeDefined();
      expect(Array.isArray(ep.codeSamples)).toBe(true);
      expect(ep.codeSamples!.length).toBe(4);
      const languages = ep.codeSamples!.map((s) => s.language);
      expect(languages).toEqual(["curl", "javascript", "python", "go"]);
    }
  });

  it("uses server URL as baseUrl in code samples", async () => {
    const specPath = writeSpec(tmpDir, makeSpec());
    const manifest = await parseOpenApiSpec(specPath);
    const listUsers = manifest.endpoints.find((e) => e.operationId === "listUsers")!;
    const curl = listUsers.codeSamples!.find((s) => s.language === "curl")!;
    expect(curl.code).toContain("https://api.example.com/users");
  });

  it("extracts parameter examples for code sample URL substitution", async () => {
    const spec = makeSpec({
      paths: {
        "/items/{itemId}": {
          get: {
            operationId: "getItem",
            summary: "Get item",
            parameters: [
              {
                name: "itemId",
                in: "path",
                required: true,
                schema: { type: "string" },
                example: "item-42",
              },
            ],
            responses: { "200": { description: "OK" } },
          },
        },
      },
    });
    const specPath = writeSpec(tmpDir, spec);
    const manifest = await parseOpenApiSpec(specPath);
    const ep = manifest.endpoints[0];
    const curl = ep.codeSamples!.find((s) => s.language === "curl")!;
    expect(curl.code).toContain("/items/item-42");
  });
});

describe("playground metadata", () => {
  it("spends the display budget only on nested values and keeps shortened field types", () => {
    const country = { type: "string", description: "Country code" };
    const fields = { city: country, country, line1: country, line2: country, state: country };
    const address = {
      anyOf: [{ properties: fields, title: "Address", type: "object" }, { type: "string" }],
      description: "Postal address",
    };
    const schema = {
      properties: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [i, address])),
      title: "Customer",
      type: "object",
    };
    expect(displaySchema(schema)).toEqual(schema);

    const wide = { properties: Object.fromEntries(Array.from({ length: 1100 }, (_, i) => [i, country])) };
    expect(displaySchema(wide)).toMatchObject({ properties: { 1099: { type: "string" } } });

    const node = { type: "object", properties: {} };
    node.properties = { child: node };
    expect(displaySchema(node)).toEqual({ type: "object", properties: { child: { type: "object" } } });
  });

  it("keeps OpenAPI 3.1 boolean schemas in parameters, forms and responses", async () => {
    const schema = { type: "object", properties: { meta: true, forbidden: false, name: { type: "string" } } };
    const parameters = [
      { name: "filter", in: "query", schema },
      { name: "any", in: "query", schema: true },
      { name: "choice", in: "query", schema: { anyOf: [false, true, { type: "number" }] } },
    ];
    const requestBody = { content: { "application/x-www-form-urlencoded": { schema } } };
    const reply = { description: "OK", content: { "application/json": { schema: false } } };
    const spec = makeSpec({
      openapi: "3.1.0",
      paths: { "/items": { post: { parameters, requestBody, responses: { 200: reply } } } },
    });
    const [endpoint] = (await parseOpenApiSpec(writeSpec(tmpDir, spec))).endpoints;
    expect(endpoint.parameters).toMatchObject([
      { schema, type: "object" }, { schema: true, type: "unknown" }, { type: "number" },
    ]);
    expect(endpoint.requestBody).toMatchObject({ schema, example: { name: "string" } });
    expect(endpoint.responses[0].schema).toBe(false);
    expect(endpoint.codeSamples).toHaveLength(4);
  });

  it.each(["parameter", "body", "response"])("isolates a failure while parsing a %s", async (part) => {
    const schema = { type: "string" };
    const content = { "application/json": { schema } };
    const post = {
      parameters: part === "parameter" ? [{ name: "q", in: "query", schema }] : [],
      requestBody: part === "body" ? { content } : undefined,
      responses: { 200: { description: "OK", content } },
    };
    const file = writeSpec(tmpDir, makeSpec({
      paths: { "/bad": { post }, "/good": { get: { responses } } },
    }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const display = vi.spyOn(examples, "displaySchema").mockImplementationOnce(() => {
      throw new Error("Cannot read schema");
    });
    try {
      const { endpoints } = await parseOpenApiSpec(file);
      expect(endpoints.map((endpoint) => endpoint.path)).toEqual(["/good"]);
      expect(endpoints[0].codeSamples).toHaveLength(4);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("POST /bad: Cannot read schema"));
    } finally {
      display.mockRestore();
      warn.mockRestore();
    }
  });

  it.each(["oneOf", "anyOf"])("accepts a timestamp or range for a %s filter", async (choice) => {
    const schema = { [choice]: [{ type: "object" }, { type: "integer" }] };
    const parameters = [{ name: "created", in: "query", style: "deepObject", schema, example: 1700000000 }];
    const spec = makeSpec({ paths: { "/items": { get: { parameters, responses } } } });
    const [endpoint] = (await parseOpenApiSpec(writeSpec(tmpDir, spec))).endpoints;
    expect(endpoint.parameters[0].type).toBe("integer");
    expect(endpoint.codeSamples![0].code).toContain("?created=1700000000");
    endpoint.parameters[0].example = { gt: 1700000000 };
    expect(generateCodeSamples(endpoint)[0].code).toContain("?created%5Bgt%5D=1700000000");
  });

  it("keeps fractional bounds for numbers", () => {
    expect(exampleFromSchema({ type: "number", maximum: 0.5 })).toBe(0.5);
    expect(exampleFromSchema({ type: "integer", minimum: 0.5 })).toBe(1);
    expect(exampleFromSchema({ type: "number", minimum: 0.3, multipleOf: 0.25 })).toBe(0.5);
  });

  it("keeps enum values and nullable types at the display depth limit", () => {
    const country = { type: ["string", "null"], enum: ["US", "FR", null] };
    const address = { properties: { country } };
    const customer = { properties: { address } };
    const orders = { type: "array", items: { properties: { customer } } };
    expect(displaySchema(orders)).toEqual(orders);
  });

  it("shares the display budget across all 25 linked fields", () => {
    const fields = Array.from({ length: 25 }, (_, i) => "field" + i);
    const object = (child: unknown) => ({
      type: "object",
      properties: Object.fromEntries(fields.map((key) => [key, child])),
    });
    const schema = object(object(object(object({ type: "string" }))));
    const displayed = displaySchema(schema);
    expect(displayed).toMatchObject(object({ type: "object" }));
    expect(JSON.stringify(displayed).match(/"type"/g)!.length).toBeLessThanOrEqual(1000);
  });

  it.each([2, 3])("reads file fields through %i levels of allOf and cyclic references", async (depth) => {
    const binary = { type: "string", format: "binary" };
    const ref = { $ref: "#/components/schemas/Upload" };
    let schema: object = {
      type: "object",
      properties: {
        photo: { allOf: [binary] },
        files: { type: "array", items: { allOf: [binary] } },
      },
    };
    for (let i = 1; i < depth; i++) schema = { allOf: [schema] };
    const requestBody = { content: { "multipart/form-data": { schema: ref } } };
    const spec = makeSpec({
      components: { schemas: { Upload: { allOf: [schema, ref] } } },
      paths: { "/files": { post: { responses, requestBody } }, "/other": { get: { responses } } },
    });
    const { endpoints } = await parseOpenApiSpec(writeSpec(tmpDir, spec));
    expect(endpoints).toHaveLength(2);
    expect(endpoints[0].requestBody?.fields).toMatchObject([
      { name: "photo", file: true },
      { name: "files", file: true, multiple: true },
    ]);
    expect(endpoints[1].codeSamples).toHaveLength(4);
  });

  it("uses the non-null OpenAPI 3.1 choice for files and lists", async () => {
    const binary = { type: "string", format: "binary" };
    const optionalList = { anyOf: [{ type: "null" }, { type: "array", items: { type: "string" } }] };
    const schema = {
      type: "object",
      properties: {
        photo: { anyOf: [binary, { type: "null" }] },
        files: { type: ["array", "null"], items: binary },
        labels: optionalList,
      },
    };
    const requestBody = { content: { "multipart/form-data": { schema, example: { labels: ["a", "b"] } } } };
    const parameters = [{ name: "tags", in: "query", schema: optionalList }];
    const spec = makeSpec({
      openapi: "3.1.0",
      paths: { "/files": { post: { responses, requestBody, parameters } } },
    });
    const [endpoint] = (await parseOpenApiSpec(writeSpec(tmpDir, spec))).endpoints;
    expect(endpoint.parameters[0].type).toBe("string[]");
    expect(endpoint.requestBody?.fields).toMatchObject([
      { name: "photo", file: true },
      { name: "files", file: true, multiple: true },
      { name: "labels", type: "string[]" },
    ]);
    expect(endpoint.codeSamples![0].code).toContain("labels=a");
    expect(endpoint.codeSamples![0].code).toContain("labels=b");
  });

  it("applies form encoding to list samples", async () => {
    const media = {
      schema: { type: "object", properties: { tags: { type: "array", items: { type: "string" } } } },
      encoding: { tags: { style: "pipeDelimited", explode: false } },
      example: { tags: ["a", "b"] },
    };
    const requestBody = { content: { "application/x-www-form-urlencoded": media } };
    const spec = makeSpec({ paths: { "/search": { post: { responses, requestBody } } } });
    const [endpoint] = (await parseOpenApiSpec(writeSpec(tmpDir, spec))).endpoints;
    expect(endpoint.requestBody?.fields).toMatchObject([{ style: "pipeDelimited", explode: false }]);
    expect(endpoint.codeSamples![0].code).toContain("tags=a%7Cb");
  });

  it("includes both cookie keys in the same header", () => {
    const samples = generateCodeSamples({
      method: "get", path: "/me",
      authOptions: [[
        { id: "a", type: "apiKey", name: "first", in: "cookie" },
        { id: "b", type: "apiKey", name: "second", in: "cookie" },
      ]],
    });
    for (const sample of samples) expect(sample.code).toContain("first=YOUR_API_KEY; second=YOUR_API_KEY");
  });

  it.each([{}, { required: true }, { default: "ready" }])(
    "normalizes nullable parameters %o",
    async (options) => {
      const spec = makeSpec({
        openapi: "3.1.0",
        paths: {
          "/health": {
            get: {
              responses,
              parameters: [
                {
                  name: "status",
                  in: "query",
                  required: "required" in options,
                  schema: {
                    type: ["string", "null"],
                    default: "default" in options ? options.default : undefined,
                  },
                },
              ],
            },
          },
        },
      });
      const [endpoint] = (await parseOpenApiSpec(writeSpec(tmpDir, spec))).endpoints;
      expect(endpoint.parameters[0].type).toBe("string");
      const edited = generateCodeSamples({
        ...endpoint,
        parameters: [{ ...endpoint.parameters[0], example: "ready" }],
      });
      expect(edited[0].code).toContain("/health?status=ready");
      expect(endpoint.codeSamples).toHaveLength(4);
    }
  );

  it.each([
    { servers: [{ url: "wss://127.0.0.1" }] },
    {
      parameters: [
        { name: "tags", in: "query", example: "[a,b]", schema: { type: "array", items: { type: "string" } } },
      ],
    },
  ])("isolates invalid samples for %o", async (bad) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const file = writeSpec(
        tmpDir,
        makeSpec({
          paths: {
            "/bad": { post: { ...bad, responses } },
            "/good": { get: { responses } },
          },
        })
      );
      const [first, second] = (await parseOpenApiSpec(file)).endpoints;
      expect(first.codeSamples).toEqual([]);
      expect(second.codeSamples).toHaveLength(4);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("POST /bad"));
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps all linked fields and bounds the serialized schema", async () => {
    const schemas = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [
        "S" + i,
        {
          type: "object",
          properties: Object.fromEntries(
            [1, 2, 3].map((n) => [
              "child" + n,
              {
                $ref: "#/components/schemas/S" + ((i + n) % 12),
              },
            ])
          ),
        },
      ])
    );
    const spec = makeSpec({
      components: { schemas },
      paths: {
        "/tree": {
          post: {
            requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/S0" } } } },
            responses: {
              200: {
                description: "OK",
                content: {
                  "application/json": { schema: { $ref: "#/components/schemas/S0" } },
                },
              },
            },
          },
        },
      },
    });
    const [endpoint] = (await parseOpenApiSpec(writeSpec(tmpDir, spec))).endpoints;
    const schema = endpoint.responses[0].schema;
    expect(schema).toMatchObject({
      properties: {
        child1: { type: "object" },
        child2: { type: "object" },
        child3: { type: "object" },
      },
    });
    expect(JSON.stringify(schema).length).toBeLessThan(10000);
    expect(Object.keys(endpoint.requestBody!.example!)).toEqual(["child1", "child2", "child3"]);
  });

  it("recognizes multipart file arrays, allOf and 3.1 contentMediaType", async () => {
    const binary = { type: "string", format: "binary" };
    const schema = {
      allOf: [
        {
          type: "object",
          required: ["files"],
          properties: {
            files: { type: "array", items: binary },
            photo: { allOf: [binary] },
            report: { type: "string", contentMediaType: "application/pdf" },
          },
        },
      ],
    };
    const spec = makeSpec({
      openapi: "3.1.0",
      paths: {
        "/files": { post: { responses, requestBody: { content: { "multipart/form-data": { schema } } } } },
      },
    });
    const [endpoint] = (await parseOpenApiSpec(writeSpec(tmpDir, spec))).endpoints;
    expect(endpoint.requestBody?.content?.[0].fields).toMatchObject([
      { name: "files", file: true, multiple: true, required: true },
      { name: "photo", file: true },
      { name: "report", file: true },
    ]);
  });

  it.each(["application/xml", "application/octet-stream", "*/*"])(
    "keeps bodyless samples for %s",
    async (contentType) => {
      const spec = makeSpec({
        paths: {
          "/raw": {
            post: {
              responses,
              requestBody: {
                content: { [contentType]: { example: "omit me" } },
              },
            },
          },
        },
      });
      const [endpoint] = (await parseOpenApiSpec(writeSpec(tmpDir, spec))).endpoints;
      expect(endpoint.codeSamples).toHaveLength(4);
      for (const sample of endpoint.codeSamples!) {
        expect(sample.code).toContain("/raw");
        expect(sample.code).toContain(contentType);
        expect(sample.code).not.toContain("omit me");
      }
    }
  );
  const responses = { "200": { description: "OK" } };
  it("expands server defaults, honors operation overrides, and preserves AND/OR and public security", async () => {
    const file = writeSpec(
      tmpDir,
      makeSpec({
        servers: [
          { url: "https://{host}/v2", variables: { host: { default: "api.test" } } },
          { url: "/staging" },
        ],
        components: {
          securitySchemes: {
            login: { type: "http", scheme: "basic" },
            token: { type: "http", scheme: "bearer" },
            key: { type: "apiKey", in: "query", name: "client key" },
            cookie: { type: "apiKey", in: "cookie", name: "session" },
            openid: { type: "openIdConnect", openIdConnectUrl: "https://auth.test/config" },
            oauth: {
              type: "oauth2",
              flows: { clientCredentials: { tokenUrl: "https://auth.test/token", scopes: {} } },
            },
          },
        },
        security: [{ token: [], key: [] }, { login: [] }, { cookie: [] }, { openid: [] }, { oauth: [] }, {}],
        paths: {
          "/orders": {
            get: { responses },
            post: { servers: [{ url: "https://write.test/v1/" }], security: [], responses },
          },
        },
      }),
    );
    const parsed = await parseOpenApiSpec(file);
    expect(parsed.servers.map((s) => s.url)).toEqual(["https://api.test/v2", "/staging"]);
    const [get, post] = parsed.endpoints;
    expect(get.authOptions).toEqual([
      [
        { id: "token", type: "bearer" },
        { id: "key", type: "apiKey", in: "query", name: "client key" },
      ],
      [{ id: "login", type: "basic" }],
      [{ id: "cookie", type: "apiKey", in: "cookie", name: "session" }],
      [{ id: "openid", type: "openIdConnect" }],
      [{ id: "oauth", type: "oauth2" }],
      [],
    ]);
    for (const sample of get.codeSamples!) {
      expect(sample.code).toContain("https://api.test/v2/orders?client%20key=YOUR_API_KEY");
      expect(sample.code).toContain("Bearer YOUR_TOKEN");
    }
    expect(post.authOptions).toEqual([]);
    expect(post.codeSamples![0].code).toContain("https://write.test/v1/orders");
    const override = await parseOpenApiSpec(file, { baseUrl: "https://override.test/prefix/" });
    for (const endpoint of override.endpoints)
      expect(endpoint.codeSamples![0].code).toContain("https://override.test/prefix/orders");
  });

  it("uses named examples and builds JSON from shared recursive schemas without serializing cycles", async () => {
    const ref = { $ref: "#/components/schemas/Item" };
    const item = {
      type: "object",
      required: ["email", "state"],
      properties: {
        email: { type: "string", format: "email" },
        state: { type: "string", enum: ["new", "old"] },
        created: { type: "string", readOnly: true },
        child: ref,
        details: {
          oneOf: [
            { type: "object", properties: { active: { type: "boolean", default: false } } },
            { type: "number" },
          ],
        },
      },
    };
    const file = writeSpec(
      tmpDir,
      makeSpec({
        components: { schemas: { Item: item } },
        paths: {
          "/orders": {
            post: {
              requestBody: {
                content: {
                  "application/json": {
                    schema: {
                      allOf: [
                        { type: "object", properties: { items: { type: "array", items: ref } } },
                        { type: "object", properties: { count: { type: "integer", minimum: 2 } } },
                      ],
                    },
                  },
                  "text/plain": { examples: { first: { value: "hello" } } },
                  "application/problem+json": { example: false, schema: { type: "boolean", default: true } },
                },
              },
              responses: { "200": { description: "OK", content: { "application/json": { schema: ref } } } },
            },
          },
        },
      }),
    );
    const parsed = await parseOpenApiSpec(file);
    expect(() => JSON.stringify(parsed)).not.toThrow();
    const body = parsed.endpoints[0].requestBody!;
    expect(body.example).toEqual({
      items: [{ email: "reader@example.com", state: "new", details: { active: false } }],
      count: 2,
    });
    expect(body.content![1].example).toBe("hello");
    expect(body.content![2].example).toBe(false);
  });
});
