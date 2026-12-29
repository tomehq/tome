---
"@tomehq/core": patch
"@tomehq/cli": patch
"@tomehq/theme": patch
---

The CLI retries interrupted file uploads up to three times and sends the correct file paths from Windows.

If a reader has an old tab open after a deployment and the next page’s code no longer loads, Tome opens that page in a fresh browser request. It tries once to avoid a reload loop.
