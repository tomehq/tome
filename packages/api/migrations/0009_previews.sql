-- Existing deployments have no branch slug and remain production deployments.
ALTER TABLE deployments ADD COLUMN branch_slug TEXT;
ALTER TABLE deployments ADD COLUMN branch TEXT;
ALTER TABLE deployments ADD COLUMN pr_number INTEGER;
ALTER TABLE deployments ADD COLUMN commit_sha TEXT;
ALTER TABLE deployments ADD COLUMN expires_at TEXT;

CREATE UNIQUE INDEX idx_live_preview ON deployments(project_id, branch_slug)
  WHERE branch_slug IS NOT NULL AND status = 'live';
