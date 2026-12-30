import { useTabs } from "./interactions.js";
import { useEffect, useState } from "react";
import { StaticContent } from "./StaticContent.js";

export interface CodeSample {
  language: string;
  label: string;
  code: string;
}

export interface CodeSamplesProps {
  samples: CodeSample[];
}

export function CodeSamples({ samples }: CodeSamplesProps) {
  const [active, setActive] = useState(0);
  const tabs = useTabs(samples.length, active, setActive);

  const [notice, setNotice] = useState("");
  useEffect(() => setNotice(""), [active, samples[active]?.code]);
  if (samples.length === 0) return null;

  return (
    <div
      className="tome-code-samples"
      data-testid="code-samples"
      style={{
        border: "1px solid var(--bd)",
        borderRadius: "var(--radius, 8px)",
        overflow: "hidden",
      }}
    >
      <div {...tabs.list}
        style={{
          display: "flex",
          borderBottom: "1px solid var(--bd)",
          background: "var(--sf)",
          overflowX: "auto",
          WebkitOverflowScrolling: "touch" as any,
        }}
      >
        {samples.map((s, i) => (
          <button
            {...tabs.tab(i)}
            key={s.language}
            style={{
              minHeight: 44,
              padding: "8px 16px",
              fontSize: 13,
              fontWeight: 500,
              background: i === active ? "var(--cdBg)" : "transparent",
              color: i === active ? "var(--tx)" : "var(--tx2)",
              border: "none",
              borderBottom: i === active ? "2px solid var(--ac)" : "2px solid transparent",
              cursor: "pointer",
              fontFamily: "var(--font-body)",
              whiteSpace: "nowrap",
            }}
          >
            {s.label}
          </button>
        ))}
      </div>
      <StaticContent><p>{samples[active]?.label}</p></StaticContent>
      <pre
        {...tabs.panel}
        style={{
          margin: 0,
          padding: 16,
          background: "var(--cdBg)",
          overflow: "auto",
        }}
      >
        <code
          style={{
            fontSize: 13,
            fontFamily: "var(--font-code)",
          }}
        >
          {samples[active]?.code}
        </code>
      </pre>
      <button
        type="button"
        style={{
          minHeight: 44,
          background: "var(--sf)",
          color: "var(--tx)",
          border: 0,
          padding: "8px 16px",
          cursor: "pointer",
        }}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(samples[active].code);
            setNotice("Copied");
          } catch {
            setNotice("Select the code and copy it manually.");
          }
        }}
      >
        Copy {samples[active]?.label}
      </button>
      <span role="status">{notice}</span>
      <StaticContent>
        {samples.slice(1).map(sample => <div key={sample.language}><p>{sample.label}</p><pre><code>{sample.code}</code></pre></div>)}
      </StaticContent>
    </div>
  );
}
