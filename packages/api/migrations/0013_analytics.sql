ALTER TABLE deployments ADD COLUMN analytics_disabled INTEGER NOT NULL DEFAULT 0;

ALTER TABLE analytics_events ADD COLUMN page_id TEXT;
ALTER TABLE analytics_events ADD COLUMN rating TEXT CHECK (rating IN ('up', 'down'));
ALTER TABLE analytics_events ADD COLUMN comment TEXT;

-- 0002 covers site/type/date summaries. These cover the visitor limit and distinct counts.
CREATE INDEX idx_analytics_visitor_time ON analytics_events(site_id, session_id, created_at);
CREATE INDEX idx_analytics_views ON analytics_events(site_id, created_at, session_id)
  WHERE type = 'pageview';
CREATE INDEX idx_analytics_empty_search ON analytics_events(site_id, created_at, query)
  WHERE type = 'search' AND results_count = 0;
