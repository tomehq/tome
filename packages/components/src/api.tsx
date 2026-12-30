import { Fragment, useState } from "react";
import { StaticContent } from "./StaticContent.js";
import type { CodeSample } from "./CodeSamples.js";
import { EndpointRequest } from "./ApiPlayground.js";
import type { ApiPlaygroundProps } from "./ApiPlayground.js";
import type { AuthScheme, Media } from "./api-request.js";

// ── TYPES (mirrored from @tomehq/core openapi) ────────────
// These are kept lightweight so the components package doesn't
// depend on @tomehq/core at runtime — the data is passed as props.

export interface ApiParameter {
  name: string;
  in: "query" | "path" | "header" | "cookie";
  description?: string;
  required: boolean;
  type: string;
  style?: string;
  explode?: boolean;
  schema?: Record<string, unknown> | boolean;
  example?: unknown;
}

export interface ApiRequestBody {
  description?: string;
  required: boolean;
  contentType: string;
  fields?: Media["fields"];
  content?: (Media & {contentType:string})[];
  schema?: Record<string, unknown> | boolean;
  example?: unknown;
}

export interface ApiResponse {
  statusCode: string;
  description: string;
  contentType?: string;
  schema?: Record<string, unknown> | boolean;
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
  codeSamples?: CodeSample[];
  security?: unknown[];
  authOptions?: AuthScheme[][];
  servers?: ApiManifest["servers"];
}

export interface ApiManifest {
  title: string;
  version: string;
  description?: string;
  servers: Array<{ url: string; description?: string }>;
  endpoints: ApiEndpoint[];
  tags: Array<{ name: string; description?: string }>;
}

// ── METHOD BADGE ────────────────────────────────────────

const methodColors: Record<string, string> = {
  get: "#22c55e",
  post: "#3b82f6",
  put: "#f59e0b",
  delete: "#ef4444",
  patch: "#a78bfa",
  head: "#6b7280",
  options: "#6b7280",
};

export interface MethodBadgeProps {
  method: string;
}

export function MethodBadge({ method }: MethodBadgeProps) {
  const color = methodColors[method.toLowerCase()] || "#6b7280";
  return (
    <span
      data-testid="method-badge"
      style={{
        display: "inline-block",
        padding: "2px 8px",
        borderRadius: 4,
        fontSize: 11,
        fontWeight: 700,
        fontFamily: "var(--font-code, monospace)",
        textTransform: "uppercase",
        color: "#fff",
        background: color,
        letterSpacing: "0.05em",
      }}
    >
      {method.toUpperCase()}
    </span>
  );
}

// ── PARAMETER TABLE ─────────────────────────────────────

export interface ParameterTableProps {
  parameters: ApiParameter[];
}

