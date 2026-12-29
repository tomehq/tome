---
title: Single Sign-On (SSO)
description: Authenticate documentation visitors with OpenID Connect (OIDC) through your identity provider.
---

SSO lets you restrict access to your hosted documentation site to members of your organization. Visitors authenticate through your identity provider (IdP) before they can view any page.

Tome Cloud supports OpenID Connect (OIDC). SAML sign-in is disabled. If your site uses SAML, it stays private. Save an OIDC configuration to restore sign-in. Keep SSO enabled while you switch.

## Requirements

- Your site must be deployed to Tome Cloud
- A Team plan is required for SSO
- You need admin access to your identity provider to configure the integration

## Configuring OIDC

### 1. Register a client

In your IdP, create a new OIDC application with:

- **Redirect URI**: `https://<your-slug>.tome.center/api/sso/sites/<your-slug>/oidc/callback`
- **Scopes**: `openid email profile`
- **Grant type**: Authorization Code with PKCE

If visitors use a custom domain, register the callback on that domain too. The callback must use the same host where the visitor started sign-in.

### 2. Save the SSO config

```bash
curl -X POST https://api.tome.center/api/sso/config \
  -H "Authorization: Bearer <your-token>" \
  -H "Content-Type: application/json" \
  -d '{
    "projectSlug": "my-docs",
    "ssoType": "oidc",
    "oidcIssuer": "https://idp.example.com",
    "oidcClientId": "your-client-id",
    "oidcClientSecret": "your-client-secret",
    "allowedDomains": ["example.com"]
  }'
```

Tome uses OIDC Discovery (`/.well-known/openid-configuration`) to auto-detect your IdP's authorization, token, userinfo, and JWKS endpoints.

## Allowed email domains

The `allowedDomains` field restricts which email addresses can authenticate. If a user's email domain is not in the list, access is denied after authentication.

```json
"allowedDomains": ["example.com", "contractor.example.com"]
```

Omit `allowedDomains` or pass an empty array to allow any email that successfully authenticates with your IdP.

## Session management

After successful authentication, Tome sets an `HttpOnly` session cookie (`tome_sso_session`) that is valid for **8 hours**. The session is a signed JWT (HMAC-SHA256) containing the user's email and group memberships.

When the session expires or you replace the SSO configuration, the visitor is redirected to your IdP to re-authenticate.

## Managing SSO config

| Action | Method | Endpoint |
|--------|--------|----------|
| Create | `POST` | `/api/sso/config` |
| Read | `GET` | `/api/sso/config/:slug` |
| Delete | `DELETE` | `/api/sso/config/:slug` |

All management endpoints require a Bearer token from `tome login`.

## Combining with RBAC

If the project has [role assignments](/guides/rbac), only visitors with an assigned email address can read the site. The same rule applies to every page.
