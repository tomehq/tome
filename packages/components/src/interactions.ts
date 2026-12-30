import { useId, useInsertionEffect, type KeyboardEvent } from "react";

// Components can be used without the reader. Install the shared interaction
// rules once, without repeating a style tag in every prerendered card.
export function useComponentStyles() {
  useInsertionEffect(() => {
    if (document.getElementById("tome-component-styles")) return;
    const style = document.createElement("style");
    style.id = "tome-component-styles";
    style.textContent = `
      .tome-tabs > button { flex-shrink: 0; }
      .tome-tabs > button:focus-visible, .tome-label:focus-visible { outline-offset: -2px; }
      @media (pointer: coarse) {
        .tome-control, .tome-tabs > button, .tome-label { min-width: 44px; min-height: 44px; }
      }
      @media (hover: hover) and (pointer: fine) {
        a.tome-card:hover > div { border-color: var(--ac) !important; box-shadow: 0 4px 16px rgba(0,0,0,.1) !important; }
        a.tome-link-card[href]:hover { border-color: var(--ac) !important; background: var(--sfH) !important; }
      }
      @media (prefers-reduced-motion: reduce) {
        .tome-card > div, .tome-link-card, .tome-label span, .tome-control, .tome-js { transition: none !important; }
      }
    `;
    document.head.append(style);
  }, []);
}

export function useTabs(count: number, active: number, select: (index: number) => void) {
  useComponentStyles();
  const id = useId();
  return {
    list: { role: "tablist", className: "tome-tabs" },
    tab: (index: number) => ({
      type: "button" as const,
      role: "tab",
      id: `${id}-${index}`,
      "aria-selected": index === active,
      "aria-controls": id,
      tabIndex: index === active ? 0 : -1,
      onClick: () => select(index),
      onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
        // Alt+ArrowLeft and friends belong to the browser.
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
        let next;
        switch (event.key) {
          case "Home": next = 0; break;
          case "End": next = count - 1; break;
          case "ArrowRight": next = index + (rtl ? -1 : 1); break;
          case "ArrowLeft": next = index + (rtl ? 1 : -1); break;
          default: return;
        }
        event.preventDefault();
        next = (next + count) % count;
        select(next);
        document.getElementById(`${id}-${next}`)?.focus();
      },
    }),
    panel: { role: "tabpanel", id, "aria-labelledby": `${id}-${active}`, tabIndex: 0 },
  };
}
