---
title: Docs updates
description: Ask Tome Cloud to suggest documentation edits after a pull request merges.
---

Docs updates is off by default. When you turn it on, Tome checks pull requests merged into your connected branch, including changes from forks. If existing pages need edits, Tome opens a separate pull request and builds a preview before you review it. **The preview is public unless your site is protected.**

**A person must review the changes before merging.** Check the examples, links and any code in Markdown or MDX.

## Turn checks on or off

1. As the project owner, connect the repository under **GitHub Integration** in the Tome Cloud dashboard.
2. Give the Tome Deploy GitHub App read access to **Metadata** and write access to **Contents** and **Pull requests**.
3. Under **Docs updates**, turn on **Check merged pull requests**.

Turn the same switch off to stop checks. Changing the repository or branch turns it off too. This leaves existing pull requests alone.

To check an earlier merge, enter its pull request number and select **Start check**. Tome picks up waiting checks every 15 minutes. Reload the project to see the latest results.

If you entered the number before the merge, Tome checks it again when GitHub reports the merge. If a plan change interrupted a waiting check, use **Start check** again.

Tome retries GitHub rate limits automatically. If a check fails, fix the reported problem and select **Retry** while attempts remain. Tome allows up to six attempts per check, including automatic retries.

## What leaves the repository

Tome sends the merged pull request’s title, description and filtered code changes to the AI provider named in the dashboard (OpenAI or Anthropic). It also sends page paths and text from up to five pages it may edit. Tome limits long inputs and filters out common secret files, generated files and binary files. Tome also filters common credentials from the pull request text and code changes. The filter can miss secrets and does not scan the docs pages. Keep secrets out of pull requests, code and docs.

The Worker uses `CHAT_PROVIDER` and `CHAT_API_KEY`. Without the key, checks are unavailable. Set `DOCS_MODEL` to use a different model from `CHAT_MODEL`.

## Limits and review

Cloud includes 20 checks per account per UTC month. Team includes 100. Checks stop at the limit. A check counts once when Tome asks the provider, even if no edits are needed. Retries do not count again. If Tome skipped a merge because you reached the limit, use **Start check** next month.

Tome skips branches starting with `tome/`, docs-only changes and changes with no readable code left after filtering. These do not use a check.

Tome edits existing pages only. It skips a page if the proposed edits change HTML or executable MDX, or if it cannot parse the page. Code samples in fenced blocks and inline code are allowed.

Tome puts the edits in one commit on `tome/docs-<number>`. It never writes to the connected branch, changes files outside the docs folders or merges the pull request.
