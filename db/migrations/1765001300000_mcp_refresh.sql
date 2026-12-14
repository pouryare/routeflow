-- Up Migration
-- rf: expand-only
-- squawk-ignore-file ban-drop-column
SET lock_timeout = '5s';
SET statement_timeout = '30s';

ALTER TABLE integration_keys
  ADD COLUMN mcp_client_id text,
  ADD COLUMN mcp_refresh_hash text,
  ADD COLUMN mcp_refresh_until text;

-- Down Migration
ALTER TABLE integration_keys
  DROP COLUMN mcp_refresh_until,
  DROP COLUMN mcp_refresh_hash,
  DROP COLUMN mcp_client_id;
