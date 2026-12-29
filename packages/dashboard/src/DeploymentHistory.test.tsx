import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DeploymentHistory } from "./DeploymentHistory";

it("offers restore only for previous releases, confirms and surfaces API errors", async () => {
  const statuses = ["live", "previous", "uploading", "failed", "preview", "expired", "archived"];
  const deployments = statuses.map(status => ({ status, id: status + "-id", createdAt: "2026-12-29 10:00:00",
    fileCount: 3, totalSize: 12, finalizedAt: null, url: null }));
  const onChange = vi.fn().mockRejectedValue(new Error("Already removed"));
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  try {
    render(<DeploymentHistory deployments={deployments} onChange={onChange} formatBytes={String} />);
    for (const label of ["Live", "Previous", "Uploading", "Failed", "Preview", "Expired", "Older"]) {
      expect(screen.getByText(label).classList.contains("deploy-status")).toBe(true);
    }
    expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(6);
    const restore = screen.getByRole("button", { name: "Restore" });
    fireEvent.click(restore);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(restore);
    expect(onChange).toHaveBeenCalledWith("previous-id", true);
    expect((await screen.findByRole("alert")).textContent).toBe("Already removed");
  } finally {
    confirm.mockRestore();
  }
});
