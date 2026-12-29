---
"@tomehq/components": patch
"@tomehq/theme": patch
---

Fix a crash when opening MDX pages that use `<Tab>` inside `<Tabs>`. A single tab now shows its content, and spaces between tabs no longer shift the content to the wrong label.
