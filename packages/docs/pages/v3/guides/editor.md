---
title: Web editor
description: Open a Markdown or MDX page, save a draft, and commit it to GitHub or open a pull request.
---

# Web editor

Open your project in the dashboard and select **Editor**. For a shared project, select **Open editor**.

## Share the editor

The project creator can add people under **Team Members**. Use the email they verified with GitHub or Google. Choose **Editor**, **Admin** or **Owner**. A viewer can only read an SSO site. See [project roles](/guides/rbac) for limits and permissions.

If a shared project is missing, sign out and sign in with the account that verifies your email address. If your account predates email checks, Tome gives you a separate token for your own and shared projects. Your saved deploy token still works for your own projects. You can keep using it in CI.

## Connect GitHub

The project creator connects the repository in project settings and installs Tome Deploy. Everyone who opens the editor for that project must sign in with GitHub and have write access to that repository.

The editor uses these GitHub App permissions on the repository.

| Permission | Access | Purpose |
| --- | --- | --- |
| Metadata | Read | Check your access |
| Contents | Read and write | Read files, create branches and commit changes |
| Pull requests | Read and write | Open pull requests |

If you have no connected repository, you can create drafts and **Download** a file. To publish it yourself, put it in your local pages folder and run your usual build and deploy process.

## Open or create a page

The sidebar lists Markdown and MDX files from the connected branch, including pages under a docs subfolder. A draft badge means the editor has an unpublished copy. Select a path to open it.

Choose **New** to create a page. If the repository has several pages folders, select the folder first. Use a relative path such as `guides/Setup.mdx`. The editor adds `.md` if you leave off the extension.

## Choose how to edit

**Source** shows the whole file, including the YAML frontmatter. Slash commands work in Source only. Type `/` at the start of a line and choose a Markdown block or an MDX component template. The editor inserts text. It does not run MDX code.

**Visual** checks each block separately. You can edit a paragraph next to a table or an MDX component. Tome keeps the original source of untouched blocks, including the space between them. It may reformat a block you edit.

Locked blocks show their source in place. These include HTML, MDX, code fences with extra settings and any block that could lose content. Switch to **Source** to edit, move or delete them. If Tome can’t read the page safely or every block is locked, it opens in Source.

If Tome can’t save an edit as Markdown, it pauses saving and keeps the text in Visual. Copy the text you want to keep, undo the edit and make the change in Source.

In Visual, edit the title and description above the body. Use **Code** to insert a fenced block and specify a language, **Image** to insert an HTTP or HTTPS image address, or **Table** to insert a table.

## Comments

Select text in **Visual** or **Source**, then choose **Comment**. Leave the text unselected to comment on the whole page. Choose **Post comment**. Comments stay out of Markdown and do not trigger a save.

The page list shows how many discussions are open. Choose **Comment** to read them. Select a quote to jump to its passage. If Tome cannot identify it, you’ll see “This text has changed.”

Choose **Reply** to continue a discussion or **Resolve** to close it. Choose **Resolved** to read closed discussions or reopen one. You can edit and delete your own comments. The project creator can delete anyone’s comment. Replies stay visible.

Comments belong to the file path. If you rename or move a file on GitHub, the comments stay at the old path.

A page can hold 50 comments including replies. Each can contain up to 5,000 characters. Comments refresh when you open a page, change a comment or return to the window.

## Save and restore drafts

Pages can contain up to 1 MiB of UTF-8 text, including frontmatter. Tome saves two seconds after you stop typing and before you switch pages. If a save request fails, keep the page open and choose **Save now** to retry. You can also download the current text.

Edits are not live. If someone else saves first, the conflict message names the last person who saved in Tome. If Tome loaded a change from GitHub, the message says “This page has changed.” Choose **Download** to keep your edits, then **Load newer version**. Apply your changes to that version.

Open **History** and choose a timestamp to view a saved version. **Restore as draft** copies that text into the editor. Tome keeps up to 30 versions per page. Autosaves within ten minutes of the first save update the same version. Tome keeps the text you started with and the last published version separately.

**Discard draft** removes your editor copy and its history after confirmation. The file on GitHub stays unchanged and keeps its comments. If the draft is the only copy of the page, discarding it also deletes the comments.

## Send changes to GitHub

- **Publish** commits the file to the connected branch. If branch protection blocks the commit, open a pull request.
- **Open pull request** commits the file to a new branch and opens a pull request against the connected branch. The draft remains in the editor.

If GitHub has a different version, compare the highlighted lines. Choose **Keep mine as a pull request** to propose your copy for review. Check the diff before merging, since your draft may omit changes made on GitHub. **Load theirs** discards your draft and history after confirmation and opens the repository version.

Older editor drafts stored the body and metadata separately. Tome asks you to compare a reconstructed draft with GitHub if the text differs. You can open a pull request or load the original file from GitHub.

A commit does not make a page live by itself. Your deployment workflow must build and deploy the updated branch. If you added a page, check whether you also need to add it to your navigation.
