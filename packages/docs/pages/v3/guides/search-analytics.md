---
title: Search and Feedback Analytics
sidebarTitle: Search & Feedback
description: See what readers visit, what they search for and which pages they rate.
---

## Tome Cloud

On the Cloud and Team plans, publish your site without an `analytics` setting. Tome Cloud adds the tracker when it serves the page, including on verified custom domains. You do not need a key. Previews and Community sites do not contribute to these reports.

To turn off Tome analytics, set `analytics: false` in `tome.config.js`, rebuild, and deploy. Tome Cloud stops adding the tracker to all pages and rejects new events, including those from older tabs. To turn tracking back on, remove the setting, rebuild, and deploy again.

Open the project in the dashboard as its owner. **Analytics** covers the last 30 days.

- **Overview** shows views, the sum of daily visitor estimates, top pages and external referrers. A return visit to a page adds a view. Jumping to a heading does not.
- **Search** shows the number of searches, frequent queries and queries with no results. The built-in search counts each completed search after a pause in typing. A reader can run several searches while typing one phrase.
- **Feedback** shows totals for each rating and the latest 50 responses with dates in UTC, page IDs and any comments. To collect comments, set `feedback: { textInput: true }` in `tome.config.js`. Readers can submit a comment or skip it. If they leave the page first, the widget sends only the rating.

If you use your own search UI, call `window.__tome?.trackSearch("install", 3)` after a search. For a custom rating button, call `window.__tome?.trackFeedback("guide/start", "down", "Needs an example")`. The built-in widgets already do this.

## What Tome stores about readers

Tome analytics stores the site, time, page path, external referrer origin, search text and result count, or the rated page, rating and optional comment. Searches and comments can contain personal information. Tome uses the site, UTC date, IP address and browser user agent to make a keyed hash. It stores the hash without the IP address or browser string and sets no analytics cookies. Readers who share an address and browser version can count as one visitor. The same reader on two days counts twice. The feedback widget also saves the rating in the reader's browser.

Tome keeps analytics events for 12 months. A daily job deletes older events. Turning off tracking leaves existing reports in place. Deleting a project deletes its analytics events immediately.

## Self-hosting and other providers

A self-hosted build sends no analytics to Tome by default. To send page views to Plausible or PostHog, choose one provider in `tome.config.js` and rebuild. This replaces the built-in tracker on Tome Cloud too. Use the provider's dashboard for page views. These integrations do not send searches or feedback to Tome. The provider's own privacy and cookie settings apply.

```js
export default {
  name: "My Docs",
  analytics: { provider: "plausible", key: "pa-YOUR_SCRIPT_ID" },
};
```

For [Plausible](https://plausible.io/docs/plausible-script), copy the `pa-...` ID from the script URL in your site settings. A domain also works with the older domain-based script. For [PostHog US Cloud](https://posthog.com/docs/libraries/js), use `analytics: { provider: "posthog", key: "phc_YOUR_PROJECT_TOKEN" }`. Use the public project token. Never put private keys in a site build.

## Older builds

Older builds can still post to `/api/analytics/event` from a public, paid Tome site or its verified custom domain over HTTPS. Tome identifies the site from the browser's origin. A public `analytics.key` no longer authorizes writes from arbitrary domains. For private sites and full navigation tracking, rebuild and deploy without the old `custom` setting. Rebuild sites that selected Plausible or PostHog to load the correct provider. Previously discarded feedback details cannot be recovered.
