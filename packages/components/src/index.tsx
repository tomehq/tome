import { statusColor, tint } from "./status.js";
import { StaticContent } from "./StaticContent.js";
import { cardColumns } from "./LinkCard.js";
import { useComponentStyles, useTabs } from "./interactions.js";
import React, { useState } from "react";
export { StaticContent };

// ── API COMPONENTS (TOM-19) ─────────────────────────────
export {
  MethodBadge,
  EndpointCard,
  ParameterTable,
  RequestBodyBlock,
  ResponseBlock,
  CodeExamples,
  ApiReference,
} from "./api.js";

// ── ASYNCAPI COMPONENTS (TOM-66) ────────────────────────
export {
  ProtocolBadge,
  DirectionBadge,
  ChannelCard,
  MessageBlock,
  AsyncParameterTable,
  AsyncApiReference,
} from "./asyncapi.js";

// ── API PLAYGROUND (TOM-20) ─────────────────────────────
export { ApiPlayground } from "./ApiPlayground.js";

// ── CODE SAMPLES (Phase 2.2) ────────────────────────────
export { CodeSamples } from "./CodeSamples.js";
export type { CodeSample, CodeSamplesProps } from "./CodeSamples.js";

// ── LINK CARD & CARD GRID (Phase 3.1) ──────────────────
export { LinkCard, CardGrid } from "./LinkCard.js";
export type { LinkCardProps, CardGridProps } from "./LinkCard.js";

// ── CHANGELOG (TOM-49) ─────────────────────────────────
export { ChangelogTimeline } from "./Changelog.js";
export type { ChangelogTimelineProps } from "./Changelog.js";

// ── CALLOUT ──────────────────────────────────────────────
type DivProps = React.ComponentPropsWithoutRef<"div">;

export interface CalloutProps extends DivProps {
  type?: "info" | "warning" | "tip" | "danger" | "error";
  title?: string;
  children: React.ReactNode;
}

const calloutStyles: Record<string, { color: string; label: string }> = {
  info: { color: statusColor.blue, label: "INFO" },
  warning: { color: statusColor.amber, label: "WARNING" },
  tip: { color: "var(--acT, #6d28d9)", label: "TIP" },
  danger: { color: statusColor.red, label: "DANGER" },
};

export function Callout({ type = "info", title, children, style, ...props }: CalloutProps) {
  const s = calloutStyles[type === "error" ? "danger" : type] || calloutStyles.info;
  return (
    <div {...props} style={{
      borderLeft: `3px solid ${s.color}`,
      background: type === "tip" ? "var(--acD)" : tint(s.color),
      borderRadius: "0 var(--radius, 2px) var(--radius, 2px) 0",
      padding: "14px 18px",
      marginBottom: 20,
      ...style,
    }}>
      {title ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
          <span style={{ fontWeight: 700, fontSize: 10, letterSpacing: ".08em", color: s.color, fontFamily: "var(--font-code, monospace)" }}>{s.label}</span>
          <span style={{ fontWeight: 600, fontSize: 13, color: s.color }}>{title}</span>
        </div>
      ) : (
        <div style={{ marginBottom: 4 }}>
          <span style={{ fontWeight: 700, fontSize: 10, letterSpacing: ".08em", color: s.color, fontFamily: "var(--font-code, monospace)" }}>{s.label}</span>
        </div>
      )}
      <div style={{ fontSize: 14, lineHeight: 1.65, color: "var(--tx2)" }}>{children}</div>
    </div>
  );
}

function nonBlankChildren(children: React.ReactNode) {
  return React.Children.toArray(children).filter(
    (child) => typeof child !== "string" || child.trim() !== ""
  );
}

// ── TABS ─────────────────────────────────────────────────
export interface TabsProps extends Omit<DivProps, "defaultValue"> {
  defaultValue?: string;
  items: string[];
  children: React.ReactNode;
}

export function Tab({ children }: { children?: React.ReactNode }) {
  return <>{children}</>;
}

