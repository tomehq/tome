-- Old deployments have no snapshot. Keep serving their existing prefixes.
ALTER TABLE deployments ADD COLUMN snapshot INTEGER NOT NULL DEFAULT 0;
ALTER TABLE deployments ADD COLUMN redirects TEXT;
ALTER TABLE projects ADD COLUMN legacy_bytes INTEGER;

CREATE TABLE deployment_files (
  deployment_id TEXT NOT NULL REFERENCES deployments(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  object_key TEXT,
  digest TEXT,
  bytes INTEGER NOT NULL DEFAULT 0,
  ready INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (deployment_id, path)
);
CREATE INDEX file_references ON deployment_files(object_key);

-- Object keys include a unique deployment ID and are never allocated again.
-- Queue the last unlink in the same transaction as the reference removal.
CREATE TABLE retired_objects (object_key TEXT PRIMARY KEY);
CREATE TRIGGER retire_file AFTER DELETE ON deployment_files
WHEN OLD.object_key IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM deployment_files WHERE object_key = OLD.object_key
)
BEGIN
  INSERT OR IGNORE INTO retired_objects VALUES (OLD.object_key);
END;

CREATE TABLE preview_builds (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  repository TEXT COLLATE NOCASE NOT NULL,
  pr_number INTEGER NOT NULL,
  branch TEXT NOT NULL,
  sha TEXT NOT NULL,
  state TEXT NOT NULL,
  comment_id INTEGER,
  posting_at INTEGER,
  PRIMARY KEY(project_id, repository, pr_number)
);
