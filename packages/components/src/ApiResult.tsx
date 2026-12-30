import { useEffect, useState } from "react";

export interface Result {
  status: number;
  statusText: string;
  headers: Headers;
  text?: string;
  file?: Blob;
  truncated: boolean;
  time: number;
}

export async function readResponse(response: Response, start: number): Promise<Result> {
  const { headers, status, statusText } = response;
  const type = headers.get("content-type")?.split(";")[0].toLowerCase() || "";
  const binary =
    headers.get("content-disposition")?.includes("attachment") ||
    (type && !type.startsWith("text/") && !/json|xml|javascript|urlencoded/.test(type));
  const limit = binary ? 8 * 1024 * 1024 : 256 * 1024;
  let truncated = false;
  let blob: Blob;
  if (response.body) {
    const chunks: BlobPart[] = [];
    const reader = response.body.getReader();
    let remaining = limit;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value.slice(0, remaining));
      remaining -= value.byteLength;
      if (remaining < 0) {
        truncated = true;
        await reader.cancel();
        break;
      }
    }
    blob = new Blob(chunks, { type });
  } else {
    blob = new Blob([await response.text()], { type });
  }
  const result: Result = { headers, status, statusText, truncated, time: Date.now() - start };
  if (binary && blob.size) {
    if (!truncated) {
      const image = /^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(type);
      result.file = image ? blob : blob.slice(0, blob.size, "application/octet-stream");
    }
  } else {
    const text = await blob.text();
    result.text = text;
    if (type.includes("json") && text && !truncated) {
      try {
        // Skip pretty printing deeply nested data to bound indentation growth.
        if (!hasDeepNesting(text)) result.text = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // A server can return plain error text with a JSON content type.
      }
    }
  }
  return result;
}

function hasDeepNesting(text: string) {
  let depth = 0;
  for (const char of text) {
    if (char === "{" || char === "[") depth++;
    if (char === "}" || char === "]") depth--;
    if (depth > 32) return true;
  }
  return false;
}

function Attachment({ file }: { file: Blob }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (!url) return null;
  return (
    <>
      {file.type.startsWith("image/") && (
        <img src={url} alt="API response" style={{ maxWidth: "100%", display: "block" }} />
      )}
      <a href={url} download="response" style={{ color: "var(--ac)" }}>
        Download response ({file.size} bytes)
      </a>
    </>
  );
}

export function ApiResult({ result }: { result: Result }) {
  const [open, setOpen] = useState(false);
  const lines: string[] = [];
  result.headers.forEach((value, name) => lines.push(name + ": " + value));
  const style = { maxHeight: 400, overflow: "auto", padding: 12, fontSize: 13, background: "var(--sf)" };
  return (
    <div data-testid="playground-response">
      <p role="status">
        <strong data-testid="response-status">
          {result.status} {result.statusText}
        </strong>{" "}
        · {result.time}ms
      </p>
      <button
        type="button"
        style={{ minHeight: 44 }}
        aria-expanded={open}
        data-testid="toggle-headers"
        onClick={() => setOpen(!open)}
      >
        Response headers
      </button>
      {open && (
        <pre tabIndex={0} style={style}>
          {lines.join("\n")}
        </pre>
      )}
      {result.truncated && (
        <p role="status">
          {result.text === undefined ? "File exceeds 8 MiB." : "Showing the first 256 KiB."} Use cURL for the
          full response.
        </p>
      )}
      {result.file && <Attachment file={result.file} />}
      {result.text !== undefined && (
        <pre tabIndex={0} data-testid="response-body" style={style}>
          {result.text || "Empty response"}
        </pre>
      )}
    </div>
  );
}
