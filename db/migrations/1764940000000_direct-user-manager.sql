-- Up Migration
-- rf: expand-only
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE users ADD COLUMN direct_manager_id bigint;

-- Down Migration
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- squawk-ignore ban-drop-column
ALTER TABLE users DROP COLUMN direct_manager_id;
