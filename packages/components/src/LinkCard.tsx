import React from "react";
import { useComponentStyles } from "./interactions.js";

// Keep the requested columns where there is room. Below about 620px, cards need 200px each.
export function cardColumns(cols: number) {
  return `repeat(auto-fill, minmax(min(100%, max(min(200px, 820px - 100%), (100% - ${12 * (cols - 1)}px) / ${cols})), 1fr))`;
}

export interface LinkCardProps extends Omit<React.ComponentPropsWithoutRef<"a">, "title" | "children"> {
  href: string;
  title: string;
  description?: string;
  icon?: string;
  external?: boolean;
}

export function LinkCard({ href, title, description, icon, external, className, style, ...props }: LinkCardProps) {
  useComponentStyles();
  const isExternal = external ?? href.startsWith("http");

  return (
    <a
      className={className ? `tome-link-card ${className}` : "tome-link-card"}
      href={href}
      target={isExternal ? "_blank" : undefined}
      rel={isExternal ? "noopener noreferrer" : undefined}
      {...props}
      style={{
        display: "block",
        padding: "16px 20px",
        border: "1px solid var(--bd)",
        borderRadius: "var(--radius, 8px)",
        textDecoration: "none",
        color: "inherit",
        background: "var(--sf)",
        transition: "border-color 0.15s, background 0.15s",
        cursor: "pointer",
        ...style,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {icon && <span style={{ fontSize: 18 }}>{icon}</span>}
        <span style={{ fontWeight: 600, fontSize: 15, color: "var(--tx)" }}>{title}</span>
        <span style={{ marginLeft: "auto", color: "var(--tx2)", fontSize: 14 }}>
          {isExternal ? "↗" : "→"}
        </span>
      </div>
      {description && (
        <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--tx2)", lineHeight: 1.5 }}>
          {description}
        </p>
      )}
    </a>
  );
}

export interface CardGridProps extends React.ComponentPropsWithoutRef<"div"> {
  columns?: 2 | 3;
  cols?: 2 | 3;
  children: React.ReactNode;
}

export function CardGrid({ columns, cols = 2, children, style, ...props }: CardGridProps) {
  return (
    <div {...props} style={{
      display: "grid",
      gridTemplateColumns: cardColumns(columns ?? cols),
      gap: 12,
      marginTop: 16,
      marginBottom: 16,
      ...style,
    }}>
      {children}
    </div>
  );
}
