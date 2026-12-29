-- Keep old bodies and snapshots intact. The old publisher always used pages/<path>.md.
ALTER TABLE editor_pages ADD COLUMN source TEXT;
-- Stage the old paths to avoid unique-key collisions between "x" and "pages/x.md".
-- The old API stripped leading slashes. A staged path cannot be a final path.
UPDATE editor_pages SET source = path, path = '/editor-migration/' || id;
UPDATE editor_pages SET path = 'pages/' || source || '.md', source = NULL;
ALTER TABLE editor_pages ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
-- The old publisher did not store its exact output. Require review before
-- replacing a previously published file with reconstructed YAML.
ALTER TABLE editor_pages ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0;
ALTER TABLE editor_pages ADD COLUMN repository TEXT;
ALTER TABLE editor_pages ADD COLUMN branch TEXT;
-- Published rows may contain edits because the previous autosave left the status unchanged.
UPDATE editor_pages SET
  needs_review = github_blob_sha IS NOT NULL,
  repository = (SELECT github_repo FROM projects WHERE id = project_id),
  branch = (SELECT github_branch FROM projects WHERE id = project_id),
  status = 'draft';
ALTER TABLE editor_versions ADD COLUMN full_source INTEGER NOT NULL DEFAULT 0;
ALTER TABLE editor_pages ADD COLUMN edit_session TEXT;
ALTER TABLE editor_versions ADD COLUMN session_start INTEGER NOT NULL DEFAULT 0;
ALTER TABLE editor_versions ADD COLUMN published INTEGER NOT NULL DEFAULT 0;
-- Autosaves keep this timestamp even as their content and display time change.
ALTER TABLE editor_versions ADD COLUMN window_start INTEGER;
