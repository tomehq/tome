---
title: Endpoints
description: How Tome renders API endpoints from your OpenAPI spec — methods, parameters, schemas, and the interactive playground.
icon: globe
---

Tome renders each API operation from your OpenAPI spec as a structured endpoint section with method badges, parameter tables, request/response schemas, and an optional interactive playground.

## Endpoint layout

Each endpoint displays:

1. **Method badge** — Color-coded (GET, POST, PUT, DELETE, PATCH)
2. **Path** — The endpoint URL with path parameters highlighted
3. **Description** — From the operation's `summary` and `description` fields
4. **Parameters** — Path, query, and header parameters in a table
5. **Request body** — Schema rendered with types and descriptions
6. **Responses** — Status codes with response schemas

## Tag grouping

Endpoints are organized by their OpenAPI tags. Each tag becomes a section heading:

```yaml
paths:
  /users:
    get:
      tags: [Users]
      summary: List all users
  /users/{id}:
    get:
      tags: [Users]
      summary: Get user by ID
  /projects:
    get:
      tags: [Projects]
      summary: List projects
```

This generates two groups: "Users" with two endpoints and "Projects" with one.

## Parameter rendering

Parameters are rendered in a table with type information:

| Name | Type | In | Required | Description |
|------|------|----|----------|-------------|
| `id` | string | path | yes | The user ID |
| `limit` | integer | query | no | Max results (default: 20) |
| `offset` | integer | query | no | Pagination offset |

## Try an endpoint

Open an endpoint to see its schemas and code samples. Select **Try it out**. Check the server and edit the example before sending. These requests can change real data.

1. Choose the server and enter any credentials. The spec supplies server variable defaults. Set `api.baseUrl` to direct all requests and samples to one server. A base URL ending in `/v2` keeps that prefix.
2. Fill in required parameters. For a query array, enter a JSON array such as `["red","blue"]` or separate values with commas. For an object, enter JSON such as `{"status":"open"}`.
3. Choose a content type if the endpoint offers several. Edit JSON or plain text, fill in form fields, or select a file for a multipart binary field. Tome uses the example from the spec or builds a starting value from the schema. Supply an explicit example for complex constraints. The playground cannot send XML or raw binary bodies.
4. Select **Send Request**. **Cancel** stops the browser from waiting. It cannot undo a change on the server.

The response includes the status, elapsed time and headers the browser exposes. Tome formats JSON and shows the first 256 KiB of text. You can preview common raster images or download files up to 8 MiB. Use cURL for larger responses.

The playground sends no cookies and does not follow redirects. For cross-origin requests, the API must allow the docs site's origin, method and headers through CORS. A browser error can mean the response was blocked after the server processed the request. Check for changes before retrying. To run a request outside the browser, select **cURL**, copy the command and replace the credential and file placeholders.