export function Tabs({ items, defaultValue, children, style, ...props }: TabsProps) {
  const [active, setActive] = useState(() => defaultValue === undefined ? 0 : Math.max(0, items.indexOf(defaultValue)));
  const tabs = useTabs(items.length, active, setActive);
  const panels = nonBlankChildren(children);
  return (
    <div {...props} style={{ marginBottom: 20, ...style }}>
      <div {...tabs.list} style={{ overflowX: "auto", display: "flex", gap: 0, borderBottom: "1px solid var(--bd)" }}>
        {items.map((item, i) => (
          <button
            key={i}
            {...tabs.tab(i)}
            style={{
              whiteSpace: "nowrap", padding: "8px 16px",
              background: "none",
              border: "none",
              borderBottom: active === i ? "2px solid var(--ac)" : "2px solid transparent",
              color: active === i ? "var(--ac)" : "var(--txM)",
              fontWeight: active === i ? 600 : 400,
              fontSize: 13,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            {item}
          </button>
        ))}
      </div>
      <div {...tabs.panel} style={{ padding: "16px 0" }}>
        <StaticContent><strong>{items[active]}</strong></StaticContent>
        {panels[active]}
        <StaticContent>
          {panels.map((panel, i) => i !== active && <div key={i}><strong>{items[i]}</strong>{panel}</div>)}
        </StaticContent>
      </div>
    </div>
  );
}

export function CodeGroup({ children, ...props }: Omit<TabsProps, "items">) {
  const panels = nonBlankChildren(children);
  const items = panels.map(panel =>
    React.isValidElement<{ "data-code-label"?: string }>(panel)
      ? panel.props["data-code-label"] ?? "Code"
      : "Code"
  );
  return <Tabs {...props} items={items}>{panels}</Tabs>;
}

// ── CARD ─────────────────────────────────────────────────
export interface CardProps extends React.AnchorHTMLAttributes<HTMLElement> {
  title: string;
  icon?: React.ReactNode;
  href?: string;
  children?: React.ReactNode;
}

const CARD_ICONS: Record<string, React.ReactNode> = {
  book: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></svg>,
  compass: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" /></svg>,
  layers: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 17 12 22 22 17" /><polyline points="2 12 12 17 22 12" /></svg>,
  cpu: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="4" width="16" height="16" rx="2" /><rect x="9" y="9" width="6" height="6" /><line x1="9" y1="1" x2="9" y2="4" /><line x1="15" y1="1" x2="15" y2="4" /><line x1="9" y1="20" x2="9" y2="23" /><line x1="15" y1="20" x2="15" y2="23" /><line x1="20" y1="9" x2="23" y2="9" /><line x1="20" y1="14" x2="23" y2="14" /><line x1="1" y1="9" x2="4" y2="9" /><line x1="1" y1="14" x2="4" y2="14" /></svg>,
  terminal: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="4 17 10 11 4 5" /><line x1="12" y1="19" x2="20" y2="19" /></svg>,
  map: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6" /><line x1="8" y1="2" x2="8" y2="18" /><line x1="16" y1="6" x2="16" y2="22" /></svg>,
  search: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>,
  grid: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></svg>,
  zap: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" /></svg>,
  lightbulb: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18h6" /><path d="M10 22h4" /><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14" /></svg>,
};

export function Card({ title, icon, href, children, className, style, ...props }: CardProps) {
  useComponentStyles();
  let resolvedIcon = icon;
  if (typeof icon === "string" && /^[a-z][a-z0-9-]{2,}$/.test(icon)) {
    resolvedIcon = Object.hasOwn(CARD_ICONS, icon) ? CARD_ICONS[icon] : null;
  }
  const content = (
    <div
      {...(!href && { ...props, className })}
      style={{
        border: "1px solid var(--bd)",
        borderRadius: "var(--radius, 8px)",
        padding: "20px",
        transition: "border-color 0.3s ease, box-shadow 0.3s ease",
        cursor: href ? "pointer" : "default",
        boxShadow: "0 2px 8px rgba(0,0,0,0.06)",
        ...(!href && style),
      }}
    >
      {resolvedIcon && <span style={{ display: "block", marginBottom: 8, color: "var(--ac)" }}>{resolvedIcon}</span>}
      <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>{title}</div>
      {children && <div style={{ fontSize: 13, color: "var(--txM)", lineHeight: 1.5 }}>{children}</div>}
    </div>
  );

  if (href) {
    return <a {...props} href={href} className={className ? `tome-card ${className}` : "tome-card"} style={{ textDecoration: "none", color: "inherit", ...style }}>{content}</a>;
  }
  return content;
}

export function CardGroup({ cols = 2, children, style, ...props }: DivProps & { cols?: number; children: React.ReactNode }) {
  return (
    <div {...props} style={{
      display: "grid",
      gridTemplateColumns: cardColumns(cols),
      gap: 12,
      marginBottom: 20,
      ...style,
    }}>
      {children}
    </div>
  );
}

// ── STEPS ────────────────────────────────────────────────
export function Step({ title, children, ...props }: DivProps) {
  const content = (
    <>
      {title && <strong style={{ display: "block", marginBottom: 4 }}>{title}</strong>}
      {children}
    </>
  );
  return Object.keys(props).length ? <div {...props}>{content}</div> : content;
}

export function Steps({ children, style, ...props }: DivProps & { children: React.ReactNode }) {
  return (
    <div role="list" {...props} style={{ paddingLeft: 24, borderLeft: "2px solid var(--bd)", marginBottom: 20, ...style }}>
      {React.Children.map(nonBlankChildren(children), (child, i) => (
        <div role="listitem" style={{ position: "relative", paddingBottom: 20 }}>
          <div style={{
            position: "absolute", left: -33, top: 0,
            width: 20, height: 20, borderRadius: "50%",
            background: "var(--ac)", color: "var(--acF, #fff)",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 11, fontWeight: 700,
          }}>
            {i + 1}
          </div>
          <div style={{ paddingLeft: 8 }}>{child}</div>
        </div>
      ))}
    </div>
  );
}

// ── ACCORDION ────────────────────────────────────────────
export function Accordion({ title, defaultOpen = false, children, style, ...props }: DivProps & { defaultOpen?: boolean; title: string; children: React.ReactNode }) {
  useComponentStyles();
  const panel = React.useId();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div {...props} style={{ border: "1px solid var(--bd)", borderRadius: "var(--radius, 2px)", marginBottom: 8, overflow: "hidden", ...style }}>
      <button
        type="button" className="tome-label" aria-expanded={open} aria-controls={panel}
        onClick={() => setOpen(!open)}
        style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          width: "100%", padding: "12px 16px", background: "var(--sf)",
          border: "none", cursor: "pointer", fontWeight: 500, fontSize: 14,
          color: "var(--tx)", fontFamily: "inherit",
        }}
      >
        {title}
        <span style={{ transform: open ? "rotate(180deg)" : "rotate(0)", transition: "transform 0.2s" }}>
          ▾
        </span>
      </button>
      <div id={panel}>
        {!open && <StaticContent>{children}</StaticContent>}
        {open && (
          <div style={{ padding: "12px 16px", borderTop: "1px solid var(--bd)", fontSize: 14, color: "var(--tx2)", lineHeight: 1.65 }}>
            {children}
          </div>
        )}
      </div>
    </div>
  );
}

