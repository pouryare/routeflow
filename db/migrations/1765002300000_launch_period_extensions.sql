-- Up Migration
-- rf: expand-only
SET lock_timeout = '5s';
SET statement_timeout = '30s';
ALTER TABLE launch_setups ADD COLUMN extension_history jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Down Migration
-- squawk-ignore ban-drop-column
ALTER TABLE launch_setups DROP COLUMN extension_history;
