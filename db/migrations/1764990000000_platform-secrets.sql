-- Up Migration
-- rf: expand-only
-- squawk-ignore-file ban-drop-table

SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Sealed platform secrets the owner manages from the dashboard (map API keys first).
-- Values are AES-256-GCM sealed under SESSION_SECRET (lib/auth.ts sealSecret), like
-- TOTP and storage secrets; last4 is kept denormalized so the masked status can be
-- shown without unsealing. Fixed key list: one slot per keyed map service.

CREATE TABLE platform_secrets (
  key text PRIMARY KEY CHECK (key IN ('map_protomaps_key', 'map_stadia_key')),
  sealed text NOT NULL,
  last4 text NOT NULL CHECK (length(last4) = 4),
  updated_by bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON platform_secrets TO routeflow_app;

-- Down Migration
DROP TABLE IF EXISTS platform_secrets;
