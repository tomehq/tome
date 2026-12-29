---
"@tomehq/core": patch
---

Preview deployments now require a preview URL from the API before uploading files. This prevents older servers from publishing previews to production.

Use `deployPreview()` and read `previewUrl` from its result. The API builds `https://{project}--{branch}.tome.center` and shortens long branch names with a hash. The `getPreviewUrl` and `slugifyBranch` exports have been removed.
