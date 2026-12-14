-- Up Migration
-- rf: expand-only
-- squawk-ignore-file adding-foreign-key-constraint, ban-drop-table
SET lock_timeout = '5s';
SET statement_timeout = '30s';

CREATE TABLE integration_corrections (
  id uuid PRIMARY KEY,
  organization_id bigint NOT NULL REFERENCES organizations(id),
  submitted_by bigint NOT NULL REFERENCES users(id),
  integration_key_id uuid NOT NULL REFERENCES integration_keys(id),
  fingerprint text NOT NULL,
  payload jsonb NOT NULL,
  preview jsonb NOT NULL,
  created_at text NOT NULL,
  expires_at text NOT NULL,
  decided_at text,
  decided_by bigint REFERENCES users(id),
  decision text CHECK (decision IN ('posted','dismissed')),
  result jsonb,
  UNIQUE (organization_id,fingerprint),
  CHECK ((decision IS NULL AND decided_at IS NULL AND decided_by IS NULL AND result IS NULL)
    OR (decision IS NOT NULL AND decided_at IS NOT NULL AND decided_by IS NOT NULL AND result IS NOT NULL))
);
CREATE INDEX integration_corrections_pending ON integration_corrections (organization_id, created_at DESC) WHERE decision IS NULL;
ALTER TABLE integration_corrections ENABLE ROW LEVEL SECURITY;
CREATE POLICY rf_company ON integration_corrections USING (rf_scope_allows(organization_id))
  WITH CHECK (rf_scope_allows(organization_id));

-- Down Migration
DROP TABLE integration_corrections;
