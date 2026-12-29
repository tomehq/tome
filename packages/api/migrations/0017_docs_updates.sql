ALTER TABLE projects ADD COLUMN docs_updates INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN docs_generation INTEGER NOT NULL DEFAULT 0;

-- A new connection needs new consent, even if the owner later reconnects the old one.
CREATE TRIGGER docs_connection AFTER UPDATE OF github_repo, github_branch, user_id ON projects
WHEN OLD.github_repo IS NOT NEW.github_repo OR OLD.github_branch IS NOT NEW.github_branch
  OR OLD.user_id IS NOT NEW.user_id
BEGIN
  UPDATE projects SET docs_updates = 0 WHERE id = NEW.id;
END;

CREATE TRIGGER docs_consent AFTER UPDATE OF docs_updates ON projects
WHEN NEW.docs_updates <> OLD.docs_updates
BEGIN
  UPDATE projects SET docs_generation = docs_generation + 1 WHERE id = NEW.id;
END;

CREATE TRIGGER docs_plan AFTER UPDATE OF plan ON users WHEN NEW.plan <> OLD.plan
BEGIN
  UPDATE projects SET docs_generation = docs_generation + 1,
    docs_updates = CASE WHEN NEW.plan IN ('cloud','team') THEN docs_updates ELSE 0 END
    WHERE user_id = NEW.id;
END;

CREATE TABLE docs_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  repository TEXT NOT NULL COLLATE NOCASE,
  branch TEXT NOT NULL,
  generation INTEGER NOT NULL,
  pr INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting',
  reason TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  started_at REAL,
  charged_month TEXT,
  commit_sha TEXT,
  pull_body TEXT,
  dropped TEXT NOT NULL DEFAULT '',
  result_pr INTEGER,
  UNIQUE (project_id, repository, pr)
);
CREATE INDEX docs_queue ON docs_runs(state, id);
CREATE INDEX docs_served ON docs_runs(user_id, started_at);
CREATE INDEX docs_branch ON docs_runs(repository, pr, state);

-- Keep account usage even when a project is deleted.
CREATE TABLE docs_usage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  used INTEGER NOT NULL,
  PRIMARY KEY (user_id, month)
);

CREATE TRIGGER count_docs_run AFTER UPDATE OF charged_month ON docs_runs
WHEN OLD.charged_month IS NULL AND NEW.charged_month IS NOT NULL
BEGIN
  INSERT INTO docs_usage(user_id, month, used) VALUES (NEW.user_id, NEW.charged_month, 1)
  ON CONFLICT(user_id, month) DO UPDATE SET used = used + 1;
END;
