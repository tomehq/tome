---
title: Theme Presets
description: Detailed reference for Tome's built-in theme presets — color tokens, CSS variables, and font stacks.
icon: swatches
---

Tome includes ten theme presets. Each preset defines colors for dark and light modes and fonts for headings, body text, and code. Text and accent colors have a contrast of at least 4.5:1 on every background of their preset (WCAG 2.1 AA).

## Amber

The default preset. Warm, approachable tones with a golden accent.

### Dark mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#09090b` | Page background |
| `--sf` | `#111114` | Surface |
| `--sfH` | `#18181c` | Surface hover |
| `--bd` | `#1e1e24` | Border |
| `--tx` | `#e4e4e7` | Primary text |
| `--tx2` | `#a1a1aa` | Secondary text |
| `--txM` | `#919199` | Muted text |
| `--ac` | `#e8a845` | Accent |
| `--acD` | `rgba(232,168,69,0.12)` | Accent dim |
| `--acT` | `#fbbf24` | Accent hover |
| `--cdBg` | `#0c0c0f` | Code background |
| `--cdTx` | `#c4c4cc` | Code text |
| `--sbBg` | `#0c0c0e` | Sidebar background |
| `--hdBg` | `rgba(9,9,11,0.85)` | Header background |

### Light mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#fafaf9` | Page background |
| `--sf` | `#ffffff` | Surface |
| `--sfH` | `#f5f5f4` | Surface hover |
| `--bd` | `#e7e5e4` | Border |
| `--tx` | `#1c1917` | Primary text |
| `--tx2` | `#57534e` | Secondary text |
| `--txM` | `#706b66` | Muted text |
| `--ac` | `#96640a` | Accent |
| `--acD` | `rgba(150,100,10,0.08)` | Accent dim |
| `--acT` | `#7a5208` | Accent hover |
| `--cdBg` | `#f5f3f0` | Code background |
| `--cdTx` | `#2c2520` | Code text |
| `--sbBg` | `#f5f5f3` | Sidebar background |
| `--hdBg` | `rgba(250,250,249,0.85)` | Header background |

### Fonts

| Variable | Value |
|----------|-------|
| `--font-heading` | `'Instrument Serif', serif` |
| `--font-body` | `'DM Sans', sans-serif` |
| `--font-code` | `'JetBrains Mono', monospace` |

---

## Editorial

A refined preset inspired by Swiss poster design. Deep navy dark mode with a coral accent.

### Dark mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#080c1f` | Page background |
| `--sf` | `#0e1333` | Surface |
| `--sfH` | `#141940` | Surface hover |
| `--bd` | `#1a2050` | Border |
| `--tx` | `#e8e6f0` | Primary text |
| `--tx2` | `#b5b1c8` | Secondary text |
| `--txM` | `#9490ae` | Muted text |
| `--ac` | `#ff6b4a` | Accent (coral) |
| `--acD` | `rgba(255,107,74,0.1)` | Accent dim |
| `--acT` | `#ff8a70` | Accent hover |
| `--cdBg` | `#0a0e27` | Code background |
| `--cdTx` | `#b8b4cc` | Code text |
| `--sbBg` | `#0a0e27` | Sidebar background |
| `--hdBg` | `rgba(8,12,31,0.9)` | Header background |

### Light mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#f6f4f0` | Page background |
| `--sf` | `#ffffff` | Surface |
| `--sfH` | `#eeece6` | Surface hover |
| `--bd` | `#ddd9d0` | Border |
| `--tx` | `#1a1716` | Primary text |
| `--tx2` | `#4a443e` | Secondary text |
| `--txM` | `#6f685f` | Muted text |
| `--ac` | `#b83d22` | Accent (rust) |
| `--acD` | `rgba(184,61,34,0.07)` | Accent dim |
| `--acT` | `#9c3019` | Accent hover |
| `--cdBg` | `#edeae4` | Code background |
| `--cdTx` | `#3a3530` | Code text |
| `--sbBg` | `#f0ede8` | Sidebar background |
| `--hdBg` | `rgba(246,244,240,0.92)` | Header background |

