---
title: Plans and limits
description: Compare Tome Cloud plans, see which limits your projects share and learn how to change or cancel a subscription.
---

Tome is free and open source. You can host the site you build anywhere. On Tome Cloud, you pay only if you need more capacity or extra services.

| Tome Cloud | Community | Cloud | Team |
| --- | --- | --- | --- |
| Monthly price | Free | $19.99 | $49.99 |
| Deploys per month | 10 | Unlimited | Unlimited |
| Custom domains | 0 | 1 | Unlimited |
| Editors per project | 1 | 3 | Unlimited |
| Storage | 100 MB | 1 GB | 10 GB |
| Built-in analytics | No | Yes | Yes |
| AI chat answers per month | 0 | 500 | 2,000 |
| Docs updates (pull request checks per month) | 0 | 20 | 100 |
| Single sign-on (OpenID Connect) | No | No | Yes |
| Password protection | Yes | Yes | Yes |

Your projects share the limits on your account, except for editors. Monthly limits reset at 00:00 UTC on the first day of each month.

## When you reach a limit

- **Deploys.** Each successful deploy counts, including previews. Community also allows 100 upload starts per month, including uploads that fail. At either limit, Tome blocks new deploys until the next month or an upgrade.
- **Storage.** Live sites and active previews share the storage allowance. Tome counts 1 GB as 1,000 MB. Tome excludes the version you replace and older versions saved for restore. If the new build would exceed the limit, the current site stays live. Reduce the build size or remove a preview and try again. You can still restore a saved version.
- **Custom domains.** At the limit, you must remove a domain or upgrade before adding another.
- **Editors.** The project creator, other owners, admins and editors count. Viewers don’t. At the limit, you can’t add or promote another person to an editing role. After a downgrade, the creator and the earliest members within the limit keep editing access.
- **[AI chat](/guides/ai-search).** Hosted chat works only on public production sites. At the limit, chat disappears until the next month. Readers can still use keyword search.
- **[Docs updates](/guides/docs-updates).** A check counts once when Tome asks the provider to review a merged pull request, even if it suggests no edits. At the limit, Tome skips new checks. Next month, use **Start check** for a skipped pull request. Retries don’t count twice.

## Without Tome Cloud

Run `tome build` and publish the contents of `out/` on any static host. You can use Pagefind search, themes, MDX components and OpenAPI references. You can also configure Algolia with your own account.

To [host AI chat yourself](/guides/ai-search#host-chat-yourself), run a server or function with your own provider key. Your host and AI provider may charge you.

## Change or cancel your plan

Open **Billing** in the Tome Cloud dashboard. On Community, choose **Upgrade to Cloud**. On Cloud, choose **Upgrade to Team**. Confirm the change in Stripe.

Your first subscription includes a 14-day trial. Changing plans during the trial keeps the original end date. Resubscribing doesn’t start another trial.

To downgrade or cancel, choose **Manage Billing** and review the options in Stripe. If the option you need is missing, select **Contact support** on the Billing page. When your last subscription ends, your account returns to Community.
