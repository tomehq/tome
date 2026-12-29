---
title: Feedback Widget
description: Collect page-level feedback from readers with built-in thumbs up/down and optional text input.
---

Tome includes a feedback widget at the bottom of every documentation page. Readers can rate pages with a thumbs up or thumbs down, helping you identify content that needs improvement.

## Default behavior

The feedback widget is **enabled by default**. No configuration is needed. Every page displays a "Was this page helpful?" prompt with thumbs up and thumbs down buttons.

## Configuration

Customize the feedback widget in `tome.config.js`:

```js
export default {
  name: "My Docs",
  feedback: {
    enabled: true,
    textInput: true,
  },
};
```

### Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | `boolean` | `true` | Show or hide the feedback widget |
| `textInput` | `boolean` | `false` | Show a text input for additional comments after rating |

### Disabling feedback

```js
feedback: {
  enabled: false,
}
```

## Text input mode

When `textInput` is `true`, clicking a thumb button reveals a text field where the reader can leave an optional comment. The reader can submit the comment or skip it.

## Analytics integration

Tome Cloud records feedback on Cloud and Team sites that use [built-in analytics](/guides/search-analytics). Each response includes

- **Page ID** identifying which page was rated
- **Rating** (`up` or `down`)
- **Comment** (if text input is enabled and the reader provided one)

With comments enabled, **Submit** sends the rating and comment. **Skip** sends only the rating. If the reader leaves the page first, the widget tries to send the rating once and discards any draft comment. Switching tabs does the same, unless the reader has started a comment: then the form stays open.

## Persistence

The widget saves each rating in `localStorage` under the page ID. When the reader returns in the same browser, the widget shows a thank-you message instead of the rating buttons. If the browser blocks storage, the widget remembers ratings only until the reader reloads or closes the site. Clearing storage or switching browsers lets the reader vote again.