### Fonts

| Variable | Value |
|----------|-------|
| `--font-heading` | `'Cormorant Garamond', serif` |
| `--font-body` | `'Bricolage Grotesque', sans-serif` |
| `--font-code` | `'Fira Code', monospace` |

---

## Cipher

A cyberpunk aesthetic with acid yellow-green text and vibrant blue accents.

### Dark mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#050508` | Page background |
| `--sf` | `#0c0c12` | Surface |
| `--sfH` | `#12121a` | Surface hover |
| `--bd` | `#1a1a25` | Border |
| `--tx` | `#d4ff00` | Primary text (acid yellow-green) |
| `--tx2` | `#8a90a0` | Secondary text |
| `--txM` | `#7e8494` | Muted text |
| `--ac` | `#6b6bff` | Accent (vibrant blue) |
| `--acD` | `rgba(102,102,255,0.10)` | Accent dim |
| `--acT` | `#8080ff` | Accent hover |
| `--cdBg` | `#08080e` | Code background |
| `--cdTx` | `#b0c870` | Code text |
| `--sbBg` | `#08080d` | Sidebar background |
| `--hdBg` | `rgba(5,5,8,0.88)` | Header background |

### Light mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#f0f2f5` | Page background |
| `--sf` | `#ffffff` | Surface |
| `--sfH` | `#e8eaef` | Surface hover |
| `--bd` | `#d0d4db` | Border |
| `--tx` | `#0f1219` | Primary text |
| `--tx2` | `#4a5060` | Secondary text |
| `--txM` | `#5c6272` | Muted text |
| `--ac` | `#2020cc` | Accent (deep blue) |
| `--acD` | `rgba(32,32,204,0.08)` | Accent dim |
| `--acT` | `#1a1aa8` | Accent hover |
| `--cdBg` | `#e6e9ef` | Code background |
| `--cdTx` | `#2a3520` | Code text |
| `--sbBg` | `#ebedf2` | Sidebar background |
| `--hdBg` | `rgba(240,242,245,0.90)` | Header background |

### Fonts

| Variable | Value |
|----------|-------|
| `--font-heading` | `'Bodoni Moda', serif` |
| `--font-body` | `'Space Grotesk', sans-serif` |
| `--font-code` | `'Source Code Pro', monospace` |

---

## Mint

A Mintlify-inspired preset with emerald green accents and clean Inter typography.

### Dark mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#0d1117` | Page background |
| `--sf` | `#161b22` | Surface |
| `--sfH` | `#1c2129` | Surface hover |
| `--bd` | `#21262d` | Border |
| `--tx` | `#e6edf3` | Primary text |
| `--tx2` | `#8b949e` | Secondary text |
| `--txM` | `#818993` | Muted text |
| `--ac` | `#0ea371` | Accent (emerald green) |
| `--acD` | `rgba(14,163,113,0.10)` | Accent dim |
| `--acT` | `#2dd4a0` | Accent hover |
| `--cdBg` | `#0a0e14` | Code background |
| `--cdTx` | `#adbac7` | Code text |
| `--sbBg` | `#0d1117` | Sidebar background |
| `--hdBg` | `rgba(13,17,23,0.88)` | Header background |

### Light mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#ffffff` | Page background |
| `--sf` | `#f6f8fa` | Surface |
| `--sfH` | `#eef1f5` | Surface hover |
| `--bd` | `#d8dee4` | Border |
| `--tx` | `#1f2328` | Primary text |
| `--tx2` | `#59636e` | Secondary text |
| `--txM` | `#666e78` | Muted text |
| `--ac` | `#0a7b53` | Accent (darker emerald) |
| `--acD` | `rgba(10,123,83,0.07)` | Accent dim |
| `--acT` | `#087a50` | Accent hover |
| `--cdBg` | `#f0f3f6` | Code background |
| `--cdTx` | `#24292f` | Code text |
| `--sbBg` | `#f6f8fa` | Sidebar background |
| `--hdBg` | `rgba(255,255,255,0.90)` | Header background |

