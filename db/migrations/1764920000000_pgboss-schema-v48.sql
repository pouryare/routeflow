-- Up Migration
-- rf: contract
-- squawk-ignore-file ban-drop-column
-- pg-boss 12.40.0 getMigrationPlans("pgboss", 46), with transaction control
-- handled by node-pg-migrate. Older workers require the exact schema version.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE pgboss.schedule ADD COLUMN IF NOT EXISTS sent_on timestamptz;
ALTER TABLE pgboss.queue ADD COLUMN IF NOT EXISTS paused_on timestamptz;
UPDATE pgboss.version SET version = 48;

-- Down Migration
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE pgboss.queue DROP COLUMN IF EXISTS paused_on;
ALTER TABLE pgboss.schedule DROP COLUMN IF EXISTS sent_on;
UPDATE pgboss.version SET version = 46;
