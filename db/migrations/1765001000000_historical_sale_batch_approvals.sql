-- Up Migration
-- rf: expand-only
-- squawk-ignore-file adding-foreign-key-constraint, ban-drop-table
SET lock_timeout = '5s';
SET statement_timeout = '30s';

CREATE TABLE historical_sale_batch_approvals (
  id uuid PRIMARY KEY,
  organization_id bigint NOT NULL REFERENCES organizations(id),
  submitted_by bigint NOT NULL REFERENCES users(id),
  integration_key_id uuid NOT NULL REFERENCES integration_keys(id),
  sales jsonb NOT NULL,
  preview jsonb NOT NULL,
  created_at text NOT NULL,
  expires_at text NOT NULL,
  posted_at text,
  approved_by bigint REFERENCES users(id),
  posted_outcomes jsonb,
  CHECK ((posted_at IS NULL AND approved_by IS NULL AND posted_outcomes IS NULL)
    OR (posted_at IS NOT NULL AND approved_by IS NOT NULL AND posted_outcomes IS NOT NULL))
);
CREATE INDEX historical_sale_batch_approvals_review ON historical_sale_batch_approvals (organization_id, created_at DESC)
  WHERE posted_at IS NULL;
ALTER TABLE historical_sale_batch_approvals ENABLE ROW LEVEL SECURITY;
CREATE POLICY rf_company ON historical_sale_batch_approvals USING (rf_scope_allows(organization_id))
  WITH CHECK (rf_scope_allows(organization_id));

-- Down Migration
DROP TABLE historical_sale_batch_approvals;
