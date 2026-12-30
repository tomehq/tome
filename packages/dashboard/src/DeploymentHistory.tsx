import React, { useState } from "react";

export interface Deployment {
  id: string;
  status: string;
  fileCount: number;
  totalSize: number;
  createdAt: string;
  finalizedAt: string | null;
  url: string | null;
}

interface Props {
  deployments: Deployment[];
  onChange(id: string, restore: boolean): Promise<void>;
  formatBytes(bytes: number): string;
}

const statusLabels: Record<string, string> = {
  live: "Live", previous: "Previous", preview: "Preview", expired: "Expired",
  uploading: "Uploading", failed: "Failed", archived: "Older", superseded: "Older",
};

function date(value: string) {
  const utc = value.includes("T") ? value : value.replace(" ", "T") + "Z";
  return new Date(utc).toLocaleString();
}

export function DeploymentHistory({ deployments, onChange, formatBytes }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const table = React.useRef<HTMLDivElement>(null);
  if (!deployments.length) return <p>No deployments yet.</p>;

  async function change(d: Deployment, restore: boolean) {
    const message = restore
      ? `Restore the deployment from ${date(d.createdAt)}? It will replace the live site and its chat settings.`
      : "Delete this deployment? This cannot be undone.";
    if (!window.confirm(message)) return;
    if (table.current?.contains(document.activeElement)) table.current.focus({ preventScroll: true });
    setBusy(true);
    setError("");
    try {
      await onChange(d.id, restore);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update this deployment.");
    } finally {
      setBusy(false);
    }
  }

  const grid = { gridTemplateColumns: "1.5fr 108px .6fr 1fr 2fr 165px", minWidth: 800 };
  return <>
    <p style={{ color: "var(--txM)", marginBottom: 12 }}>
      To delete the live deployment, restore or publish another version first.
    </p>
    {error && <p role="alert">{error}</p>}
    <div ref={table} tabIndex={-1} className="deploy-table-wrap" style={{ overflowX: "auto" }} aria-busy={busy}>
      <div className="table-header" style={grid}>
        <span>Deployment ID</span><span>Status</span><span>Files</span><span>Size</span><span>Created</span><span>Actions</span>
      </div>
      {deployments.map(d => (
        <div key={d.id} className="table-row" style={grid}>
          <code>{d.id.slice(0, 12)}</code>
          <span className={"deploy-status status-" + d.status}>
            {d.status === "preview" && d.url ? <a href={d.url}>Preview</a> : statusLabels[d.status] ?? "Older"}
          </span>
          <span>{d.fileCount.toLocaleString()}</span>
          <span>{formatBytes(d.totalSize)}</span>
          <span>{date(d.createdAt)}</span>
          <span style={{ display: "flex", gap: 6 }}>
            {d.status === "previous" &&
              <button className="btn-ghost" style={{ minHeight: 44, padding: 8 }} disabled={busy}
                onClick={() => change(d, true)}>Restore</button>}
            {d.status !== "live" &&
              <button className="btn-ghost btn-danger" style={{ minHeight: 44, padding: 8 }} disabled={busy}
                onClick={() => change(d, false)}>Delete</button>}
          </span>
        </div>
      ))}
    </div>
  </>;
}
