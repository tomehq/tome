export interface Env {
  TOME_BUCKET: R2Bucket;
  TOME_DB: D1Database;
  CHAT_API_KEY?: string;
  CHAT_PROVIDER?: "openai" | "anthropic";
  CHAT_MODEL?: string;
  DOCS_MODEL?: string;
  MCP_RATE_LIMIT?: RateLimit;
  CHAT_RATE_LIMIT?: RateLimit;
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  CLOUDFLARE_API_TOKEN: string;
  CLOUDFLARE_ZONE_ID: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GITHUB_APP_ID: string;
  GITHUB_APP_PRIVATE_KEY: string;
  GITHUB_APP_WEBHOOK_SECRET: string;
  SSO_SESSION_SECRET: string;
  ENVIRONMENT: string;
}

export interface User {
  id: string;
  email: string;
  name: string | null;
  avatar_url: string | null;
  api_token: string;
  needs_email_check?: number;
  stripe_customer_id: string | null;
  plan: string;
  /** Set only from GitHub's own answer at GitHub sign-in. Empty for users who never signed in with GitHub. */
  github_user_id?: number | null;
  created_at: string;
  updated_at: string;
}
