import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ApiEndpoint, ApiRequestBody } from "./api.js";
import { ApiResult, readResponse, type Result } from "./ApiResult.js";
import {
  authChoices,
  buildRequest,
  editableParameters,
  type Credentials,
  contentKind,
  initialBody,
  initialParams,
  paramKey,
  type AuthConfig,
  type AuthScheme,
  type RequestData,
} from "./api-request.js";
import { allSamples } from "./api-samples.js";
import { CodeSamples } from "./CodeSamples.js";

export interface ApiPlaygroundProps {
  endpoint: ApiEndpoint;
  baseUrl: string;
  auth?: AuthConfig;
  servers?: Array<{ url: string; description?: string }>;
}

const inputStyle: React.CSSProperties = {
  display: "block",
  width: "100%",
  minHeight: 44,
  padding: "8px 10px",
  margin: "4px 0 12px",
  border: "1px solid var(--bd)",
  borderRadius: "var(--radius, 4px)",
  background: "var(--bg)",
  color: "var(--tx)",
  fontSize: 16,
  fontFamily: "var(--font-code, monospace)",
  boxSizing: "border-box",
};
const buttonStyle: React.CSSProperties = {
  minHeight: 44,
  padding: "8px 16px",
  borderRadius: "var(--radius, 4px)",
  border: "1px solid var(--bd)",
  background: "var(--sf)",
  color: "var(--tx)",
  fontWeight: 600,
  cursor: "pointer",
};

function AuthFields({ scheme, required }: { scheme: AuthScheme; required: boolean }) {
  if (scheme.type === "unsupported") return <p role="alert">The playground does not support {scheme.id}.</p>;
  const label =
    scheme.type === "basic"
      ? "Password"
      : scheme.type === "apiKey"
      ? "API Key"
      : scheme.type === "bearer"
      ? "Bearer Token"
      : "Access token";
  return (
    <fieldset style={{ minWidth: 0, border: 0, padding: 0 }}>
      <legend>
        {scheme.id}
        {scheme.name && " · " + scheme.name}
      </legend>
      {scheme.type === "basic" && (
        <label>
          Username
          <input required data-user={scheme.id} autoComplete="off" style={inputStyle} />
        </label>
      )}
      <label>
        {label}
        <input
          type="password"
          required={required}
          data-secret={scheme.id}
          autoComplete="off"
          data-testid="auth-input"
          style={inputStyle}
        />
      </label>
    </fieldset>
  );
}

type BodyDraft = ReturnType<typeof initialBody>;
type BodyType = NonNullable<ApiRequestBody["content"]>[number];

function BodyFields({
  media,
  types,
  body,
  onSelect,
  onChange,
  onFile,
}: {
  media: ApiRequestBody;
  types: BodyType[];
  body: BodyDraft;
  onSelect: (next: BodyType) => void;
  onChange: (body: BodyDraft) => void;
  onFile: (name: string, files: File[]) => void;
}) {
  const kind = contentKind(media.contentType);
  return (
    <>
      {types.length > 1 && (
        <label>
          Content type
          <select
            style={inputStyle}
            value={media.contentType}
            onChange={(e) => {
              const next = types.find((t) => t.contentType === e.target.value);
              if (next) onSelect(next);
            }}
          >
            {types.map((t) => (
              <option key={t.contentType}>{t.contentType}</option>
            ))}
          </select>
        </label>
      )}
      {kind === "unsupported" ? null : kind === "multipart" || kind === "form" ? (
        body.fields.map((field, index) => (
          <label key={media.contentType + field.name}>
            {field.name}
            {field.required && " (required)"}
            <input
              style={inputStyle}
              type={field.file ? "file" : "text"}
              multiple={field.file && field.multiple}
              aria-required={field.required}
              required={field.required && !field.file}
              value={field.file ? undefined : field.value}
              onChange={(e) => {
                const selected = Array.from(e.target.files ?? []);
                if (field.file) onFile(field.name, selected);
                const value = field.file ? selected.map((f) => f.name).join(", ") : e.target.value;
                onChange({ ...body, fields: body.fields.map((f, i) => (i === index ? { ...f, value } : f)) });
              }}
            />
          </label>
        ))
      ) : (
        <label>
          Request body · {media.contentType}
          <textarea
            style={{ ...inputStyle, minHeight: 140 }}
            data-testid="request-body"
            required={media.required}
            value={body.text}
            onChange={(e) => onChange({ ...body, text: e.target.value })}
          />
        </label>
      )}
    </>
  );
}

