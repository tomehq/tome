import {
  authChoices,
  buildRequest,
  editableParameters,
  contentKind,
  initialBody,
  initialParams,
  type AuthConfig,
  type AuthScheme,
  type Media,
  type Operation,
} from "../../components/src/api-request.js";
import { standardSamples } from "../../components/src/api-samples.js";
import { displaySchema, mediaExample } from "./openapi-example.js";
import SwaggerParser from "@apidevtools/swagger-parser";
import type { OpenAPIV3 } from "openapi-types";

// ── TYPES ───────────────────────────────────────────────

export interface ApiParameter {
  name: string;
  in: "query" | "path" | "header" | "cookie";
  description?: string;
  required: boolean;
  type: string;
  style?: string;
  explode?: boolean;
  schema?: unknown;
  example?: unknown;
}

export interface ApiRequestBody {
  description?: string;
  required: boolean;
  contentType: string;
  fields?: Media["fields"];
  content?: Media[];
  schema?: unknown;
  example?: unknown;
}

export interface ApiResponse {
  statusCode: string;
  description: string;
  contentType?: string;
  schema?: unknown;
}

export interface CodeSample {
  language: string;
  label: string;
  code: string;
}

export interface ApiEndpoint {
  method: "get" | "post" | "put" | "delete" | "patch" | "head" | "options";
  path: string;
  operationId?: string;
  summary?: string;
  description?: string;
  tags: string[];
  parameters: ApiParameter[];
  requestBody?: ApiRequestBody;
  responses: ApiResponse[];
  deprecated: boolean;
  security?: unknown[];
  authOptions?: AuthScheme[][];
  servers?: ApiManifest["servers"];
  codeSamples?: CodeSample[];
}

export interface ApiManifest {
  title: string;
  version: string;
  description?: string;
  servers: Array<{ url: string; description?: string }>;
  endpoints: ApiEndpoint[];
  tags: Array<{ name: string; description?: string }>;
}

// ── CODE SAMPLE GENERATION ─────────────────────────────

export function generateCodeSamples(
  endpoint: Operation & { baseUrl?: string; auth?: AuthConfig },
): CodeSample[] {
  const base = new URL(endpoint.baseUrl || "/", "https://api.example.com").href;
  const choices = authChoices(endpoint, endpoint.auth);
  const parameters = editableParameters(endpoint.parameters ?? [], choices);
  return standardSamples(
    buildRequest(
      { ...endpoint, parameters },
      base,
      initialParams(endpoint, true),
      endpoint.requestBody,
      initialBody(endpoint.requestBody),
      choices[0] ?? [],
    ),
  );
}

function servers(list?: OpenAPIV3.ServerObject[]) {
  return (list ?? []).map((server) => ({
    url: server.url.replace(/\{([^}]+)\}/g, (_, key) => server.variables?.[key]?.default ?? ""),
    description: server.description,
  }));
}

function schemeFor(
  id: string,
  scheme?: OpenAPIV3.SecuritySchemeObject | OpenAPIV3.ReferenceObject,
): AuthScheme {
  if (scheme && !("$ref" in scheme)) {
    if (scheme.type === "http") {
      const type = scheme.scheme.toLowerCase();
      if (type === "basic" || type === "bearer") return { id, type };
    } else if (scheme.type === "apiKey") {
      return { id, type: scheme.type, name: scheme.name, in: scheme.in as AuthScheme["in"] };
    } else if (scheme.type === "oauth2" || scheme.type === "openIdConnect") {
      return { id, type: scheme.type };
    }
  }
  return { id, type: "unsupported" };
}

// ── PARSER ──────────────────────────────────────────────

type Schema = OpenAPIV3.SchemaObject | OpenAPIV3.ReferenceObject;

function isSchemaObject(schema?: Schema): schema is OpenAPIV3.SchemaObject {
  return !!schema && typeof schema === "object" && !("$ref" in schema);
}

function isScalar(type?: string) {
  return type === "string" || type === "integer" || type === "number" || type === "boolean";
}

function schemaType(schema: OpenAPIV3.SchemaObject): string | undefined {
  if (!Array.isArray(schema.type)) return schema.type;
  const types = schema.type.filter((type) => type !== "null");
  return types.find(isScalar) ?? types[0];
}

function schemaParts(schema?: Schema): OpenAPIV3.SchemaObject[] {
  const parts = new Set<OpenAPIV3.SchemaObject>();
  function collect(part?: Schema) {
    if (!isSchemaObject(part) || parts.has(part)) return;
    parts.add(part);
    part.allOf?.forEach(collect);
    const choices = part.anyOf ?? part.oneOf;
    collect(choices?.find((choice) => isSchemaObject(choice) && schemaType(choice) !== "null"));
  }
  collect(schema);
  return [...parts];
}

function resolveSchemaType(schema?: Schema, seen = new Set<Schema>()): string {
  if (!schema || typeof schema !== "object" || seen.has(schema)) return "unknown";
  if ("$ref" in schema) return schema.$ref.split("/").pop() || "unknown";
  seen.add(schema);
  const parts = schemaParts(schema);
  for (const part of parts) {
    const choices = part.anyOf ?? part.oneOf;
    const scalar = choices?.filter(isSchemaObject).map(schemaType).find(isScalar);
    if (scalar) return scalar;
  }
  const part = parts.find((s) => schemaType(s) || s.properties);
  if (!part) return "unknown";
  const type = schemaType(part);
  if (type === "array" && "items" in part && part.items) {
    return `${resolveSchemaType(part.items, seen)}[]`;
  }
  return type ?? "object";
}

