---
"@tomehq/components": patch
"@tomehq/theme": patch
---

Fix a crash when opening MDX pages that use `<Tab>` inside `<Tabs>` or `<Step>` inside `<Steps>`. A single tab now shows its content. Spaces and blank lines between tabs or steps no longer shift tab labels or add empty steps.
