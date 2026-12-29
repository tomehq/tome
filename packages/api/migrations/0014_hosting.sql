-- Old deployments have no snapshot. Keep serving their existing prefixes.
ALTER TABLE deployments ADD COLUMN snapshot INTEGER NOT NULL DEFAULT 0;
ALTER TABLE deployments ADD COLUMN redirects TEXT;
ALTER TABLE projects ADD COLUMN switched_at TEXT;
ALTER TABLE deployments ADD COLUMN live_order INTEGER;

-- A restore can happen in the same millisecond as a publish.
CREATE TRIGGER record_live AFTER UPDATE OF status ON deployments
WHEN NEW.status = 'live' AND NEW.branch_slug IS NULL AND NEW.snapshot = 1
BEGIN
  UPDATE deployments SET live_order = (
    SELECT coalesce(max(live_order), 0) + 1 FROM deployments WHERE project_id = NEW.project_id
  ) WHERE id = NEW.id;
END;

-- Keep quota usage even when a deployment is deleted. A restore doesn't
-- change finalized_at and never consumes another deployment.
CREATE TABLE deployment_usage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  started INTEGER NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id, month)
);
INSERT INTO deployment_usage (user_id, month, started, published)
  SELECT user_id, date('now','start of month'), count(*), count(finalized_at)
  FROM deployments WHERE created_at >= datetime('now','start of month') GROUP BY user_id;

CREATE TRIGGER count_start AFTER INSERT ON deployments
BEGIN
  INSERT INTO deployment_usage(user_id, month, started) VALUES (NEW.user_id, date('now','start of month'), 1)
    ON CONFLICT(user_id, month) DO UPDATE SET started = started + 1;
END;
CREATE TRIGGER count_publish AFTER UPDATE OF finalized_at ON deployments
WHEN OLD.finalized_at IS NULL AND NEW.finalized_at IS NOT NULL
BEGIN
  INSERT INTO deployment_usage(user_id, month, published) VALUES (NEW.user_id, date('now','start of month'), 1)
    ON CONFLICT(user_id, month) DO UPDATE SET published = published + 1;
END;

-- Every upload adds up the account's live versions.
CREATE INDEX live_deployments ON deployments(user_id) WHERE status = 'live';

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
