ALTER TABLE deployments ADD COLUMN has_chat INTEGER NOT NULL DEFAULT 0;

CREATE TABLE chat_usage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  used INTEGER NOT NULL CHECK (used >= 0),
  PRIMARY KEY (user_id, month)
);

CREATE TABLE chat_visitors (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  visitor_hash TEXT NOT NULL,
  questions INTEGER NOT NULL,
  minute TEXT NOT NULL,
  minute_questions INTEGER NOT NULL,
  PRIMARY KEY (project_id, day, visitor_hash)
);
CREATE INDEX idx_chat_visitors_day ON chat_visitors(day);

CREATE TABLE chat_questions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('answered', 'no_answer', 'stopped', 'failed')),
  page TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_chat_questions_project ON chat_questions(project_id, created_at, id);
CREATE INDEX idx_chat_questions_created ON chat_questions(created_at);