### Fonts

| Variable | Value |
|----------|-------|
| `--font-heading` | `'Inter', sans-serif` |
| `--font-body` | `'Inter', sans-serif` |
| `--font-code` | `'Fira Code', monospace` |

---

## Ocean

Ocean pairs blue accents with Outfit headings and Inter body text.

### Dark mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#0a1628` | Page background |
| `--sf` | `#0f1d33` | Surface |
| `--sfH` | `#142540` | Surface hover |
| `--bd` | `#1a2e50` | Border |
| `--tx` | `#e0e8f0` | Primary text |
| `--tx2` | `#8ca0b8` | Secondary text |
| `--txM` | `#7b92aa` | Muted text |
| `--ac` | `#0ea5e9` | Accent |
| `--acD` | `rgba(14,165,233,0.10)` | Accent dim |
| `--acT` | `#38bdf8` | Accent hover |
| `--cdBg` | `#081320` | Code background |
| `--cdTx` | `#94b4d0` | Code text |
| `--sbBg` | `#0a1628` | Sidebar background |
| `--hdBg` | `rgba(10,22,40,0.90)` | Header background |

### Light mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#f0f7ff` | Page background |
| `--sf` | `#ffffff` | Surface |
| `--sfH` | `#e8f0fa` | Surface hover |
| `--bd` | `#ccdcef` | Border |
| `--tx` | `#0c1929` | Primary text |
| `--tx2` | `#3d5a78` | Secondary text |
| `--txM` | `#4a6a88` | Muted text |
| `--ac` | `#0369a1` | Accent |
| `--acD` | `rgba(3,105,161,0.07)` | Accent dim |
| `--acT` | `#025e8f` | Accent hover |
| `--cdBg` | `#e4edf7` | Code background |
| `--cdTx` | `#1a3050` | Code text |
| `--sbBg` | `#eef4fc` | Sidebar background |
| `--hdBg` | `rgba(240,247,255,0.92)` | Header background |

### Fonts

| Variable | Value |
|----------|-------|
| `--font-heading` | `'Outfit', sans-serif` |
| `--font-body` | `'Inter', sans-serif` |
| `--font-code` | `'JetBrains Mono', monospace` |

---

## Rose

Rose uses pink accents and Playfair Display headings.

### Dark mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#0f0a10` | Page background |
| `--sf` | `#171118` | Surface |
| `--sfH` | `#1e1620` | Surface hover |
| `--bd` | `#2a1f2c` | Border |
| `--tx` | `#f0e4f0` | Primary text |
| `--tx2` | `#b09ab0` | Secondary text |
| `--txM` | `#8e7c93` | Muted text |
| `--ac` | `#f43f5e` | Accent |
| `--acD` | `rgba(244,63,94,0.10)` | Accent dim |
| `--acT` | `#fb7185` | Accent hover |
| `--cdBg` | `#0d080e` | Code background |
| `--cdTx` | `#c8aec8` | Code text |
| `--sbBg` | `#0f0a10` | Sidebar background |
| `--hdBg` | `rgba(15,10,16,0.88)` | Header background |

### Light mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#fef7f7` | Page background |
| `--sf` | `#ffffff` | Surface |
| `--sfH` | `#fceef0` | Surface hover |
| `--bd` | `#f0d4d8` | Border |
| `--tx` | `#1a0f12` | Primary text |
| `--tx2` | `#6b4048` | Secondary text |
| `--txM` | `#8a5a64` | Muted text |
| `--ac` | `#c81e3e` | Accent |
| `--acD` | `rgba(200,30,62,0.06)` | Accent dim |
| `--acT` | `#a81835` | Accent hover |
| `--cdBg` | `#f8eaec` | Code background |
| `--cdTx` | `#3a1a22` | Code text |
| `--sbBg` | `#fdf2f4` | Sidebar background |
| `--hdBg` | `rgba(254,247,247,0.92)` | Header background |

### Fonts

