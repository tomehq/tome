---
"@tomehq/core": patch
"@tomehq/theme": patch
---

Include analytics and plugin head tags on nested pages. Count in-app page visits and send page views to the selected Plausible or PostHog provider. On Cloud and Team sites, the built-in dashboard now shows searches without results and reader ratings with their date, page and optional comment.

The feedback widget remembers ratings in the browser. If readers leave before submitting a comment, it tries to send just the rating.

To turn off Tome analytics, set `analytics: false` in `tome.config.js`, rebuild and deploy. Tome Cloud removes events older than 12 months when it records a new event. Deleting a project also deletes its analytics events.
