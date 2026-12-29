export type AuthScheme = {
  id: string;
  type: "basic" | "bearer" | "apiKey" | "oauth2" | "openIdConnect" | "unsupported";
  name?: string;
  in?: "header" | "query" | "cookie";
};

export type AuthConfig = { type?: string; header?: string };
export type Credentials = Map<string, { username?: string; secret: string }>;

export interface Parameter {
  name: string;
  in: string;
  type?: string;
  example?: unknown;
  required?: boolean;
  style?: string;
  explode?: boolean;
}

export interface Media {
  contentType?: string;
  example?: unknown;
  fields?: Array<{
    name: string;
    file: boolean;
    required: boolean;
    multiple?: boolean;
    type?: string;
    style?: string;
    explode?: boolean;
  }>;
}

export interface Operation {
  method: string;
  path: string;
  parameters?: Parameter[];
  requestBody?: Media;
  authOptions?: AuthScheme[][];
}

export function authChoices(endpoint: Operation, auth?: AuthConfig): AuthScheme[][] {
  if (endpoint.authOptions) return endpoint.authOptions;
  if (!auth?.type) return [];
  const type = auth.type === "apiKey" ? "apiKey" : auth.type === "oauth2" ? "oauth2" : "bearer";
  return [[{ id: type, type, name: auth.header, in: "header" }]];
}

// Keep security fields out of editable parameters and of the public preview.
export function editableParameters<T extends Parameter>(parameters: T[], options: AuthScheme[][]) {
  const auth = options.flat();
  return parameters.filter((p) => {
    if (p.in === "cookie") return false;
    if (p.in === "header" && /^(authorization|content-type|cookie)$/i.test(p.name)) return false;
    return !auth.some((s) => {
      if ((s.in ?? "header") !== p.in) return false;
      const name = s.name || (s.type === "apiKey" ? "X-API-Key" : "Authorization");
      return p.in === "header" ? name.toLowerCase() === p.name.toLowerCase() : name === p.name;
    });
  });
}

export function paramKey(p: Parameter) {
  return p.in + ":" + p.name;
}

function asText(value: unknown): string {
  if (value === undefined) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function initialParams(endpoint: Operation, placeholders = false) {
  return Object.fromEntries(
    (endpoint.parameters ?? []).map((p) => [
      paramKey(p),
      p.example === undefined && !placeholders && (p.in === "path" || p.required) ? "1" : asText(p.example),
    ])
  );
}

export function contentKind(contentType = "application/json") {
  const mime = contentType.split(";")[0].trim().toLowerCase();
  if (mime.endsWith("/json") || mime.endsWith("+json")) return "json";
  if (mime === "application/x-www-form-urlencoded") return "form";
  if (mime === "multipart/form-data") return "multipart";
  if (mime === "text/plain") return "text";
  return "unsupported";
}

export function initialBody(media?: Media) {
  const example = media?.example;
  const kind = contentKind(media?.contentType);
  if (kind !== "form" && kind !== "multipart")
    return {
      text: kind === "json" ? JSON.stringify(example === undefined ? {} : example, null, 2) : asText(example),
      fields: [],
    };
  const fields = new Map((media?.fields ?? []).map((field) => [field.name, field]));
  const values = new Map(example && typeof example === "object" ? Object.entries(example) : []);
  for (const name of values.keys()) {
    if (!fields.has(name)) fields.set(name, { name, file: false, required: false });
  }
  return {
    text: "",
    fields: [...fields.values()].map((field) => ({
      ...field,
      type: field.type ?? (Array.isArray(values.get(field.name)) ? "array" : undefined),
      value: field.file ? "" : asText(values.get(field.name)),
    })),
  };
}

export interface RequestData {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  parts?: Array<{ name: string; value: string; file: boolean }>;
}

function encode(value: string) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => "%" + ch.charCodeAt(0).toString(16).toUpperCase()
  );
}

function arrayValues(value: string) {
  if (value.trimStart().startsWith("[")) {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map(asText);
  }
  return value.split(",").map((v) => v.trim());
}

function parseObject(value: string): Record<string, unknown> {
  const parsed = JSON.parse(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Expected an object.");
  return parsed;
}

function objectEntries(value: string) {
  return Object.entries(parseObject(value)).map(([key, item]) => [key, asText(item)] as const);
}

function deepPairs(name: string, value: unknown): string[] {
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => deepPairs(name + "[" + key + "]", child));
  }
  return [encode(name) + "=" + encode(asText(value))];
}

