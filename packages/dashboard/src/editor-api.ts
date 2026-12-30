export class DuplicateComment extends Error {}
export class StaleDraft extends Error {}
export class Conflict extends Error {
  constructor(message: string, readonly file: { source: string; sha: string } | null) { super(message); }
}

const API_URL = import.meta.env.VITE_API_URL ?? "https://api.tome.center";

export async function api<T>(path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: opts.method ?? "GET",
    headers: { ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({ error: res.statusText }));
    if (data.duplicate) throw new DuplicateComment(data.error);
    if (data.stale) throw new StaleDraft(data.error);
    if ("conflict" in data) throw new Conflict(data.error, data.conflict);
    throw new Error(data.error || "Request failed");
  }
  return res.json() as Promise<T>;
}
