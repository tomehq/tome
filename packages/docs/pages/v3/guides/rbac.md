---
title: Role-Based Access Control
description: Restrict access to an SSO site by assigning project roles to email addresses.
---

By default, anyone who signs in through your identity provider and meets your domain restrictions can read the site. Once you assign a project role, only visitors whose email address has a role can read it. Removing the last assignment restores access for all eligible SSO visitors.

## Requirements

- Your site must be deployed to Tome Cloud
- [SSO](/guides/sso) must be enabled (RBAC uses the authenticated email to look up roles)

## Site access

All four roles (`viewer`, `editor`, `admin`, and `owner`) grant read access to the entire site. Tome Cloud does not enforce the `access` field in page frontmatter. Keep content that needs different permissions on a separate site.

## Assigning roles

Use the Tome Cloud API to assign roles to email addresses:

### Add or update a role

```bash
curl -X POST https://api.tome.center/api/roles \
  -H "Authorization: Bearer <your-token>" \
  -H "Content-Type: application/json" \
  -d '{
    "projectSlug": "my-docs",
    "email": "alice@example.com",
    "role": "editor"
  }'
```

If the email already has a role, it is updated to the new value.

### List roles for a project

```bash
curl https://api.tome.center/api/roles/my-docs \
  -H "Authorization: Bearer <your-token>"
```

Returns all role assignments with email, role, and creation date.

### Remove a role

```bash
curl -X DELETE https://api.tome.center/api/roles \
  -H "Authorization: Bearer <your-token>" \
  -H "Content-Type: application/json" \
  -d '{
    "projectSlug": "my-docs",
    "email": "alice@example.com"
  }'
```

## Who can manage roles

The project creator and users with the `admin` or `owner` role can assign, list, or remove roles. To read the hosted site when roles are assigned, the project creator also needs a role for their SSO email address.
