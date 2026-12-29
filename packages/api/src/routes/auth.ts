import { Hono } from "hono";
import { userForToken } from "../middleware/auth.js";
import type { Env, User } from "../types.js";

const authRoutes = new Hono<{ Bindings: Env; Variables: { user: User } }>();

interface GitHubEmail {
  email: string;
  primary: boolean;
  verified: boolean;
}

/**
 * Choose the email that identifies a GitHub user's Tome account.
 * Only verified emails count, because this email gives access to the account that has it.
 */
function pickVerifiedEmail(emails: GitHubEmail[], profileEmail?: string | null): string | undefined {
  const verified = emails.filter((e) => e.verified === true);
  // Older Tome accounts used the public profile email, even when it wasn't primary.
  const chosen = verified.find((e) => e.email === profileEmail)
    ?? verified.find((e) => e.primary)
    ?? verified[0];
  return chosen?.email;
}

// ── GET /providers — list available OAuth providers ────
authRoutes.get("/providers", async (c) => {
  const providers: Array<{ id: string; name: string; authorizeUrl: string }> = [];

  // Build redirect URI from request origin, falling back to production
  const origin = c.req.header("origin") || c.req.header("referer")?.replace(/\/+$/, "") || "https://tome.center";
  const redirectUri = `${origin}/dashboard`;
  const encodedRedirect = encodeURIComponent(redirectUri);

  if (c.env.GITHUB_CLIENT_ID) {
    providers.push({
      id: "github",
      name: "GitHub",
      authorizeUrl: `https://github.com/login/oauth/authorize?client_id=${c.env.GITHUB_CLIENT_ID}&redirect_uri=${encodedRedirect}&scope=user:email&state=github`,
    });
  }

  if (c.env.GOOGLE_CLIENT_ID) {
    providers.push({
      id: "google",
      name: "Google",
      authorizeUrl: `https://accounts.google.com/o/oauth2/v2/auth?client_id=${c.env.GOOGLE_CLIENT_ID}&redirect_uri=${encodedRedirect}&response_type=code&scope=email+profile&state=google`,
    });
  }

  return c.json({ providers, emailEnabled: true });
});