// ── PACKAGE MANAGER ─────────────────────────────────────
const managers = ["npm", "yarn", "pnpm", "bun"] as const;

// These work the same way in every manager, except global installs in Yarn.
const sharedFlags = new Map([["--save-dev", "-D"], ["--global", "-g"], ["-D", "-D"], ["-g", "-g"]]);

function translateCommand(command: string, pm: typeof managers[number]): string {
  const input = command.replace(/^npm\s+/, "");
  const complete = input !== command;
  const [verb] = input.split(/\s/, 1);
  const rest = input.slice(verb.length).trim();
  const npm = complete ? command : `npm ${command}`;
  const untranslated = complete || /^(npx|yarn|pnpm|bun|bunx)$/.test(verb) ? command : `${pm} ${command}`;
  // Only the first part of a chained command would be translated.
  if (complete && /[;&|\n]/.test(input)) return command;

  // Other managers don't know npm's own options. After "--" they belong to the script.
  const [npmPart] = rest.split(/\s--\s/, 1);
  const hasNpmOptions = complete && /(^|\s)-/.test(npmPart);

  switch (verb) {
    case "i":
    case "install": {
      if (pm === "npm") return npm;
      if (!rest) return `${pm} install`;
      // Keep the spacing, which can include line continuations.
      const args = rest.replace(/\S+/g, arg => sharedFlags.get(arg) ?? arg);
      const words = args.split(/\s+/);
      const flags = words.filter(word => word.startsWith("-"));
      const hasPackage = flags.length < words.length;
      // Modern Yarn has no global install command.
      if (pm === "yarn" && hasPackage && flags.includes("-g")) return npm;
      if (complete && (!hasPackage || flags.some(flag => !sharedFlags.has(flag)))) return command;
      return `${pm} ${hasPackage ? "add" : "install"} ${args}`;
    }
    case "ci":
      if (rest || pm === "npm") return untranslated;
      return `${pm} install --frozen-lockfile`;
    case "uninstall":
      return pm === "npm" || !rest || hasNpmOptions ? untranslated : `${pm} remove ${rest}`;
    case "exec":
    case "npx":
      if (!rest || rest.startsWith("-") || hasNpmOptions) return untranslated;
      return `${{ npm: "npx", yarn: "yarn dlx", pnpm: "pnpm dlx", bun: "bunx" }[pm]} ${rest}`;
    case "init":
      if (!rest || rest === "-y") return `${pm} ${input}`;
      if (rest.startsWith("-")) return untranslated;
    // falls through: npm init <name> is npm create <name>
    case "run":
    case "create":
      if (pm === "npm") return npm;
      if (!rest || hasNpmOptions) return untranslated;
      // Only npm needs "--" to pass options on. Quoted text stays as it is.
      return `${pm} ${verb === "init" ? "create" : verb} ${rest.replace(/^([^"']*?)\s--(?=\s)/, "$1")}`;
    default:
      return untranslated;
  }
}

