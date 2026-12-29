---
title: API Reference Setup
description: How to generate an interactive API reference from an OpenAPI specification in Tome.
icon: code
---

Tome generates an API reference from an OpenAPI specification. The reference includes endpoint documentation, request/response schemas, and an interactive playground for testing endpoints.

## 1. Add your OpenAPI spec

Place your OpenAPI spec file (JSON or YAML) in your project:

```text
my-docs/
├── openapi.yaml      # Your API spec
├── tome.config.js
└── pages/
```

## 2. Configure Tome

Add the `api` section to your config:

```javascript
export default {
  name: "My API Docs",
  api: {
    spec: "./openapi.yaml",
    playground: true,
  },
};
```

### Options

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `spec` | string | — | Path to your OpenAPI spec file (required) |
| `playground` | boolean | `true` | Enable the interactive API playground |
| `path` | string | `/api` | Reference page route |
| `baseUrl` | string | Spec servers | Override the server for all requests and samples |
| `auth.type` | string | — | Fallback when the spec omits security requirements. Use `"apiKey"` for a header key or `"bearer"` and `"oauth2"` for a pasted token. |
| `auth.header` | string | — | Header name for the auth token |

## 3. View the reference

Open **API Reference** in the navigation. To place it in a specific group, add `"api-reference"` to that group's `pages`. If a docs page already uses the reference route, Tome keeps that page and warns you to set `api.path` to a different route. The build includes an HTML file for the route and lists it in the sitemap when the site has a base URL.

If a page already has the ID `api-reference`, rename the page file. Changing `api.path` only changes the URL.

Tome shortens deeply nested schemas and schemas with many references. A field may show only its type or `{}`. Check the original spec for the full schema.

## 4. Send a request

Expand an endpoint and select **Try it out**. Check the server, parameters and request body. Enter any credentials, then select **Send Request**. Requests go directly to the API. The playground omits cookies and stops at redirects. For cross-origin requests, configure CORS on the API server.

You can send JSON, plain text, URL-encoded forms and multipart forms with files. The playground cannot send XML or raw binary bodies. For unsupported body types, samples show the URL and headers only.

Tome reads security requirements from the spec. For OAuth 2 and OpenID Connect, paste an access token obtained elsewhere. Tome does not run a sign-in flow.

Code samples follow your edits and use placeholders for credentials. Choose cURL, JavaScript, Python, Go, Java or C#. Python samples use Requests. File uploads use Node.js in JavaScript and OkHttp in Java.

Use OpenAPI 3.0 or 3.1 in JSON or YAML. Tome handles nullable parameters and multipart files with `contentMediaType` in OpenAPI 3.1. Convert Swagger 2.x specs to OpenAPI 3 first.
