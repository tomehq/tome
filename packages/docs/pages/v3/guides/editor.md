---
title: Web editor
description: Open a Markdown or MDX page, save a draft, and commit it to GitHub or open a pull request.
---

# Web editor

Open your project in the dashboard and select **Editor**.

Sign in with GitHub and connect your repository in the project settings. Install Tome Deploy on that repository. Your GitHub account needs write access.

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

**Source** shows the whole file, including the YAML frontmatter. Type `/` at the start of a line and choose a Markdown block or an MDX component template. The editor inserts text. It does not run MDX code.

**Visual** opens only when the editor can load and save the page without changing its text. Pages with MDX expressions, components, HTML or unsupported formatting open in Source. You can switch back to Source at any time.

In Visual, edit the title and description above the body. Use **Code** to insert a fenced block and specify a language, **Image** to insert an HTTP or HTTPS image address, or **Table** to insert a table.

## Save and restore drafts

Tome saves two seconds after you stop typing and before you switch pages. If saving fails, keep the page open and choose **Save now** to retry. You can also download the current text.

Open **History** and choose a timestamp to view a saved version. **Restore as draft** copies that text into the editor. Tome keeps up to 30 recent saves per page.

**Discard draft** removes your editor copy and its history after confirmation. The file on GitHub stays unchanged.

## Send changes to GitHub

- **Publish** commits the file to the connected branch. If branch protection blocks the commit, open a pull request.
- **Open pull request** commits the file to a new branch and opens a pull request against the connected branch. The draft remains in the editor.

If GitHub has a different version, compare the highlighted lines. Choose **Keep mine as a pull request** to propose your copy for review. Check the diff before merging, since your draft may omit changes made on GitHub. **Load theirs** discards your draft and history after confirmation and opens the repository version.

Older editor drafts stored the body and metadata separately. Tome asks you to compare a reconstructed draft with GitHub if the text differs. You can open a pull request or load the original file from GitHub.

A commit does not make a page live by itself. Your deployment workflow must build and deploy the updated branch. If you added a page, check whether you also need to add it to your navigation.
