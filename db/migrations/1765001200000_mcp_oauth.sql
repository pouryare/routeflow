-- Up Migration
-- rf: expand-only
-- squawk-ignore-file adding-foreign-key-constraint, ban-drop-table, ban-drop-column
SET lock_timeout = '5s';
SET statement_timeout = '30s';

ALTER TABLE integration_keys ADD COLUMN mcp_resource text;
CREATE TABLE mcp_authorization_codes (
  code_hash text PRIMARY KEY,
  organization_id bigint NOT NULL REFERENCES organizations(id),
  user_id bigint NOT NULL REFERENCES users(id),
  role text NOT NULL,
  token_version bigint NOT NULL,
  client_id text NOT NULL,
  redirect_uri text NOT NULL,
  resource text NOT NULL,
  challenge text NOT NULL,
  scopes text[] NOT NULL,
  expires_at text NOT NULL,
  consumed_at text
);
ALTER TABLE mcp_authorization_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY rf_company ON mcp_authorization_codes USING (rf_scope_allows(organization_id))
  WITH CHECK (rf_scope_allows(organization_id));

-- Down Migration
DROP TABLE mcp_authorization_codes;
ALTER TABLE integration_keys DROP COLUMN mcp_resource;
