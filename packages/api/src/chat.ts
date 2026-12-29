import { createChatHandler, type ChatResult } from "@tomehq/core/chat-handler";
import type { ChatIndex } from "@tomehq/core/chat";
import { PLAN_LIMITS } from "./plan-limits.js";
import { activeFile } from "./active-file.js";
import type { Env } from "./types.js";

const headers = { "Cache-Control": "no-store" };
const MAX_CHAT_INDEX_BYTES = 10 * 1024 * 1024;

function indexTooLarge(slug: string, size: number) {
  if (size <= MAX_CHAT_INDEX_BYTES) return false;
  console.error("Chat index too large", slug, size);
  return true;
}

// A reader may still have chat open after the site or its quota changes.
function chatUnavailable() {
  const event = { type: "error", available: false, message: "Chat isn't available right now. Try searching the docs." };
  return new Response(JSON.stringify(event) + "\n", {
    headers: { ...headers, "Content-Type": "application/x-ndjson; charset=utf-8" },
  });
}

interface ChatProject {
  id: string;
  name: string;
  user_id: string;
  password_required: number;
  sso_enabled: number;
  plan: string;
  deployment_id: string | null;
  has_chat: number | null;
  used: number;
  limit: number;
}

export function questionCutoff() {
  return new Date(Date.now() - 90 * 86400000).toISOString();
}

export async function cleanUpChat(db: D1Database) {
  const today = new Date().toISOString().slice(0, 10);
  await db.batch([
    db.prepare("DELETE FROM chat_questions WHERE created_at < ?").bind(questionCutoff()),
    db.prepare("DELETE FROM chat_visitors WHERE day < ?").bind(today),
  ]);
}

export async function chatProject(db: D1Database, slug: string, month: string, owner?: string) {
  const row = await db.prepare(
    `SELECT p.id, p.name, p.user_id, p.password_required, p.sso_enabled, u.plan,
            d.id AS deployment_id, d.has_chat, COALESCE(a.used, 0) AS used
     FROM projects p JOIN users u ON u.id = p.user_id
     LEFT JOIN deployments d ON d.id = p.active_deployment_id AND d.project_id = p.id
       AND d.status = 'live' AND d.branch_slug IS NULL
     LEFT JOIN chat_usage a ON a.user_id = u.id AND a.month = ?
     WHERE p.slug = ? AND (? IS NULL OR p.user_id = ?)`
  ).bind(month, slug, owner ?? null, owner ?? null).first<Omit<ChatProject, "limit">>();
  if (!row) return null;
  return { ...row, limit: PLAN_LIMITS[row.plan]?.chatAnswers ?? 0 };
}

