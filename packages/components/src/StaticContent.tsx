import React, { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const browser = () => false;
const server = () => true;

export function useStaticContent() {
  return useSyncExternalStore(subscribe, browser, server);
}

// Include inactive panels in the HTML and the first hydration pass. Once
// interactive, leave only the selected panel mounted as in client rendering.
export function StaticContent({ children }: { children: React.ReactNode }) {
  const initial = useStaticContent();
  return initial ? <div className="tome-static" style={{ display: "none" }}>{children}</div> : null;
}
