---
title: Theming
description: Customize the look of your Tome site — presets, colors, fonts, dark mode, and CSS variables.
icon: palette
---

Tome includes ten theme presets. You can adjust colors, fonts, and spacing in your configuration or with CSS variables.

## Presets

Choose from Amber, Editorial, Cipher, Mint, Ocean, Rose, Forest, Slate, Sunset, and Carbon. The [theme preset reference](./reference/theme-presets) lists all ten. Here are four examples.

### Amber (default)

A warm, golden aesthetic with serif headings. Clean and approachable.

```javascript
theme: {
  preset: "amber",
}
```

### Editorial

Swiss poster-inspired design with a coral accent, grotesque typography, and deep navy dark mode.

```javascript
theme: {
  preset: "editorial",
}
```

### Cipher

Cyberpunk aesthetic with acid yellow-green text, vibrant blue accents, and high-contrast serif display headings.

```javascript
theme: {
  preset: "cipher",
}
```

### Mint

Mintlify-inspired design with emerald green accents, Inter typography, and a clean SaaS-docs feel.

```javascript
theme: {
  preset: "mint",
}
```

## Custom accent color

Override the default accent color with any hex value:

```javascript
theme: {
  preset: "amber",
  accent: "#2563eb",  // Blue accent
}
```

Tome derives tint and dim variants automatically from your accent color.

## Dark mode

Control the color scheme:

```javascript
theme: {
  mode: "auto",   // Follows system preference (default)
  // mode: "light",  // Always light
  // mode: "dark",   // Always dark
}
```

In `auto` mode, readers can switch between light and dark. Tome remembers the choice in this browser. Switching back to the system setting makes the reader follow system changes again.

## Custom fonts

Override any of the three font families:

```javascript
theme: {
  fonts: {
    heading: "Playfair Display",
    body: "Inter",
    code: "JetBrains Mono",
  },
}
```

Tome loads the preset’s Google Fonts and any overrides that match a built-in font family. For other families, add a stylesheet to `index.html` or host the fonts yourself.

## Border radius

Set `theme.radius` to a number of pixels or a CSS length such as `"0.5rem"`. Omit it to keep each component’s own corners. Badges and circles keep their shape.

```javascript
theme: {
  radius: 8,  // pixels
}
```

## CSS variables

For fine-grained control, override CSS variables directly. Add a `<style>` block in your `index.html`:

```html
<style>
  :root {
    --ac: #2563eb;      /* Accent */
    --acD: #dbeafe;     /* Accent dim */
    --acT: #1e40af;     /* Accent hover */
    --bg: #ffffff;      /* Background */
    --sf: #f8f8f6;      /* Surface */
    --sfH: #f0efe8;     /* Surface hover */
    --tx: #1a1a1a;      /* Text primary */
    --tx2: #666;        /* Text secondary */
    --txM: #999;        /* Text muted */
    --bd: #e5e5e0;      /* Border */
    --cdBg: #f5f5f0;    /* Code background */
    --cdTx: #333;       /* Code text */
    --sbBg: #fafaf8;    /* Sidebar background */
    --hdBg: #ffffff;    /* Header background */
  }
</style>
```

### Variable reference

| Variable | Purpose |
|----------|---------|
| `--ac` | Accent color (links, highlights) |
| `--acD` | Accent dim (callout backgrounds, subtle tints) |
| `--acT` | Accent hover (transition state) |
| `--bg` | Page background |
| `--sf` / `--sfH` | Surface and surface hover |
| `--tx` / `--tx2` / `--txM` | Text primary, secondary, muted |
| `--bd` | Borders |
| `--cdBg` / `--cdTx` | Code block background and text |
| `--sbBg` | Sidebar background |
| `--hdBg` | Header background |
| `--font-heading` | Heading font family |
| `--font-body` | Body font family |
| `--font-code` | Code font family |
