-- Up Migration
-- rf: expand-only
-- squawk-ignore-file ban-drop-constraint, constraint-missing-not-valid, prefer-robust-stmts
-- Task 9 (hex-selection-map-weather): saved map camera views ride the same saved_views
-- table under scope 'map'. The original check allowed only 'orders'; widen it. Existing
-- rows are untouched, and the unique (user_id, scope, name) key already keeps the two
-- scopes apart.
SET lock_timeout = '5s';
SET statement_timeout = '30s';

ALTER TABLE saved_views DROP CONSTRAINT saved_views_scope_check;
ALTER TABLE saved_views ADD CONSTRAINT saved_views_scope_check CHECK (scope IN ('orders', 'map'));

-- Down Migration
DELETE FROM saved_views WHERE scope = 'map';
ALTER TABLE saved_views DROP CONSTRAINT saved_views_scope_check;
ALTER TABLE saved_views ADD CONSTRAINT saved_views_scope_check CHECK (scope IN ('orders'));
