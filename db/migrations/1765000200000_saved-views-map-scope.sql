-- Up Migration
-- rf: expand-only
-- Task 9 (hex-selection-map-weather): saved map camera views ride the same saved_views
-- table under scope 'map'. The original check allowed only 'orders'; widen it. Existing
-- rows are untouched, and the unique (user_id, scope, name) key already keeps the two
-- scopes apart.
SET lock_timeout = '5s';
SET statement_timeout = '30s';

-- squawk-ignore-next-line ban-drop-constraint: replacing the check with a wider one in the same migration; existing rows still satisfy it
ALTER TABLE saved_views DROP CONSTRAINT saved_views_scope_check;
ALTER TABLE saved_views ADD CONSTRAINT saved_views_scope_check CHECK (scope IN ('orders', 'map')) NOT VALID;
ALTER TABLE saved_views VALIDATE CONSTRAINT saved_views_scope_check;

-- Down Migration
DELETE FROM saved_views WHERE scope = 'map';
-- squawk-ignore-next-line ban-drop-constraint: restoring the original narrower check after deleting the widened rows above
ALTER TABLE saved_views DROP CONSTRAINT saved_views_scope_check;
ALTER TABLE saved_views ADD CONSTRAINT saved_views_scope_check CHECK (scope IN ('orders')) NOT VALID;
ALTER TABLE saved_views VALIDATE CONSTRAINT saved_views_scope_check;
