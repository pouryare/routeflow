-- Up Migration
-- rf: expand-only
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
ALTER TABLE organizations ADD COLUMN preline_color text;

-- Down Migration
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
-- squawk-ignore ban-drop-column
ALTER TABLE organizations DROP COLUMN preline_color;
