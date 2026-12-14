-- Up Migration
-- rf: contract
-- squawk-ignore-file ban-drop-constraint, constraint-missing-not-valid, prefer-robust-stmts
SET lock_timeout = '5s';
SET statement_timeout = '30s';

ALTER TABLE saved_views DROP CONSTRAINT saved_views_scope_check;
ALTER TABLE saved_views ADD CONSTRAINT saved_views_scope_check CHECK (scope IN ('orders', 'map', 'crm'));

-- Down Migration
DELETE FROM saved_views WHERE scope = 'crm';
ALTER TABLE saved_views DROP CONSTRAINT saved_views_scope_check;
ALTER TABLE saved_views ADD CONSTRAINT saved_views_scope_check CHECK (scope IN ('orders', 'map'));
