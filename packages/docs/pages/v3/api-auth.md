---
title: Authentication
description: Define credentials for the API playground with OpenAPI security requirements.
icon: lock
---

## Configure the spec

Define each scheme under `components.securitySchemes`. Apply it with `security` at the top level or on a single operation. This example lets readers choose a bearer token or an API key.

```yaml
components:
  securitySchemes:
    Token:
      type: http
      scheme: bearer
    ClientKey:
      type: apiKey
      in: header
      name: X-API-Key
security:
  - Token: []
  - ClientKey: []
```

Put two schemes in the same list entry to require both. An operation can override the site-wide requirements. Use `security: []` for a public operation or add `{}` as an alternative for anonymous access.

| OpenAPI scheme | What to enter |
|---|---|
| HTTP bearer | Paste the token without the `Bearer` prefix. |
| HTTP basic | Enter a username and password. Tome sends a Base64-encoded `Authorization` header. |
| API key | Enter the value for the named header or query parameter. Browsers cannot set the `Cookie` header. For cookie keys, use the cURL sample. |
| OAuth 2 or OpenID Connect | Obtain an access token from your provider and paste it into the playground. Tome sends a bearer token. It does not sign you in or refresh tokens. |

## Configure a fallback

If the spec has no applicable `security` declaration, use `api.auth` in `tome.config.js`. Readers can leave this field blank to call public endpoints.

```javascript
export default {
  api: {
    spec: "./openapi.yaml",
    auth: { type: "apiKey", header: "X-Client-Key" },
  },
};
```

Use `"bearer"` or `"oauth2"` for a pasted bearer token. The default header is `Authorization` for tokens and `X-API-Key` for keys.

## Protect credentials

Check the target server before sending. Use HTTPS and test credentials. The browser sends requests directly to that server. Tome keeps credentials in memory and uses placeholders in samples. Query keys are part of the API request URL and can appear in server logs. Never put real credentials in your spec, examples or config.
