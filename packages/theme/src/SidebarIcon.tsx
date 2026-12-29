import React from "react";

// Names used in Tome's documentation. Unknown names leave the title alone.
export const sidebarIconPaths: Record<string, string> = {
  book: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  download: "M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5",
  "file-text": "M5 2h9l5 5v15H5ZM14 2v6h5M9 12h6m-6 4h4",
  "file-code": "M5 2h9l5 5v15H5ZM14 2v6h5m-9 4-2 2 2 2m4-4 2 2-2 2",
  terminal: "M3 5l7 7-7 7m10 0h8",
  code: "M7 6l-5 6 5 6M17 6l5 6-5 6M14 3l-4 18",
  cloud: "M6 19a5 5 0 0 1-1-10 7 7 0 0 1 14 1 4.5 4.5 0 0 1-1 9Z",
  "cloud-download": "M5 17A5 5 0 0 1 5 8a7 7 0 0 1 14 1 4 4 0 0 1 0 8m-7-6v10m-4-4 4 4 4-4",
  globe: "M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20ZM2 12h20M12 2q-8 10 0 20 8-10 0-20Z",
  "eye-off": "M3 3l18 18M9 6Q16 3 22 12l-3 4M5 8l-3 4q6 9 13 6",
  "arrow-right-arrow-left": "M3 7h18l-4-4m4 4-4 4m4 6H3l4-4m-4 4 4 4",
  "arrow-turn-right": "M5 20v-8q0-4 4-4h11l-5-5m5 5-5 5",
  search: "M10 3a7 7 0 1 0 0 14 7 7 0 1 0 0-14Zm5 12 6 6",
  gear: "M12 5a7 7 0 1 0 0 14 7 7 0 1 0 0-14ZM12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6ZM12 2v3m7-1-2 3m5 5h-3m1 7-3-2m-5 5v-3m-7 1 2-3m-5-5h3M4 5l3 2",
  layers: "M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5",
  folder: "M2 5h8l2 3h10v12H2Z",
  lock: "M5 10h14v11H5Zm3 0V7a4 4 0 0 1 8 0v3m-4 4v3",
  zap: "M14 2 4 14h7l-1 8 10-12h-7Z",
  map: "M2 6l7-3 6 3 7-3v15l-7 3-6-3-7 3Zm7-3v15m6 3V6",
  puzzle: "M3 4h6a3 3 0 1 1 6 0h5v6a3 3 0 1 1 0 6v5h-6a3 3 0 1 0-6 0H3v-6a3 3 0 1 0 0-6Z",
  rocket: "M7 13Q12 2 22 2q0 10-11 15ZM7 13H2l4-5h4m1 9v5l5-4v-4M6 17l-4 5m13-14h1",
  palette: "M12 2a10 10 0 1 0 0 20q3 0 2-3t3-4q5 0 5-5a10 9 0 0 0-10-8ZM7 10h1m3-4h1m4 2h1M6 15h1",
  swatches: "M3 3h6v15a3 3 0 0 1-6 0ZM3 9h6m0 2 7-7 4 4L8 20m6-5h7v6H6",
};

export function SidebarIcon({ name }: { name: string }) {
  const path = Object.hasOwn(sidebarIconPaths, name) && sidebarIconPaths[name];
  if (!path) return /^\p{Extended_Pictographic}\uFE0F?$/u.test(name) ? <span aria-hidden="true">{name}</span> : null;
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" style={{ flexShrink: 0 }}
      fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  );
}
