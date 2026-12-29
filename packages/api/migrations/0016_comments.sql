-- Accounts created before verified OAuth emails could hold an unverified token.
-- Only a new sign-in can enable email-based access for those accounts.
ALTER TABLE users ADD COLUMN needs_email_check INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN verified_token TEXT;
CREATE UNIQUE INDEX users_verified_token ON users(verified_token);
UPDATE users SET needs_email_check = 1;

-- Keep the most recent assignment when spellings collide.
DELETE FROM project_roles WHERE rowid IN (
  SELECT rid FROM (
    SELECT rowid AS rid, row_number() OVER (
      PARTITION BY project_id, lower(trim(email)) ORDER BY created_at DESC, rowid DESC
    ) AS n FROM project_roles
  ) WHERE n > 1
);
UPDATE project_roles SET email = lower(trim(email));
CREATE INDEX project_role_lookup ON project_roles(lower(trim(email)), project_id);
CREATE UNIQUE INDEX project_role_address ON project_roles(project_id, lower(trim(email)));

ALTER TABLE editor_pages ADD COLUMN saved_by TEXT REFERENCES users(id);

CREATE TABLE editor_comments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  path TEXT NOT NULL,
  author_id TEXT NOT NULL REFERENCES users(id),
  body TEXT,
  quote TEXT,
  parent_id TEXT REFERENCES editor_comments(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_by TEXT REFERENCES users(id),
  resolved_at TEXT,
  FOREIGN KEY (project_id, path) REFERENCES editor_pages(project_id, path) ON DELETE CASCADE
);
CREATE INDEX editor_comments_page ON editor_comments(project_id, path);
CREATE INDEX editor_comments_parent ON editor_comments(parent_id);