function send(request: RequestData, files: Map<string, File[]>, signal: AbortSignal) {
  let body: FormData | string | undefined = request.body;
  if (request.parts) {
    body = new FormData();
    for (const field of request.parts) {
      if (field.file) {
        for (const file of files.get(field.name) ?? []) body.append(field.name, file);
      } else body.append(field.name, field.value);
    }
  }
  return fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body,
    signal,
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
  });
}

export function ApiPlayground(props: ApiPlaygroundProps) {
  return <EndpointRequest {...props} interactive />;
}

// A document's origin stays fixed until the next navigation.
const subscribeToOrigin = () => () => {};

export function EndpointRequest({
  endpoint,
  baseUrl,
  auth,
  servers,
  interactive,
}: ApiPlaygroundProps & { interactive?: boolean }) {
  const origin = useSyncExternalStore(
    subscribeToOrigin,
    () => window.location.origin,
    () => "https://api.example.com"
  );
  const [server, setServer] = useState(baseUrl);
  const [open, setOpen] = useState(false);
  const [params, setParams] = useState(() => initialParams(endpoint, !interactive));
  const [media, setMedia] = useState(
    ["get", "head"].includes(endpoint.method) ? undefined : endpoint.requestBody
  );
  const [body, setBody] = useState(() => initialBody(media));
  const [files, setFiles] = useState(() => new Map<string, File[]>());
  const [option, setOption] = useState(0);
  const [error, setError] = useState("");
  const [network, setNetwork] = useState(false);
  const [result, setResult] = useState<Result>();
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const options = authChoices(endpoint, auth);
  const schemes = options[option] ?? [];
  const needsCookies = schemes.some((s) => s.in === "cookie");
  const blocked = needsCookies || schemes.some((s) => s.type === "unsupported");
  const kind = contentKind(media?.contentType);
  const parameters = editableParameters(endpoint.parameters, options);
  const missing = parameters.filter((p) => (p.in === "path" || p.required) && !params[paramKey(p)]?.trim());

  function prepare(credentials?: Credentials) {
    const url = new URL(server, origin);
    return buildRequest({ ...endpoint, parameters }, url.href, params, media, body, schemes, credentials);
  }
  let samples = endpoint.codeSamples;
  let invalid = kind === "unsupported" ? "This request body type is unsupported." : "";
  try {
    const preview = prepare();
    if (preview.parts) {
      preview.parts = preview.parts.flatMap((part) =>
        part.file ? Array(files.get(part.name)?.length ?? 1).fill(part) : [part]
      );
    }
    if (!samples?.length) samples = allSamples(preview);
  } catch (error) {
    invalid =
      error instanceof SyntaxError
        ? "Enter valid JSON for object and array values."
        : error instanceof Error
        ? error.message
        : "Check the server address and parameters.";
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setSubmitted(true);
    setResult(undefined);
    setNetwork(false);
    setError("");
    if (blocked || invalid || loading) return;
    if (missing.length) {
      form.querySelector<HTMLInputElement>("[data-missing]")?.focus();
      return;
    }
    const missingFile = body.fields.find((field) => field.file && field.required && !files.has(field.name));
    if (missingFile) {
      setError("Choose a file for " + missingFile.name + ".");
      return;
    }
    if (!form.reportValidity()) return;
    if (media && kind === "json" && body.text) {
      try {
        JSON.parse(body.text);
      } catch {
        setError("Enter valid JSON in the request body.");
        return;
      }
    }

    // Read secrets only on submit. Never pass them through preview state.
    const credentials: Credentials = new Map();
    for (const input of form.querySelectorAll<HTMLInputElement>("[data-secret]")) {
      credentials.set(input.dataset.secret!, { secret: input.value });
    }
    for (const input of form.querySelectorAll<HTMLInputElement>("[data-user]")) {
      credentials.get(input.dataset.user!)!.username = input.value;
    }
    let request: RequestData;
    try {
      request = prepare(credentials);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Check the request headers.");
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    const start = Date.now();
    try {
      const response = await send(request, files, controller.signal);
      setResult(await readResponse(response, start));
    } catch {
      if (controller.signal.aborted) setError("Request canceled.");
      else {
        setError("Failed to fetch");
        setNetwork(true);
      }
    } finally {
      setLoading(false);
      active.current = null;
    }
  }

  return (
    <div style={{ fontSize: 14, overflowWrap: "anywhere" }}>
      <h4>Code Examples</h4>
      {samples && <CodeSamples samples={samples} />}
      {invalid && <p role="alert">{invalid}</p>}
      {interactive && (
        <div data-testid="api-playground" style={{ marginTop: 16 }}>
          <button
            type="button"
            style={buttonStyle}
            data-testid="playground-toggle"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            Try it out
          </button>
          <form hidden={!open} noValidate autoComplete="off" onSubmit={submit} style={{ marginTop: 12 }}>
            <fieldset disabled={loading} style={{ minWidth: 0, padding: 0, border: 0 }}>
              {servers && servers.length > 1 ? (
                <label>
                  Server
                  <select
                    style={inputStyle}
                    value={server}
                    onChange={(e) => {
                      setServer(e.target.value);
                      setResult(undefined);
                    }}
                  >
                    {servers.map((s) => (
                      <option key={s.url} value={s.url}>
                        {s.url} {s.description}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p>Server · {server}</p>
              )}
              {options.length > 1 && (
                <label>
                  Authentication
                  <select
                    style={inputStyle}
                    value={option}
                    onChange={(e) => setOption(Number(e.target.value))}
                  >
                    {options.map((group, i) => (
                      <option key={i} value={i}>
                        {group.map((s) => s.id).join(" + ") || "No authentication"}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {needsCookies && (
                <p role="alert">Browsers cannot set the Cookie header. Use the cURL sample for cookies.</p>
              )}
              {schemes.filter((s) => s.in !== "cookie").map((s) => (
                <AuthFields
                  key={server + ":" + option + ":" + s.id}
                  scheme={s}
                  required={!!endpoint.authOptions}
                />
              ))}
              {parameters.map((p) => {
                const key = paramKey(p);
                const required = p.in === "path" || p.required;
                return (
                  <label key={key}>
                    {p.name} · {p.in} {p.type}
                    {required && " (required)"}
                    <input
                      style={inputStyle}
                      data-testid={"param-input-" + p.name}
                      value={params[key] ?? ""}
                      required={required}
                      placeholder={p.description || p.name}
                      data-missing={missing.includes(p) || undefined}
                      aria-invalid={submitted && missing.includes(p)}
                      onChange={(e) => setParams({ ...params, [key]: e.target.value })}
                    />
                    {submitted && missing.includes(p) && (
                      <span role="alert">Enter a value for {p.name}.</span>
                    )}
                  </label>
                );
              })}
              {media && (
                <BodyFields
                  media={media}
                  types={endpoint.requestBody?.content ?? []}
                  body={body}
                  onChange={(next) => {
                    setBody(next);
                    setError("");
                  }}
                  onSelect={(next) => {
                    setMedia({ ...next, required: media.required });
                    setBody(initialBody(next));
                    setFiles(new Map());
                    setError("");
                  }}
                  onFile={(name, selected) => {
                    const next = new Map(files);
                    if (selected.length) next.set(name, selected);
                    else next.delete(name);
                    setFiles(next);
                  }}
                />
              )}
            </fieldset>
            <button
              style={buttonStyle}
              type="submit"
              data-testid="send-request"
              disabled={loading || blocked || !!invalid}
            >
              {loading ? "Sending…" : "Send Request"}
            </button>
            {loading && (
              <button type="button" style={buttonStyle} onClick={() => active.current?.abort()}>
                Cancel
              </button>
            )}
            {error && !invalid && (
              <div role="alert">
                <p data-testid="playground-error">{error}</p>
                {network && (
                  <p>
                    The browser could not read the response. The API may be offline, redirect the request or
                    block this site (CORS). Check whether the request took effect before retrying. To use a
                    terminal, copy the cURL command above and replace the placeholders.
                  </p>
                )}
              </div>
            )}
            {result && <ApiResult result={result} />}
          </form>
        </div>
      )}
    </div>
  );
}
