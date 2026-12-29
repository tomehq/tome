---
"@tomehq/core": patch
"@tomehq/cli": patch
---

Fix core imports and restore link checking during `tome build`. If you use `strictLinks`, broken links that went unreported before can now fail your build. The build also fails if strict checking cannot run.

Headings in MDX pages now have IDs, so you can link to them.