| Variable | Value |
|----------|-------|
| `--font-heading` | `'Playfair Display', serif` |
| `--font-body` | `'Source Sans 3', sans-serif` |
| `--font-code` | `'Fira Code', monospace` |

---

## Forest

Forest combines green accents with Merriweather headings and Nunito Sans body text.

### Dark mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#091209` | Page background |
| `--sf` | `#0f1a0f` | Surface |
| `--sfH` | `#152215` | Surface hover |
| `--bd` | `#1e2e1e` | Border |
| `--tx` | `#e0f0e0` | Primary text |
| `--tx2` | `#8aaa8a` | Secondary text |
| `--txM` | `#6e8f6e` | Muted text |
| `--ac` | `#22c55e` | Accent |
| `--acD` | `rgba(34,197,94,0.10)` | Accent dim |
| `--acT` | `#4ade80` | Accent hover |
| `--cdBg` | `#070e07` | Code background |
| `--cdTx` | `#a0c4a0` | Code text |
| `--sbBg` | `#091209` | Sidebar background |
| `--hdBg` | `rgba(9,18,9,0.90)` | Header background |

### Light mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#f4faf4` | Page background |
| `--sf` | `#ffffff` | Surface |
| `--sfH` | `#e8f4e8` | Surface hover |
| `--bd` | `#c8e0c8` | Border |
| `--tx` | `#0a1a0a` | Primary text |
| `--tx2` | `#3a5a3a` | Secondary text |
| `--txM` | `#557355` | Muted text |
| `--ac` | `#147c3b` | Accent |
| `--acD` | `rgba(21,128,61,0.07)` | Accent dim |
| `--acT` | `#116d34` | Accent hover |
| `--cdBg` | `#e4f2e4` | Code background |
| `--cdTx` | `#1a3a1a` | Code text |
| `--sbBg` | `#eef6ee` | Sidebar background |
| `--hdBg` | `rgba(244,250,244,0.92)` | Header background |

### Fonts

| Variable | Value |
|----------|-------|
| `--font-heading` | `'Merriweather', serif` |
| `--font-body` | `'Nunito Sans', sans-serif` |
| `--font-code` | `'Source Code Pro', monospace` |

---

## Slate

Slate uses blue-gray accents and Inter for headings and body text.

### Dark mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#0f1115` | Page background |
| `--sf` | `#16181e` | Surface |
| `--sfH` | `#1c1f26` | Surface hover |
| `--bd` | `#24272e` | Border |
| `--tx` | `#e2e4e8` | Primary text |
| `--tx2` | `#9498a0` | Secondary text |
| `--txM` | `#818791` | Muted text |
| `--ac` | `#94a3b8` | Accent |
| `--acD` | `rgba(148,163,184,0.10)` | Accent dim |
| `--acT` | `#b0bec8` | Accent hover |
| `--cdBg` | `#0c0e12` | Code background |
| `--cdTx` | `#a8acb4` | Code text |
| `--sbBg` | `#0f1115` | Sidebar background |
| `--hdBg` | `rgba(15,17,21,0.88)` | Header background |

### Light mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#f8fafc` | Page background |
| `--sf` | `#ffffff` | Surface |
| `--sfH` | `#f1f5f9` | Surface hover |
| `--bd` | `#d8dfe7` | Border |
| `--tx` | `#0f172a` | Primary text |
| `--tx2` | `#475569` | Secondary text |
| `--txM` | `#617087` | Muted text |
| `--ac` | `#475569` | Accent |
| `--acD` | `rgba(71,85,105,0.07)` | Accent dim |
| `--acT` | `#3a4a5c` | Accent hover |
| `--cdBg` | `#f0f4f8` | Code background |
| `--cdTx` | `#1e293b` | Code text |
| `--sbBg` | `#f5f7fa` | Sidebar background |
| `--hdBg` | `rgba(248,250,252,0.92)` | Header background |

### Fonts

| Variable | Value |
|----------|-------|
| `--font-heading` | `'Inter', sans-serif` |
| `--font-body` | `'Inter', sans-serif` |
| `--font-code` | `'JetBrains Mono', monospace` |