export function PackageManager({ command, style, ...props }: DivProps & { command: string }) {
  const [active, setActive] = useState(0);
  const [notice, setNotice] = useState("");
  const tabs = useTabs(managers.length, active, setActive);
  const cmd = translateCommand(command, managers[active]);
  React.useEffect(() => setNotice(""), [cmd]);
  React.useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 2000);
    return () => clearTimeout(timer);
  }, [notice]);

  return (
    <div {...props} style={{ border: "1px solid var(--bd)", borderRadius: "var(--radius, 2px)", marginBottom: 16, overflow: "hidden", ...style }}>
      <div {...tabs.list} style={{ display: "flex", borderBottom: "1px solid var(--bd)", background: "var(--sf)", overflowX: "auto" }}>
        {managers.map((pm, i) => (
          <button key={pm} {...tabs.tab(i)} style={{
            padding: "8px 14px", background: "none", border: "none", cursor: "pointer",
            fontSize: 12, fontFamily: "var(--font-code)", fontWeight: i === active ? 600 : 400,
            color: i === active ? "var(--ac)" : "var(--txM)",
            borderBottom: i === active ? "2px solid var(--ac)" : "2px solid transparent",
            whiteSpace: "nowrap",
          }}>{pm}</button>
        ))}
      </div>
      <div {...tabs.panel} style={{ display: "flex", alignItems: "center", padding: "10px 14px", background: "var(--cdBg)", gap: 8 }}>
        <code style={{ flex: 1, fontFamily: "var(--font-code)", fontSize: 13, color: "var(--cdTx)", whiteSpace: "pre", overflowX: "auto" }}>
          {cmd}
        </code>
        <button type="button" className="tome-control" aria-live="polite" onClick={async () => {
          try {
            await navigator.clipboard.writeText(cmd);
            setNotice("Copied!");
          } catch {
            setNotice("Copy failed");
          }
        }} style={{
          background: "none", border: "none", cursor: "pointer", color: "var(--txM)", fontSize: 12, fontFamily: "var(--font-code)", flexShrink: 0,
        }}>{notice || "Copy"}</button>
      </div>
      <StaticContent>
        {managers.slice(1).map(pm => <pre key={pm}>{translateCommand(command, pm)}</pre>)}
      </StaticContent>
    </div>
  );
}

