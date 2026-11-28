-- Up Migration
-- rf: expand-only
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE user_roles ADD COLUMN ends_on date;

CREATE VIEW active_user_roles WITH (security_invoker = true) AS
  SELECT user_id, role, ends_on
    FROM user_roles
   WHERE ends_on IS NULL OR ends_on >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tehran')::date;

GRANT SELECT ON active_user_roles TO routeflow_app;

-- Down Migration

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Rollback removes the view introduced by this migration.
-- squawk-ignore ban-drop-view
DROP VIEW active_user_roles;
-- squawk-ignore ban-drop-column
ALTER TABLE user_roles DROP COLUMN ends_on;