// ── POST /oauth/callback — exchange OAuth code for API token ────
authRoutes.post("/oauth/callback", async (c) => {
  const { provider, code, redirectUri } = await c.req.json<{
    provider: string;
    code: string;
    redirectUri: string;
  }>();

  if (!provider || !code) {
    return c.json({ error: "Missing provider or code" }, 400);
  }

  let existingUser: User | null = null;
  let email: string;
  let verified: boolean | undefined = true;
  let name: string | null = null;
  let avatarUrl: string | null = null;
  let githubUserId: number | null = null;

  try {
    if (provider === "github") {
      if (!c.env.GITHUB_CLIENT_ID || !c.env.GITHUB_CLIENT_SECRET) {
        return c.json({ error: "GitHub OAuth not configured" }, 501);
      }

      // Exchange code for access token
      const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          client_id: c.env.GITHUB_CLIENT_ID,
          client_secret: c.env.GITHUB_CLIENT_SECRET,
          code,
          redirect_uri: redirectUri,
        }),
      });
      const tokenData = await tokenRes.json() as { access_token?: string; error?: string; error_description?: string };

      if (tokenData.error || !tokenData.access_token) {
        return c.json({ error: tokenData.error_description || "GitHub auth failed" }, 400);
      }

      // Fetch user profile
      const userRes = await fetch("https://api.github.com/user", {
        headers: { Authorization: `Bearer ${tokenData.access_token}`, "User-Agent": "Tome/1.0" },
      });
      const userData = await userRes.json() as { id?: number; email?: string | null; name?: string; login?: string; avatar_url?: string };
      if (!userData.id) {
        throw new Error(`GitHub returned no account id (${userRes.status})`);
      }

      githubUserId = userData.id;
      existingUser = await c.env.TOME_DB.prepare("SELECT * FROM users WHERE github_user_id = ?")
        .bind(githubUserId).first<User>();

      let emails: GitHubEmail[] | undefined;
      try {
        const response = await fetch("https://api.github.com/user/emails", {
          headers: { Authorization: `Bearer ${tokenData.access_token}`, "User-Agent": "Tome/1.0" },
        });
        if (!response.ok) throw new Error(`GitHub answered ${response.status} to the email request`);
        const data = await response.json();
        if (!Array.isArray(data) || data.some(entry => typeof entry?.email !== "string")) {
          throw new Error("GitHub returned an invalid email list");
        }
        emails = data;
      } catch (error) {
        if (!existingUser) throw error;
      }

      if (existingUser) {
        // A linked ID still owns its projects even when GitHub cannot confirm the address.
        email = existingUser.email;
        verified = emails?.some(e => e.verified === true && e.email.trim().toLowerCase() === email.trim().toLowerCase());
      } else {
        const address = pickVerifiedEmail(emails ?? [], userData.email);
        if (!address) {
          return c.json({ error: "No verified email found on GitHub account. Verify an email address on GitHub, then sign in again." }, 400);
        }
        email = address;
      }
      name = userData.name || userData.login || null;
      avatarUrl = userData.avatar_url || null;

    } else if (provider === "google") {
      if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) {
        return c.json({ error: "Google OAuth not configured" }, 501);
      }

      // Exchange code for access token
      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: c.env.GOOGLE_CLIENT_ID,
          client_secret: c.env.GOOGLE_CLIENT_SECRET,
          code,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
      });
      const tokenData = await tokenRes.json() as { access_token?: string; error?: string; error_description?: string };

      if (tokenData.error || !tokenData.access_token) {
        return c.json({ error: tokenData.error_description || "Google auth failed" }, 400);
      }

      // Fetch user info
      const userRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const userData = await userRes.json() as { email?: string; verified_email?: boolean; name?: string; picture?: string };

      if (!userData.email) {
        return c.json({ error: "No email found on Google account" }, 400);
      }
      if (userData.verified_email !== true) {
        return c.json({ error: "The email on this Google account is not verified. Verify it with Google, then sign in again." }, 400);
      }

      email = userData.email;
      name = userData.name || null;
      avatarUrl = userData.picture || null;

    } else {
      return c.json({ error: "Unknown provider" }, 400);
    }

    existingUser ??= await c.env.TOME_DB.prepare("SELECT * FROM users WHERE email = ?")
      .bind(email).first<User>();

    if (existingUser) {
      if (githubUserId !== null && existingUser.github_user_id !== githubUserId) {
        // Guard the write too, in case two first sign-ins race for this email.
        const link = await c.env.TOME_DB.prepare(
          `UPDATE users SET github_user_id = ?, updated_at = datetime('now')
           WHERE id = ? AND (github_user_id IS NULL OR github_user_id = ?)`,
        ).bind(githubUserId, existingUser.id, githubUserId).run();
        if (link.meta.changes === 0) {
          return c.json({ error: "This email is already linked to a different GitHub account." }, 409);
        }
      }

      let token = existingUser.api_token;
      if (verified && existingUser.needs_email_check) {
        // Concurrent sign-ins share one token. The original stays limited to owned projects.
        const issued = await c.env.TOME_DB.prepare(
          "UPDATE users SET verified_token = coalesce(verified_token, ?) WHERE id = ? RETURNING verified_token",
        ).bind(`tome_${crypto.randomUUID().replace(/-/g, "")}`, existingUser.id).first<string>("verified_token");
        if (!issued) throw new Error("Could not issue a verified token.");
        token = issued;
      } else if (verified === false) {
        await c.env.TOME_DB.prepare("UPDATE users SET needs_email_check = 1 WHERE id = ?")
          .bind(existingUser.id).run();
      }

      const updates: string[] = [];
      const values: string[] = [];
      if (name && !existingUser.name) {
        updates.push("name = ?");
        values.push(name);
      }
      if (avatarUrl && !existingUser.avatar_url) {
        updates.push("avatar_url = ?");
        values.push(avatarUrl);
      }
      if (updates.length > 0) {
        updates.push("updated_at = datetime('now')");
        await c.env.TOME_DB.prepare(
          `UPDATE users SET ${updates.join(", ")} WHERE id = ?`
        ).bind(...values, existingUser.id).run();
      }

      return c.json({
        token,
        userId: existingUser.id,
        email: existingUser.email,
      });
    }

    // Create new user
    const id = crypto.randomUUID();
    const token = `tome_${crypto.randomUUID().replace(/-/g, "")}`;

    await c.env.TOME_DB.prepare(
      "INSERT INTO users (id, email, name, avatar_url, api_token, github_user_id) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(id, email, name, avatarUrl, token, githubUserId).run();

    return c.json({ token, userId: id, email });

  } catch (err) {
    console.error("OAuth callback error:", err);
    return c.json({ error: "Authentication failed" }, 500);
  }
});

// ── POST /token — validate an existing API token (CLI auth check) ────
authRoutes.post("/token", async (c) => {
  const { token } = await c.req.json<{ token?: string }>();

  if (!token) {
    return c.json({ error: "Sign in with GitHub or Google to create an account" }, 400);
  }

  // Validate an existing token (CLI uses this to verify their saved token)
  if (typeof token !== "string" || !token.startsWith("tome_")) {
    return c.json({ error: "Invalid token format" }, 400);
  }

  const user = await userForToken(c.env.TOME_DB, token);

  if (!user) {
    return c.json({ error: "Invalid token" }, 401);
  }

  return c.json({ token, userId: user.id, email: user.email });
});

// ── GET /me — return current user info (requires auth) ──
authRoutes.get("/me", async (c) => {
  const user = c.get("user");

  return c.json({
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatar_url,
    plan: user.plan,
    hasBillingAccount: Boolean(user.stripe_customer_id),
    needsEmailCheck: Boolean(user.needs_email_check),
    createdAt: user.created_at,
  });
});

export { authRoutes };