// ── TYPE TABLE ──────────────────────────────────────────
interface TypeField {
  name: string;
  type: string;
  required?: boolean;
  default?: string;
  description?: string;
}

export function TypeTable({ name, fields, style, ...props }: DivProps & { name: string; fields: TypeField[] }) {
  return (
    <div {...props} style={{ marginBottom: 16, ...style }}>
      {name && <h4 style={{ fontFamily: "var(--font-code)", fontSize: 15, marginBottom: 8, color: "var(--tx)" }}>{name}</h4>}
      <div style={{ overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, fontFamily: "var(--font-body)" }}>
          <thead>
            <tr style={{ borderBottom: "2px solid var(--bd)" }}>
              {["Property", "Type", "Required", "Default", "Description"].map(h => (
                <th key={h} style={{ textAlign: "left", padding: "8px 10px", color: "var(--txM)", fontWeight: 600, fontSize: 11, textTransform: "uppercase", letterSpacing: ".05em", whiteSpace: "nowrap" }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {fields.map(f => (
              <tr key={f.name} style={{ borderBottom: "1px solid var(--bd)" }}>
                <td style={{ padding: "8px 10px", fontFamily: "var(--font-code)", fontWeight: 500, color: "var(--tx)" }}>{f.name}</td>
                <td style={{ padding: "8px 10px", fontFamily: "var(--font-code)", fontSize: 12, color: "var(--ac)" }}>{f.type}</td>
                <td style={{ padding: "8px 10px" }}>
                  {f.required && <span style={{ fontSize: 10, fontWeight: 600, color: statusColor.red, background: tint(statusColor.red), padding: "2px 6px", borderRadius: 2 }}>required</span>}
                </td>
                <td style={{ padding: "8px 10px", fontFamily: "var(--font-code)", fontSize: 12, color: "var(--txM)" }}>{f.default || "—"}</td>
                <td style={{ padding: "8px 10px", color: "var(--tx2)" }}>{f.description || ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── FILE TREE ───────────────────────────────────────────
const treeIcons = {
  file: "M5 2h9l5 5v15H5ZM14 2v6h5M9 12h6m-6 4h4",
  folder: "M2 5h8l2 3h10v12H2Z",
  open: "M2 20V5h8l2 3h8v3M2 20l4-9h17l-4 9Z",
};

function TreeIcon({ name }: { name: keyof typeof treeIcons }) {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" style={{ flexShrink: 0 }}
      fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d={treeIcons[name]} />
    </svg>
  );
}

function FileTreeFile({ name }: { name: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "3px 0", fontFamily: "var(--font-code)", fontSize: 13, color: "var(--tx2)" }}>
      <TreeIcon name="file" /> {name}
    </div>
  );
}

function FileTreeFolder({ name, defaultOpen, children }: { name: string; defaultOpen?: boolean; children?: React.ReactNode }) {
  useComponentStyles();
  const panel = React.useId();
  const [open, setOpen] = useState(defaultOpen ?? false);
  return (
    <div>
      <button type="button" aria-expanded={open} aria-controls={panel} className="tome-label" onClick={() => setOpen(!open)} style={{
        display: "flex", alignItems: "center", gap: 6, padding: "3px 0",
        background: "none", border: "none", cursor: "pointer",
        fontFamily: "var(--font-code)", fontSize: 13, color: "var(--tx)", fontWeight: 500,
      }}>
        <TreeIcon name={open ? "open" : "folder"} /> {name}
      </button>
      <div id={panel}>
        {!open && <StaticContent>{children}</StaticContent>}
        {open && <div style={{ paddingLeft: 18, borderLeft: "1px solid var(--bd)", marginLeft: 8 }}>{children}</div>}
      </div>
    </div>
  );
}

export function FileTree({ children, style, ...props }: DivProps & { children: React.ReactNode }) {
  return (
    <div {...props} style={{ border: "1px solid var(--bd)", borderRadius: "var(--radius, 2px)", padding: "12px 16px", background: "var(--cdBg)", marginBottom: 16, ...style }}>
      {children}
    </div>
  );
}
FileTree.File = FileTreeFile;
FileTree.Folder = FileTreeFolder;