function serializeField(
  p: Pick<Parameter, "name" | "type" | "style" | "explode" | "example">,
  value: string
) {
  const style = p.style ?? "form";
  const explode = p.explode ?? style === "form";
  const separator = style === "pipeDelimited" ? "%7C" : style === "spaceDelimited" ? "%20" : ",";
  const pair = (name: string, encoded: string) => encode(name) + "=" + encoded;
  if (style === "deepObject") {
    if (p.type === "object") return deepPairs(p.name, parseObject(value));
    if (/^\s*[\[{]/.test(value)) return deepPairs(p.name, JSON.parse(value));
    return deepPairs(p.name, isArrayParameter(p) ? arrayValues(value) : value);
  }
  if (p.type === "object") {
    const entries = objectEntries(value);
    if (explode) return entries.map(([key, item]) => pair(key, encode(item)));
    return [pair(p.name, entries.flat().map(encode).join(separator))];
  }
  const values = parameterValues(p, value).map(encode);
  return explode ? values.map((item) => pair(p.name, item)) : [pair(p.name, values.join(separator))];
}

function isArrayParameter(p: Pick<Parameter, "type" | "example">) {
  return p.type === "array" || p.type?.endsWith("[]") || Array.isArray(p.example);
}

function parameterValues(p: Pick<Parameter, "type" | "example">, value: string) {
  return isArrayParameter(p) ? arrayValues(value) : [value];
}

function serializeParameter(p: Parameter, value: string) {
  const escape = p.in === "path" ? encode : (s: string) => s;
  const object = p.type === "object";
  const values = object
    ? objectEntries(value).flatMap(([key, item]) =>
        p.explode ? [escape(key) + "=" + escape(item)] : [escape(key), escape(item)]
      )
    : parameterValues(p, value).map(escape);
  if (p.in === "header") return values.join(",");
  if (values.some((v) => v === "." || v === "..")) throw new Error("Enter a path value other than . or ..");
  if (p.style === "label") return "." + values.join(p.explode ? "." : ",");
  if (p.style === "matrix") {
    const prefix = ";" + encode(p.name) + "=";
    if (object && p.explode) return ";" + values.join(";");
    return prefix + values.join(p.explode ? prefix : ",");
  }
  return values.join(",");
}

export function buildRequest(
  endpoint: Operation,
  baseUrl: string,
  params: Record<string, string>,
  media: Media | undefined,
  body: ReturnType<typeof initialBody>,
  schemes: AuthScheme[],
  // Omit credentials entirely when building code samples.
  credentials?: Credentials
): RequestData {
  const base = new URL(baseUrl);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password) {
    throw new Error("Use an HTTP or HTTPS server without embedded credentials.");
  }
  let path = endpoint.path;
  const headers: Record<string, string> = Object.create(null);
  const query: string[] = [];
  const cookies: string[] = [];
  for (const p of endpoint.parameters ?? []) {
    const value = params[paramKey(p)];
    if (!value) continue;
    if (p.in === "query") {
      query.push(...serializeField(p, value));
    } else if (p.in === "path") {
      path = path.split("{" + p.name + "}").join(serializeParameter(p, value));
    } else if (p.in === "header" && !/^(content-type|cookie)$/i.test(p.name)) {
      headers[p.name] = serializeParameter(p, value);
    }
  }
  for (const scheme of schemes) {
    const credential = credentials?.get(scheme.id);
    const secret = credential?.secret;
    if (credentials && !secret && !endpoint.authOptions) continue;
    if (scheme.type === "apiKey") {
      const name = scheme.name || "X-API-Key";
      const key = secret ?? "YOUR_API_KEY";
      if (scheme.in === "query") query.push(encode(name) + "=" + encode(key));
      else if (scheme.in === "cookie") cookies.push(name + "=" + key);
      else headers[name] = key;
    } else if (scheme.type === "basic") {
      headers.Authorization = "Basic YOUR_BASE64_CREDENTIALS";
      if (credential) {
        const bytes = new TextEncoder().encode(credential.username + ":" + secret);
        headers.Authorization = "Basic " + btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
      }
    } else if (scheme.type !== "unsupported") {
      headers[scheme.name || "Authorization"] = "Bearer " + (secret ?? "YOUR_TOKEN");
    }
  }
  if (cookies.length) headers.Cookie = cookies.join("; ");
  const method = endpoint.method.toUpperCase();
  const hasBody = media && method !== "GET" && method !== "HEAD";
  const kind = contentKind(media?.contentType);
  if (hasBody && kind !== "multipart") headers["Content-Type"] = media.contentType || "application/json";
  for (const [name, value] of Object.entries(headers)) {
    if (/[^\t\x20-\x7e]/.test(value))
      throw new Error(`${name} header values must use ASCII characters without line breaks.`);
  }
  const root = base.origin + base.pathname.replace(/\/$/, "");
  const search = [base.search.slice(1), ...query].filter(Boolean).join("&");
  const url = root + "/" + path.replace(/^\/+/, "") + (search ? "?" + search : "");
  const request: RequestData = { url, method, headers };
  if (!hasBody) return request;

  if (kind === "multipart") {
    request.parts = body.fields
      .filter((f) => f.required || f.value)
      .flatMap((field) =>
        field.file ? [field] : parameterValues(field, field.value).map((value) => ({ ...field, value }))
      );
  } else {
    if (kind === "form") {
      request.body = body.fields
        .filter((field) => field.value || field.required)
        .flatMap((field) => serializeField(field, field.value))
        .join("&")
        .replace(/%20/g, "+");
    } else if (kind !== "unsupported") {
      request.body = body.text;
    }
  }
  return request;
}
