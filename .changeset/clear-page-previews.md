---
"@tomehq/core": patch
---

Tome now sets the page language and adds link previews to public pages. Set `baseUrl` to include absolute links in previews and canonical tags, including on the home page. Tome keeps your existing home page tags, fixes the Tome links in `robots.txt` and `skill.md`, and stops advertising a search page that does not exist.

Contents links and shared links now jump to headings such as "Title", "Name", "Images" and "Plugins" in Markdown pages. Their link targets were removed before.
