import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath, URL } from "node:url";
import { getPlatformProxy, unstable_splitSqlQuery as splitSqlQuery } from "wrangler";
import type { Env } from "../types.js";

export async function createLocalEnv(
  beforeMigration?: (file: string, env: Env) => Promise<void>,
): Promise<{ env: Env; dispose: () => Promise<void> }> {
  const { env: bindings, dispose } = await getPlatformProxy<Env>({
    configPath: fileURLToPath(new URL("../../wrangler.toml", import.meta.url)),
    persist: false,
    remoteBindings: false,
  });

  const env: Env = {
    TOME_DB: bindings.TOME_DB,
    TOME_BUCKET: bindings.TOME_BUCKET,
    MCP_RATE_LIMIT: bindings.MCP_RATE_LIMIT,
    CHAT_RATE_LIMIT: bindings.CHAT_RATE_LIMIT,
    CHAT_PROVIDER: bindings.CHAT_PROVIDER,
    CHAT_MODEL: bindings.CHAT_MODEL,
    ENVIRONMENT: "test",
    STRIPE_SECRET_KEY: "fake",
    STRIPE_WEBHOOK_SECRET: "fake",
    CLOUDFLARE_API_TOKEN: "fake",
    CLOUDFLARE_ZONE_ID: "fake",
    GITHUB_CLIENT_ID: "fake",
    GITHUB_CLIENT_SECRET: "fake",
    GOOGLE_CLIENT_ID: "fake",
    GOOGLE_CLIENT_SECRET: "fake",
    GITHUB_APP_ID: "fake",
    GITHUB_APP_PRIVATE_KEY: "fake",
    GITHUB_APP_WEBHOOK_SECRET: "fake",
    SSO_SESSION_SECRET: "fake",
  };

  try {
    await migrateLocalDb(env.TOME_DB, file => beforeMigration?.(file, env));
    return { env, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}

export async function migrateLocalDb(db: D1Database, before?: (file: string) => Promise<void> | undefined) {
  const migrations = new URL("../../migrations/", import.meta.url);
  for (const file of (await readdir(migrations)).sort()) {
    if (!file.endsWith(".sql")) continue;
    await before?.(file);
    const sql = await readFile(new URL(file, migrations), "utf8");
    await db.batch(splitSqlQuery(sql).map(s => db.prepare(s)));
  }
}
