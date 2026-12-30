---
title: Role-Based Access Control
sidebarTitle: Roles & Permissions
description: Share the web editor and control who can read a site with SSO.
---

## Editor access

Open **Team Members** in the project dashboard. Enter a verified GitHub or Google email, choose a role and select **Add or update**. Email matching ignores case and surrounding spaces. You can share the [web editor](/guides/editor) without SSO.

| Role | Permissions |
| --- | --- |
| Viewer | Read the site through SSO. |
| Editor | Edit drafts, comment, resolve discussions and publish with GitHub write access. |
| Admin or assigned owner | All editor permissions. List roles and manage viewers and editors through the API. |
| Project creator | Manage every role and all project settings. Delete any comment. |

Assigning the owner role does not transfer the project. Only the creator controls deployments, domains, billing, settings, SSO, analytics, the chat log, passwords and project deletion.

The creator counts as one member. Community allows one member per project, Cloud allows three and Team has no limit. Viewers do not count. After a downgrade, the creator and the earliest members within the limit keep editor access. Other assignments stay on file.

## Site access

With [SSO](/guides/sso), anyone who signs in through your identity provider and meets your domain restrictions can read the site by default. Once you assign a project role, only the project creator and people with a role can read it. Removing the last assignment restores access for all eligible SSO visitors.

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

The project creator can give a teammate access in the dashboard or through the API. Admins and assigned owners can grant or remove the editor and viewer roles through the API.

Only the project creator can grant, change or remove an `admin` or `owner` assignment. The creator can read the site by signing in through SSO with the email address on their Tome account.
