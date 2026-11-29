-- Up Migration
-- rf: expand-only
-- squawk-ignore-file adding-foreign-key-constraint, ban-drop-column, require-concurrent-index-creation, require-concurrent-index-deletion
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE photos ADD COLUMN activity_id bigint REFERENCES activities(id) ON DELETE SET NULL;
CREATE INDEX photos_activity_id_idx ON photos (activity_id);

-- Down Migration
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
DROP INDEX IF EXISTS photos_activity_id_idx;
-- squawk-ignore ban-drop-column
ALTER TABLE photos DROP COLUMN activity_id;