function extractParameters(
  params: (OpenAPIV3.ParameterObject | OpenAPIV3.ReferenceObject)[] | undefined
): ApiParameter[] {
  if (!params) return [];
  return params
    .filter((p): p is OpenAPIV3.ParameterObject => !("$ref" in p))
    .map((p) => {
      const schema = displaySchema(p.schema) as OpenAPIV3.SchemaObject | undefined;
      return {
        name: p.name,
        in: p.in as ApiParameter["in"],
        description: p.description,
        required: p.required ?? false,
        type: resolveSchemaType(p.schema),
        style: p.style,
        explode: p.explode,
        schema,
        example: p.required || p.in === "path" || p.examples
          ? mediaExample(p)
          : p.example ?? schema?.example ?? schema?.default,
      };
    });
}

function formFields(media: OpenAPIV3.MediaTypeObject, multipart: boolean) {
  const parts = schemaParts(media.schema);
  const required = new Set(parts.flatMap((part) => part.required ?? []));
  const fields = new Map(parts.flatMap((part) => Object.entries(part.properties ?? {})));
  return Array.from(fields).flatMap(([name, field]) => {
    const definitions = schemaParts(field);
    if (definitions.some((part) => part.readOnly)) return [];
    const array = definitions.find((part) => schemaType(part) === "array");
    const files = array && "items" in array ? schemaParts(array.items) : definitions;
    const file = multipart && files.some((part) => part.format === "binary" || "contentMediaType" in part);
    const encoding = media.encoding?.[name];
    return [
      {
        name,
        file,
        multiple: file && !!array,
        required: required.has(name),
        type: resolveSchemaType(array ?? field),
        style: encoding?.style,
        explode: encoding?.explode,
      },
    ];
  });
}

function extractRequestBody(
  body: OpenAPIV3.RequestBodyObject | OpenAPIV3.ReferenceObject | undefined
): ApiRequestBody | undefined {
  if (!body || "$ref" in body) return undefined;
  const content = Object.entries(body.content).map(([contentType, media]) => {
    const schema = displaySchema(media.schema);
    const kind = contentKind(contentType);
    const fields =
      kind === "form" || kind === "multipart" ? formFields(media, kind === "multipart") : undefined;
    return { contentType, schema, fields, example: mediaExample(media) };
  });
  const primary = content.find((m) => contentKind(m.contentType) !== "unsupported") ?? content[0];
  return {
    description: body.description,
    required: body.required ?? false,
    ...primary,
    content,
  };
}

function extractResponses(responses: OpenAPIV3.ResponsesObject | undefined): ApiResponse[] {
  if (!responses) return [];
  return Object.entries(responses)
    .filter(([, v]) => v && !("$ref" in v))
    .map(([code, response]) => {
      const res = response as OpenAPIV3.ResponseObject;
      const contentTypes = Object.keys(res.content || {});
      const contentType = contentTypes[0];
      const mediaType = contentType ? res.content?.[contentType] : undefined;
      return {
        statusCode: code,
        description: res.description || "",
        contentType,
        schema: displaySchema(mediaType?.schema),
      };
    });
}

const HTTP_METHODS = ["get", "post", "put", "delete", "patch", "head", "options"] as const;

export async function parseOpenApiSpec(
  specPath: string,
  config?: { baseUrl?: string; auth?: AuthConfig },
): Promise<ApiManifest> {
  const api = (await SwaggerParser.validate(specPath)) as OpenAPIV3.Document;

  const defaults = servers(api.servers);
  const endpoints: ApiEndpoint[] = [];

  for (const [path, pathItem] of Object.entries(api.paths || {})) {
    if (!pathItem) continue;
    const item = pathItem as OpenAPIV3.PathItemObject;

    for (const method of HTTP_METHODS) {
      const operation = item[method];
      if (!operation) continue;

      const label = `${method.toUpperCase()} ${path}`;
      let endpoint: ApiEndpoint;
      try {
        const params = extractParameters([...(item.parameters ?? []), ...(operation.parameters ?? [])]);
        const parameters = [...new Map(params.map((p) => [p.in + ":" + p.name, p])).values()];
        const choices = servers(operation.servers ?? item.servers);
        const security = operation.security ?? api.security;
        const authOptions = security?.map((requirement) =>
          Object.keys(requirement).map((id) => schemeFor(id, api.components?.securitySchemes?.[id])),
        );
        endpoint = {
          method,
          path,
          operationId: operation.operationId,
          summary: operation.summary,
          description: operation.description,
          tags: operation.tags || [],
          parameters,
          requestBody: extractRequestBody(operation.requestBody),
          responses: extractResponses(operation.responses),
          deprecated: operation.deprecated ?? false,
          security,
          authOptions,
          servers: choices.length ? choices : undefined,
        };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        console.warn(`[tome] Cannot parse ${label}: ${reason}`);
        continue;
      }

      try {
        const baseUrl = config?.baseUrl || endpoint.servers?.[0]?.url || defaults[0]?.url;
        endpoint.codeSamples = generateCodeSamples({ ...endpoint, baseUrl, auth: config?.auth });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        console.warn(`[tome] Cannot generate samples for ${label}: ${reason}`);
        endpoint.codeSamples = [];
      }
      endpoints.push(endpoint);
    }
  }

  return {
    title: api.info.title,
    version: api.info.version,
    description: api.info.description,
    servers: defaults,
    endpoints,
    tags: (api.tags || []).map((t) => ({
      name: t.name,
      description: t.description,
    })),
  };
}
