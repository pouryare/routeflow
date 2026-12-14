-- Up Migration
-- rf: expand-only
-- squawk-ignore-file adding-foreign-key-constraint, ban-drop-table, ban-drop-column
SET lock_timeout = '5s';
SET statement_timeout = '30s';

ALTER TABLE organizations ADD COLUMN integrations_enabled boolean NOT NULL DEFAULT false;
CREATE TRIGGER audit_organizations_integrations_enabled AFTER UPDATE ON organizations FOR EACH ROW
  WHEN (OLD.integrations_enabled IS DISTINCT FROM NEW.integrations_enabled)
  EXECUTE FUNCTION rf_audit('integrations_enabled');

CREATE TABLE integration_keys (
  id uuid PRIMARY KEY,
  organization_id bigint NOT NULL REFERENCES organizations(id),
  user_id bigint NOT NULL REFERENCES users(id),
  name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  role text NOT NULL,
  scopes text[] NOT NULL,
  token_version bigint NOT NULL,
  created_at text NOT NULL,
  expires_at text NOT NULL,
  last_used_at text,
  revoked_at text,
  revoked_by bigint REFERENCES users(id)
);
CREATE INDEX integration_keys_company_user ON integration_keys (organization_id, user_id);
ALTER TABLE integration_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY rf_company ON integration_keys USING (rf_scope_allows(organization_id))
  WITH CHECK (rf_scope_allows(organization_id));

-- Down Migration
DROP TABLE integration_keys;
DROP TRIGGER audit_organizations_integrations_enabled ON organizations;
ALTER TABLE organizations DROP COLUMN integrations_enabled;