---

## Sunset

Sunset pairs orange accents with Sora headings and DM Sans body text.

### Dark mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#120c06` | Page background |
| `--sf` | `#1a1208` | Surface |
| `--sfH` | `#22180c` | Surface hover |
| `--bd` | `#2e2010` | Border |
| `--tx` | `#f0e4d4` | Primary text |
| `--tx2` | `#b0986a` | Secondary text |
| `--txM` | `#987f54` | Muted text |
| `--ac` | `#f97316` | Accent |
| `--acD` | `rgba(249,115,22,0.10)` | Accent dim |
| `--acT` | `#fb923c` | Accent hover |
| `--cdBg` | `#0e0a05` | Code background |
| `--cdTx` | `#c8aa78` | Code text |
| `--sbBg` | `#120c06` | Sidebar background |
| `--hdBg` | `rgba(18,12,6,0.90)` | Header background |

### Light mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#fffbf5` | Page background |
| `--sf` | `#ffffff` | Surface |
| `--sfH` | `#fef3e6` | Surface hover |
| `--bd` | `#f0d8b8` | Border |
| `--tx` | `#1a1008` | Primary text |
| `--tx2` | `#6a5030` | Secondary text |
| `--txM` | `#896740` | Muted text |
| `--ac` | `#c2410c` | Accent |
| `--acD` | `rgba(194,65,12,0.06)` | Accent dim |
| `--acT` | `#a63a0a` | Accent hover |
| `--cdBg` | `#faf0e2` | Code background |
| `--cdTx` | `#3a2810` | Code text |
| `--sbBg` | `#fdf6ec` | Sidebar background |
| `--hdBg` | `rgba(255,251,245,0.92)` | Header background |

### Fonts

| Variable | Value |
|----------|-------|
| `--font-heading` | `'Sora', sans-serif` |
| `--font-body` | `'DM Sans', sans-serif` |
| `--font-code` | `'Fira Code', monospace` |

---

## Carbon

Carbon uses a grayscale palette with Geist and Geist Mono.

### Dark mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#080808` | Page background |
| `--sf` | `#101010` | Surface |
| `--sfH` | `#171717` | Surface hover |
| `--bd` | `#1f1f1f` | Border |
| `--tx` | `#d4d4d4` | Primary text |
| `--tx2` | `#888888` | Secondary text |
| `--txM` | `#818181` | Muted text |
| `--ac` | `#e4e4e4` | Accent |
| `--acD` | `rgba(228,228,228,0.08)` | Accent dim |
| `--acT` | `#f0f0f0` | Accent hover |
| `--cdBg` | `#0a0a0a` | Code background |
| `--cdTx` | `#a0a0a0` | Code text |
| `--sbBg` | `#080808` | Sidebar background |
| `--hdBg` | `rgba(8,8,8,0.90)` | Header background |

### Light mode

| Variable | Value | Description |
|----------|-------|-------------|
| `--bg` | `#f5f5f5` | Page background |
| `--sf` | `#ffffff` | Surface |
| `--sfH` | `#ebebeb` | Surface hover |
| `--bd` | `#d4d4d4` | Border |
| `--tx` | `#171717` | Primary text |
| `--tx2` | `#525252` | Secondary text |
| `--txM` | `#696969` | Muted text |
| `--ac` | `#262626` | Accent |
| `--acD` | `rgba(38,38,38,0.06)` | Accent dim |
| `--acT` | `#1a1a1a` | Accent hover |
| `--cdBg` | `#eaeaea` | Code background |
| `--cdTx` | `#1a1a1a` | Code text |
| `--sbBg` | `#f0f0f0` | Sidebar background |
| `--hdBg` | `rgba(245,245,245,0.92)` | Header background |

### Fonts

| Variable | Value |
|----------|-------|
| `--font-heading` | `'Geist', sans-serif` |
| `--font-body` | `'Geist', sans-serif` |
| `--font-code` | `'Geist Mono', monospace` |
