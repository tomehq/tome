-- Numeric GitHub account id, linked at the first GitHub sign-in.
-- Repository access checks use it. NULL means the user has not signed in with GitHub.
ALTER TABLE users ADD COLUMN github_user_id INTEGER;
CREATE UNIQUE INDEX idx_users_github_user_id ON users(github_user_id);
