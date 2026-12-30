---
title: Custom Theme
description: How to customize your Tome site's appearance — presets, accent colors, fonts, dark mode, and CSS variables.
icon: palette
---

Tome includes ten theme presets. You can adjust colors, fonts, and spacing in your configuration or with CSS variables.

## Presets

Choose from Amber, Editorial, Cipher, Mint, Ocean, Rose, Forest, Slate, Sunset, and Carbon. These examples show how to set Amber and Editorial.

### Amber (default)

A warm, approachable aesthetic with golden accent tones. Good for developer documentation and technical guides.

```javascript
theme: {
  preset: "amber",
}
```

### Editorial

A refined, high-contrast aesthetic inspired by Swiss poster design and literary magazines. Features serif headings and a more dramatic visual presence.

```javascript
theme: {
  preset: "editorial",
}
```

See [Theme presets reference](./reference/theme-presets) for the exact color values.

## Accent color

Override the preset's accent color with any hex value:

```javascript
theme: {
  preset: "amber",
  accent: "#2563eb",  // Blue accent instead of amber
}
```

Tome derives tint and dim variants automatically from your accent color.

## Color mode

Control dark/light mode behavior:

| Value | Behavior |
|-------|----------|
| `"auto"` | Follows system preference (default) |
| `"light"` | Always light mode |
| `"dark"` | Always dark mode |

In `auto` mode, readers can switch between light and dark. Tome remembers the choice in this browser. Switching back to the system setting makes the reader follow system changes again.

## Custom fonts

Tome loads the preset’s Google Fonts and any overrides that match a built-in font family. For other families, add a stylesheet to `index.html` or host the fonts yourself.

```javascript
theme: {
  fonts: {
    heading: "Playfair Display",
    body: "Source Sans 3",
    code: "Fira Code",
  },
}
```

## CSS variables

For fine-grained control, override CSS variables in a custom stylesheet. The key variables are:

| Variable | Description |
|----------|-------------|
| `--ac` | Accent color |
| `--acD` | Tinted accent background |
| `--acT` | Text on the tinted background |
| `--acF` | Text on the solid accent color |
| `--bg` | Page background |
| `--sf` | Surface (cards, sidebar) |
| `--sfH` | Surface hover state |
| `--bd` | Border color |
| `--tx` | Primary text |
| `--tx2` | Secondary text |
| `--txM` | Muted text |

See the [Theme presets reference](./reference/theme-presets) for the complete variable list with values per preset.

## Border radius

Set `theme.radius` to a number of pixels or a CSS length such as `"0.5rem"`. Omit it to keep each component’s own corners. Badges and circles keep their shape.

```javascript
theme: {
  radius: "12px",
}
```