async function visitorRetryAfter(env: Env, request: Request, project: string, limit: number, now: string) {
  const ip = request.headers.get("CF-Connecting-IP");
  if (!ip || !env.SSO_SESSION_SECRET || !env.CHAT_RATE_LIMIT) throw new Error("Missing visitor limiter inputs");
  const day = now.slice(0, 10);
  const encode = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encode.encode(env.SSO_SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const data = JSON.stringify(["chat-visitor", day, project, ip]);
  const signature = await crypto.subtle.sign("HMAC", key, encode.encode(data));
  const hash = btoa(String.fromCharCode(...new Uint8Array(signature)));
  const edge = await env.CHAT_RATE_LIMIT.limit({ key: hash });
  const db = env.TOME_DB;
  const dailyLimit = limit / 10;
  if (edge.success) {
    // Enforce both limits atomically across edge locations.
    const result = await db.prepare(
      `INSERT INTO chat_visitors (project_id, day, visitor_hash, questions, minute, minute_questions)
       VALUES (?, ?, ?, 1, ?, 1)
       ON CONFLICT (project_id, day, visitor_hash) DO UPDATE SET
         questions = questions + 1, minute = excluded.minute,
         minute_questions = CASE WHEN minute = excluded.minute THEN minute_questions + 1 ELSE 1 END
       WHERE questions < ? AND (minute <> excluded.minute OR minute_questions < 10)`
    ).bind(project, day, hash, now.slice(0, 16), dailyLimit).run();
    if (result.meta.changes === 1) return 0;
  }

  // The daily cap takes precedence even when the edge also rejects this request.
  const visitor = await db.prepare(
    "SELECT questions, minute, minute_questions FROM chat_visitors WHERE project_id = ? AND day = ? AND visitor_hash = ?"
  ).bind(project, day, hash).first<{ questions: number; minute: string; minute_questions: number }>();
  const daily = (visitor?.questions ?? 0) >= dailyLimit;
  const minute = visitor?.minute === now.slice(0, 16) && visitor.minute_questions >= 10;
  // Only the edge blocked this request. It exposes the window length but no reset time.
  if (!daily && !minute) return 60;
  const windowMs = daily ? 86_400_000 : 60_000;
  return Math.ceil((windowMs - Date.parse(now) % windowMs) / 1000);
}

async function reserve(db: D1Database, project: ChatProject) {
  const month = new Date().toISOString().slice(0, 7);
  // The owner can change plans, make the site private or redeploy during the R2 read.
  const result = await db.prepare(
    `INSERT INTO chat_usage (user_id, month, used)
     SELECT u.id, ?, 1 FROM projects p JOIN users u ON p.user_id = u.id
     WHERE p.id = ? AND p.active_deployment_id = ? AND u.id = ? AND u.plan = ?
       AND p.password_required = 0 AND p.sso_enabled = 0
     ON CONFLICT (user_id, month) DO UPDATE SET used = used + 1 WHERE used < ?`
  ).bind(month, project.id, project.deployment_id, project.user_id, project.plan, project.limit).run();
  return result.meta.changes === 1 ? month : null;
}

async function logQuestion(db: D1Database, project: string, result: ChatResult, created: string) {
  let page = null;
  if (result.page) {
    try {
      page = new URL(result.page, "https://site.invalid").pathname;
    } catch {
      // Ignore invalid page hints.
    }
  }
  await db.prepare(
    `INSERT INTO chat_questions (id, project_id, question, outcome, page, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(crypto.randomUUID(), project, result.question, result.outcome, page, created).run();
}

export async function hostedChat(
  request: Request, env: Env, slug: string, preview: boolean, waitUntil: (work: Promise<void>) => void,
) {
  const now = new Date().toISOString();
  const db = env.TOME_DB;
  const project = await chatProject(db, slug, now.slice(0, 7));
  if (!project) return new Response("Site not found", { status: 404, headers });
  if (preview || project.password_required || project.sso_enabled || !project.deployment_id) {
    return request.method === "GET"
      ? Response.json({ available: false }, { headers })
      : new Response(null, { status: 404, headers });
  }
  const apiKey = env.CHAT_API_KEY?.trim();
  const enabled = !!apiKey && !!project.has_chat && project.used < project.limit;
  const options = { deploymentId: project.deployment_id };
  const indexError = () => {
    console.error("Chat index lookup failed", slug);
    return undefined;
  };
  if (request.method === "GET") {
    const file = enabled && await activeFile(env, slug, "_tome/chat-index.json", { ...options, head: true }).catch(indexError);
    if (file === undefined) return Response.json({ available: false }, { status: 503, headers });
    return Response.json(file && !indexTooLarge(slug, file.size)
      ? { available: true, saved: true } : { available: false }, { headers });
  }
  const url = new URL(request.url);
  if (request.headers.get("Origin") !== url.origin || request.headers.get("Host") !== url.host) {
    return new Response(null, { status: 403, headers });
  }
  if (!enabled) return chatUnavailable();

  try {
    const retryAfter = await visitorRetryAfter(env, request, project.id, project.limit, now);
    if (retryAfter) {
      return new Response(null, { status: 429, headers: { ...headers, "Retry-After": String(retryAfter) } });
    }
  } catch {
    console.error("Chat visitor limiter failed");
    return new Response(null, { status: 503, headers });
  }

  const file = await activeFile(env, slug, "_tome/chat-index.json", options).catch(indexError);
  if (!file) return chatUnavailable();
  if (indexTooLarge(slug, file.size)) {
    await file.body.cancel().catch(indexError);
    return chatUnavailable();
  }

  let reservation: Promise<string | null> | undefined;
  const refund = async (result: ChatResult) => {
    // A disconnect can race the D1 write. Refund only if this request actually reserved.
    if (result.textSent || (result.providerRequested && result.outcome === "no_answer")) return;
    const month = await reservation;
    if (month) {
      await db.prepare("UPDATE chat_usage SET used = used - 1 WHERE user_id = ? AND month = ?")
        .bind(project.user_id, month).run();
    }
  };

  return createChatHandler({
    provider: env.CHAT_PROVIDER ?? "openai", model: env.CHAT_MODEL, apiKey, siteName: project.name,
    loadIndex: () => file.json<ChatIndex>(),
    async beforeProvider() {
      reservation = reserve(db, project).catch(() => {
        console.error("Chat quota check failed");
        return null;
      });
      return !!(await reservation);
    },
    onOutcome(result) {
      waitUntil(refund(result).catch(() => console.error("Chat refund failed")));
      waitUntil(logQuestion(db, project.id, result, now).catch(() => console.error("Chat logging failed")));
    },
  })(request);
}
