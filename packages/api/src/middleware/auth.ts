import { createMiddleware } from "hono/factory";
import type { Env, User } from "../types.js";

type AuthEnv = {
  Bindings: Env;
  Variables: { user: User };
};

export async function userForToken(db: D1Database, token: string) {
  const row = await db.prepare("SELECT * FROM users WHERE api_token = ?1 OR verified_token = ?1")
    .bind(token)
    .first<User & { verified_token: string | null }>();
  if (!row) return null;
  const { verified_token, ...user } = row;
  if (token === verified_token) user.needs_email_check = 0;
  return user;
}

export const auth = createMiddleware<AuthEnv>(async (c, next) => {
  const header = c.req.header("Authorization");
  if (!header?.startsWith("Bearer ")) {
    return c.json({ error: "Missing or invalid Authorization header" }, 401);
  }

  const token = header.slice(7);
  const result = await userForToken(c.env.TOME_DB, token);

  if (!result) {
    return c.json({ error: "Invalid API token" }, 401);
  }

  c.set("user", result);
  await next();
});
