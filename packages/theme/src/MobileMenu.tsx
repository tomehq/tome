import React, { useLayoutEffect, useRef } from "react";

export function Sidebar({ mobile, rtl, open, onClose, trigger, children }: {
  mobile: boolean;
  rtl: boolean;
  open: boolean;
  onClose: () => void;
  trigger: React.RefObject<HTMLButtonElement | null>;
  children: React.ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!panel || !open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.showModal();
    panel.querySelector("button")?.focus();
    return () => {
      panel.close();
      document.body.style.overflow = previous;
      trigger.current?.focus();
    };
  }, [mobile, open, trigger]);

  if (!mobile) {
    return (
      <aside inert={!open} style={{
        width: open ? 270 : 0, minWidth: open ? 270 : 0,
        background: "var(--sbBg)", [rtl ? "borderLeft" : "borderRight"]: "1px solid var(--bd)",
        display: "flex", flexDirection: "column",
        transition: "width .2s, min-width .2s", overflow: "hidden",
      }}>{children}</aside>
    );
  }

  return (
    <dialog ref={dialog} className="tome-mobile-menu" aria-label="Site navigation"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => {
        if (event.target === event.currentTarget || (event.target as Element).closest("a")) onClose();
      }}
      onKeyDown={event => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
        if (event.key !== "Tab") return;
        const items = event.currentTarget.querySelectorAll<HTMLElement>("a[href], button, select");
        const first = items[0];
        const last = items[items.length - 1];
        if (event.target === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }}>
      {open && <div>
        <button type="button" aria-label="Close navigation" onClick={onClose}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
            <path stroke="currentColor" strokeWidth="1.5" d="M3 3l12 12M15 3L3 15" />
          </svg>
        </button>
        {children}
      </div>}
    </dialog>
  );
}

export const mobileMenuStyles = `
.tome-mobile-menu { position: fixed; margin: 0; inset: 0; inset-inline-end: auto; width: min(320px, 90vw); max-width: none; height: 100dvh; max-height: none; border: 0; padding: 0; background: var(--sbBg); color: var(--tx); overscroll-behavior: contain; }
.tome-mobile-menu::backdrop { background: rgba(0,0,0,.4); }
.tome-mobile-menu > div { position: relative; min-height: 100%; padding-bottom: env(safe-area-inset-bottom); overflow-wrap: anywhere; }
.tome-mobile-menu > div > button { position: absolute; inset-inline-end: 8px; top: 8px; display: grid; place-items: center; background: none; border: 0; color: inherit; }
.tome-mobile-menu :is(button, a, select), .tome-header-mobile button { min-width: 44px; min-height: 44px; touch-action: manipulation; align-items: center; }
.tome-header-mobile button { justify-content: center; }
.tome-mobile-menu :focus-visible, .tome-header-mobile :focus-visible { outline: 2px solid var(--tx); outline-offset: -2px; }
.tome-mobile-links { padding: 0 14px 12px; display: grid; gap: 4px; }
.tome-mobile-links a, .tome-mobile-links label { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding-inline: 8px; color: var(--tx2); font-size: 14px; text-decoration: none; }
.tome-mobile-links select { font: inherit; font-size: 16px; color: var(--tx); background: var(--sf); border: 1px solid var(--bd); border-radius: var(--radius, 4px); padding-inline: 8px; max-width: 65%; }
`;
