---
title: Components
description: Reference for all built-in MDX components — Callout, Tabs, Card, Steps, Accordion, and more.
icon: puzzle
---

Tome includes built-in components available in any `.mdx` file without imports.

Use `id`, `className`, `style`, `aria-*`, or `data-*` on the outer element of a callout, tab group, card, card group, step list, step, or accordion. Tome keeps its classes and applies your styles last.

## Callout

Draw attention to important information.

```mdx
<Callout type="info" title="Note">
  This is an informational callout.
</Callout>
```

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `type` | `"info" \| "tip" \| "warning" \| "danger"` | `"info"` | Visual style and icon |
| `title` | `string` | — | Optional heading text |

Types: `info` (blue), `tip` (green), `warning` (amber), `danger` (red).

---

## Tabs

Present content variants — useful for multiple languages or platform-specific instructions.

```mdx
<Tabs items={["npm", "yarn", "pnpm"]}>
  <Tab>npm install @tomehq/cli</Tab>
  <Tab>yarn add @tomehq/cli</Tab>
  <Tab>pnpm add @tomehq/cli</Tab>
</Tabs>
```

| Prop | Type | Description |
|------|------|-------------|
| `items` | `string[]` | Tab labels (required) |
| `defaultValue` | `string` | Label to show first. If omitted or unknown, the first tab opens. |

Each `<Tab>` matches a label in `items`, in order. You can also use other elements, such as `<div>`, for the tab content.

---

## CodeGroup

`<CodeGroup>` works only in `.mdx` files. Each fenced block becomes a tab. Set `title` to name the tab, or omit it to use the language name.

````mdx
<CodeGroup>

```bash title="npm"
npm install @tomehq/cli
```

```bash title="pnpm"
pnpm add @tomehq/cli
```

</CodeGroup>
````

---

## Card

A linked or static content card.

```mdx
<Card title="Getting Started" icon="book" href="/quickstart">
  Set up your first project in minutes.
</Card>
```

| Prop | Type | Description |
|------|------|-------------|
| `title` | `string` | Card heading (required) |
| `icon` | `ReactNode` | Built-in icon name, emoji, short text, or a React element |
| `href` | `string` | Link URL (makes the card clickable) |

Built-in icons are `book`, `compass`, `layers`, `cpu`, `terminal`, `map`, `search`, `grid`, `zap`, and `lightbulb`. Other icon-like names, such as `rocket`, leave the icon blank.

---

## CardGroup

Arranges cards in a responsive grid.

```mdx
<CardGroup cols={3}>
  <Card title="Install">Step 1</Card>
  <Card title="Configure">Step 2</Card>
  <Card title="Deploy">Step 3</Card>
</CardGroup>
```

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `cols` | `number` | `2` | Number of columns |

---

## Steps

`<Steps>` numbers each child in order. You can use `<Step>` or other elements such as `<div>`.

```mdx
<Steps>
  <Step title="Create a project">Run `tome init my-docs`.</Step>
  <Step title="Install dependencies">Run `npm install` in `my-docs`.</Step>
</Steps>
```

The optional `title` prop on `<Step>` takes a string. It appears above the content and stays out of the table of contents.

---

## Accordion

Collapsible content sections for FAQs or optional details.

```mdx
<Accordion title="How do I deploy?">
  Run `tome build` then upload the `out/` directory.
</Accordion>
```

| Prop | Type | Description |
|------|------|-------------|
| `title` | `string` | Clickable header text (required) |
| `defaultOpen` | `boolean` | Set to `true` to start expanded. |

---

## API components

When an OpenAPI spec is configured, additional components are auto-generated:

- **ApiEndpoint** — Renders an API endpoint with parameters and responses
- **ApiPlayground** — Interactive request builder
- **ApiResponse** — Formatted response viewer

See the [API reference guide](./guides/api-reference) for setup.

---

## `.md` vs `.mdx`

Components are only available in `.mdx` files. Rename `.md` to `.mdx` to use them — no other changes needed.