export function ParameterTable({ parameters }: ParameterTableProps) {
  if (parameters.length === 0) return null;
  return (
    <div style={{ overflowX: "auto", marginBottom: 16 }}>
      <table
        style={{
          width: "100%",
          borderCollapse: "collapse",
          fontSize: 13,
          lineHeight: 1.5,
        }}
      >
        <thead>
          <tr
            style={{
              borderBottom: "2px solid var(--bd)",
              textAlign: "left",
            }}
          >
            <th style={{ padding: "8px 12px", fontWeight: 600, color: "var(--tx)" }}>Name</th>
            <th style={{ padding: "8px 12px", fontWeight: 600, color: "var(--tx)" }}>Type</th>
            <th style={{ padding: "8px 12px", fontWeight: 600, color: "var(--tx)" }}>In</th>
            <th style={{ padding: "8px 12px", fontWeight: 600, color: "var(--tx)" }}>Required</th>
            <th style={{ padding: "8px 12px", fontWeight: 600, color: "var(--tx)" }}>Description</th>
          </tr>
        </thead>
        <tbody>
          {parameters.map((param, i) => (
            <tr
              key={`${param.name}-${i}`}
              style={{ borderBottom: "1px solid var(--bd)" }}
            >
              <td
                style={{
                  padding: "8px 12px",
                  fontFamily: "var(--font-code, monospace)",
                  fontWeight: 500,
                  color: param.in === "path" ? "var(--ac)" : "var(--tx)",
                }}
              >
                {param.name}
              </td>
              <td
                style={{
                  padding: "8px 12px",
                  fontFamily: "var(--font-code, monospace)",
                  color: "var(--tx2)",
                }}
              >
                {param.type}
              </td>
              <td style={{ padding: "8px 12px", color: "var(--txM)" }}>
                <span
                  style={{
                    padding: "1px 6px",
                    borderRadius: 3,
                    fontSize: 11,
                    background: param.in === "path" ? "var(--ac)" + "22" : "var(--sf)",
                    color: param.in === "path" ? "var(--ac)" : "var(--txM)",
                  }}
                >
                  {param.in}
                </span>
              </td>
              <td style={{ padding: "8px 12px" }}>
                {param.required ? (
                  <span
                    data-testid="required-badge"
                    style={{
                      padding: "1px 6px",
                      borderRadius: 3,
                      fontSize: 11,
                      fontWeight: 600,
                      background: "#ef444422",
                      color: "#ef4444",
                    }}
                  >
                    required
                  </span>
                ) : (
                  <span style={{ color: "var(--txM)", fontSize: 12 }}>optional</span>
                )}
              </td>
              <td style={{ padding: "8px 12px", color: "var(--tx2)" }}>
                {param.description || "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── REQUEST BODY BLOCK ──────────────────────────────────

export interface RequestBodyBlockProps {
  requestBody: ApiRequestBody;
}

export function RequestBodyBlock({ requestBody }: RequestBodyBlockProps) {
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <span
          style={{
            padding: "2px 8px",
            borderRadius: 4,
            fontSize: 11,
            fontFamily: "var(--font-code, monospace)",
            background: "var(--sf)",
            color: "var(--tx2)",
          }}
        >
          {requestBody.contentType}
        </span>
        {requestBody.required && (
          <span
            style={{
              padding: "1px 6px",
              borderRadius: 3,
              fontSize: 11,
              fontWeight: 600,
              background: "#ef444422",
              color: "#ef4444",
            }}
          >
            required
          </span>
        )}
      </div>
      {requestBody.description && (
        <p style={{ fontSize: 13, color: "var(--tx2)", marginBottom: 8, marginTop: 0 }}>
          {requestBody.description}
        </p>
      )}
      {requestBody.schema !== undefined && (
        <pre
          style={{
            background: "var(--cdBg)",
            color: "var(--cdTx)",
            padding: 16,
            borderRadius: 6,
            fontSize: 12,
            fontFamily: "var(--font-code, monospace)",
            overflow: "auto",
            lineHeight: 1.6,
            margin: 0,
          }}
        >
          {JSON.stringify(requestBody.schema, null, 2)}
        </pre>
      )}
    </div>
  );
}

// ── RESPONSE BLOCK ──────────────────────────────────────

function statusColor(code: string): string {
  if (code.startsWith("2")) return "#22c55e";
  if (code.startsWith("4")) return "#f59e0b";
  if (code.startsWith("5")) return "#ef4444";
  return "#6b7280";
}

export interface ResponseBlockProps {
  responses: ApiResponse[];
}

export function ResponseBlock({ responses }: ResponseBlockProps) {
  if (responses.length === 0) return null;
  return (
    <div style={{ marginBottom: 16 }}>
      {responses.map((res, i) => {
        const color = statusColor(res.statusCode);
        return (
          <div
            key={`${res.statusCode}-${i}`}
            style={{
              border: "1px solid var(--bd)",
              borderRadius: 6,
              marginBottom: 8,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "10px 14px",
                background: "var(--sf)",
              }}
            >
              <span
                data-testid="status-badge"
                style={{
                  padding: "2px 8px",
                  borderRadius: 4,
                  fontSize: 12,
                  fontWeight: 700,
                  fontFamily: "var(--font-code, monospace)",
                  color: "#fff",
                  background: color,
                }}
              >
                {res.statusCode}
              </span>
              <span style={{ fontSize: 13, color: "var(--tx2)" }}>
                {res.description}
              </span>
            </div>
            {res.schema !== undefined && (
              <pre
                style={{
                  background: "var(--cdBg)",
                  color: "var(--cdTx)",
                  padding: 14,
                  fontSize: 12,
                  fontFamily: "var(--font-code, monospace)",
                  overflow: "auto",
                  lineHeight: 1.6,
                  margin: 0,
                  borderTop: "1px solid var(--bd)",
                }}
              >
                {JSON.stringify(res.schema, null, 2)}
              </pre>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── CODE EXAMPLES ───────────────────────────────────────

export interface CodeExamplesProps {
  endpoint: ApiEndpoint;
  baseUrl?: string;
}

export function CodeExamples({ endpoint, baseUrl = "https://api.example.com" }: CodeExamplesProps) {
  return <EndpointRequest endpoint={endpoint} baseUrl={baseUrl} />;
}

// ── ENDPOINT CARD ───────────────────────────────────────

export interface EndpointCardProps {
  endpoint: ApiEndpoint;
  baseUrl?: string;
  servers?: ApiManifest["servers"];
  defaultExpanded?: boolean;
  showPlayground?: boolean;
  playgroundAuth?: ApiPlaygroundProps["auth"];
}

export function EndpointCard({ endpoint, baseUrl, servers, defaultExpanded = false, showPlayground, playgroundAuth }: EndpointCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const Details = expanded ? Fragment : StaticContent;
  const body = endpoint.requestBody;
  const endpointId = (endpoint.operationId || `${endpoint.method}-${endpoint.path}`).toLowerCase().replace(/[^a-z0-9]+/g, "-");

  const hasDetails =
    showPlayground ||
    !!endpoint.codeSamples?.length ||
    endpoint.parameters.length > 0 ||
    !!endpoint.description ||
    body != null ||
    endpoint.responses.length > 0;

  return (
    <div
      id={endpointId}
      style={{
        border: "1px solid var(--bd)",
        borderRadius: 8,
        marginBottom: 12,
        overflow: "hidden",
        scrollMarginTop: 24,
      }}
    >
      {/* Header — always visible */}
      <button
        aria-expanded={expanded}
        onClick={() => hasDetails && setExpanded(!expanded)}
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          overflowWrap: "anywhere",
          gap: 10,
          width: "100%",
          padding: "14px 18px",
          background: "var(--sf)",
          border: "none",
          cursor: hasDetails ? "pointer" : "default",
          textAlign: "left",
          fontFamily: "inherit",
          color: "var(--tx)",
        }}
      >
        <MethodBadge method={endpoint.method} />
        <span
          style={{
            fontFamily: "var(--font-code, monospace)",
            fontSize: 14,
            fontWeight: 500,
          }}
        >
          {endpoint.path}
        </span>

        {endpoint.deprecated && (
          <span
            data-testid="deprecated-badge"
            style={{
              padding: "1px 6px",
              borderRadius: 3,
              fontSize: 10,
              fontWeight: 700,
              background: "#f59e0b33",
              color: "#f59e0b",
              textTransform: "uppercase",
              letterSpacing: "0.05em",
            }}
          >
            Deprecated
          </span>
        )}

        {endpoint.tags.map((tag) => (
          <span
            key={tag}
            style={{
              padding: "1px 6px",
              borderRadius: 3,
              fontSize: 10,
              background: "var(--bd)",
              color: "var(--txM)",
            }}
          >
            {tag}
          </span>
        ))}

        {/* Spacer */}
        <span style={{ flex: 1 }} />

        {endpoint.summary && (
          <span style={{ fontSize: 13, color: "var(--tx2)", marginRight: 8 }}>
            {endpoint.summary}
          </span>
        )}

        {hasDetails && (
          <span
            className="tome-js"
            style={{
              transform: expanded ? "rotate(180deg)" : "rotate(0)",
              transition: "transform 0.2s",
              fontSize: 12,
              color: "var(--txM)",
            }}
          >
            ▾
          </span>
        )}
      </button>

      {/* Expandable details */}
      <Details>
        <div
          style={{
            padding: "16px 18px",
            borderTop: "1px solid var(--bd)",
          }}
        >
          {!expanded && servers?.map(server => (
            <p key={server.url}>{server.description} {server.url}</p>
          ))}
          {endpoint.description && (
            <p style={{ fontSize: 14, color: "var(--tx2)", lineHeight: 1.65, marginTop: 0, marginBottom: 16 }}>
              {endpoint.description}
            </p>
          )}

          {endpoint.parameters.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <h4 style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: "var(--tx)" }}>
                Parameters
              </h4>
              <ParameterTable parameters={endpoint.parameters} />
            </div>
          )}

          {body && (
            <div style={{ marginBottom: 16 }}>
              <h4 style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: "var(--tx)" }}>
                Request Body
              </h4>
              <RequestBodyBlock requestBody={body} />
              {body.content?.map(media => media.contentType !== body.contentType &&
                <RequestBodyBlock key={media.contentType} requestBody={{ required: body.required, ...media }} />
              )}
            </div>
          )}

          {endpoint.responses.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <h4 style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: "var(--tx)" }}>
                Responses
              </h4>
              <ResponseBlock responses={endpoint.responses} />
            </div>
          )}

          <EndpointRequest endpoint={endpoint} baseUrl={baseUrl || "https://api.example.com"}
            servers={servers} auth={playgroundAuth} interactive={expanded && showPlayground} />
        </div>
      </Details>
    </div>
  );
}

// ── API REFERENCE (full page) ───────────────────────────

export interface ApiReferenceProps {
  manifest: ApiManifest;
  baseUrl?: string;
  showPlayground?: boolean;
  playgroundAuth?: ApiPlaygroundProps["auth"];
}

export function ApiReference({ manifest, baseUrl, showPlayground, playgroundAuth }: ApiReferenceProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  function visitSection(event: React.MouseEvent<HTMLAnchorElement>, id: string) {
    event.preventDefault();
    setMenuOpen(false);
    // Wait for the collapsed menu to leave the document flow.
    requestAnimationFrame(() => {
      const target = document.getElementById(id);
      target?.querySelector<HTMLElement>("button, h2")?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "start" });
    });
  }
  const effectiveBaseUrl =
    baseUrl || (manifest.servers.length > 0 ? manifest.servers[0].url : "/");

  // Group endpoints by their first tag (or "Other" if untagged)
  const grouped = new Map<string, ApiEndpoint[]>();
  for (const ep of manifest.endpoints) {
    const tag = ep.tags.length > 0 ? ep.tags[0] : "Other";
    if (!grouped.has(tag)) grouped.set(tag, []);
    grouped.get(tag)!.push(ep);
  }

  // Order tags by manifest tag order, then any remaining
  const orderedTags: string[] = [];
  for (const t of manifest.tags) {
    if (grouped.has(t.name)) orderedTags.push(t.name);
  }
  for (const key of grouped.keys()) {
    if (!orderedTags.includes(key)) orderedTags.push(key);
  }

  const tagDescriptions = new Map<string, string | undefined>();
  for (const t of manifest.tags) {
    tagDescriptions.set(t.name, t.description);
  }

  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 24,
        overflowWrap: "anywhere",
        containerType: "inline-size",
      }}
    >
      <style dangerouslySetInnerHTML={{ __html: `
        .tome-api-nav {
          width: 184px;
          position: sticky;
          top: 16px;
          align-self: flex-start;
          max-height: calc(100dvh - 100px);
          overflow-y: auto;
        }
        .tome-api-nav > button { display: none }
        .tome-api-nav::before {
          content: "Endpoints";
          display: block;
          margin-bottom: 12px;
          font-size: 11px;
          font-weight: 700;
          text-transform: uppercase;
          color: var(--txM);
        }
        @container (max-width: 667px) {
          .tome-api-nav { width: 100%; position: static; max-height: none }
          .tome-api-nav::before { display: none }
          .tome-api-nav > button {
            display: block;
            width: 100%;
            min-height: 44px;
            background: var(--sf);
            border: 1px solid var(--bd);
            border-radius: 4px;
            font: inherit;
            color: inherit;
          }
          .tome-api-nav > button::after { content: " ▾" }
          .tome-api-nav > button[aria-expanded=true]::after { content: " ▴" }
          .tome-api-nav > button[aria-expanded=false] + div { display: none }
          .tome-api-nav > div { max-height: 50dvh; overflow-y: auto }
          .tome-api-nav a { min-height: 44px }
        }
      ` }} />
      <nav aria-label="Endpoints" className="tome-api-nav" data-testid="api-toc">
        <button type="button" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
          Endpoints
        </button>
        <div>
          {orderedTags.map((tag) => {
            const tagId = tag.toLowerCase().replace(/\s+/g, "-");
            return (
              <div key={tag} style={{ marginBottom: 14 }}>
                <a
                  href={`#${tagId}`}
                  onClick={(e) => visitSection(e, tagId)}
                  style={{
                    display: "block",
                    fontSize: 13,
                    fontWeight: 600,
                    color: "var(--tx)",
                    textDecoration: "none",
                    marginBottom: 4,
                  }}
                >
                  {tag}
                </a>
                {(grouped.get(tag) || []).map((ep) => {
                  const epId = (ep.operationId || `${ep.method}-${ep.path}`)
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, "-");
                  return (
                    <a
                      key={`${ep.method}-${ep.path}`}
                      href={`#${epId}`}
                      onClick={(e) => visitSection(e, epId)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 12,
                        color: "var(--tx2)",
                        textDecoration: "none",
                        padding: "3px 0",
                      }}
                    >
                      <span
                        style={{
                          fontSize: 9,
                          fontWeight: 700,
                          fontFamily: "var(--font-code, monospace)",
                          color: methodColors[ep.method] || "#6b7280",
                          width: 36,
                          textTransform: "uppercase",
                        }}
                      >
                        {ep.method}
                      </span>
                      <span style={{ fontFamily: "var(--font-code, monospace)" }}>{ep.path}</span>
                    </a>
                  );
                })}
              </div>
            );
          })}
        </div>
      </nav>

      {/* Main content */}
      <div style={{ flex: "1 1 460px", minWidth: 0 }}>
        {/* Header */}
        <div style={{ marginBottom: 32 }}>
          <h1 style={{ fontSize: 28, fontWeight: 700, marginBottom: 4 }}>{manifest.title}</h1>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <span
              style={{
                padding: "2px 8px",
                borderRadius: 4,
                fontSize: 11,
                fontWeight: 600,
                background: "var(--sf)",
                color: "var(--txM)",
              }}
            >
              v{manifest.version}
            </span>
            {(baseUrl || manifest.servers.length > 0) && (
              <span
                style={{
                  fontSize: 12,
                  fontFamily: "var(--font-code, monospace)",
                  color: "var(--tx2)",
                }}
              >
                {effectiveBaseUrl}
              </span>
            )}
          </div>
          {manifest.description && (
            <p style={{ fontSize: 14, color: "var(--tx2)", lineHeight: 1.65, marginTop: 0 }}>
              {manifest.description}
            </p>
          )}
        </div>

        {/* Endpoint groups */}
        {orderedTags.map((tag) => (
          <section
            key={tag}
            id={tag.toLowerCase().replace(/\s+/g, "-")}
            data-testid="tag-section"
            style={{ marginBottom: 40 }}
          >
            <h2 tabIndex={-1} style={{ fontSize: 20, fontWeight: 700, marginBottom: 4 }}>
              {tag}
            </h2>
            {tagDescriptions.get(tag) && (
              <p
                style={{
                  fontSize: 14,
                  color: "var(--tx2)",
                  lineHeight: 1.65,
                  marginTop: 0,
                  marginBottom: 16,
                }}
              >
                {tagDescriptions.get(tag)}
              </p>
            )}
            {(grouped.get(tag) || []).map((ep) => (
              <EndpointCard
                key={`${ep.method}-${ep.path}`}
                endpoint={ep}
                baseUrl={baseUrl || ep.servers?.[0]?.url || effectiveBaseUrl}
                servers={baseUrl ? [] : ep.servers ?? manifest.servers}
                showPlayground={showPlayground}
                playgroundAuth={playgroundAuth}
              />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
