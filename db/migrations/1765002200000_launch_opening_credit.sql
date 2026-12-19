-- Up Migration
-- rf: expand-only
-- squawk-ignore-file adding-foreign-key-constraint, ban-drop-table
SET lock_timeout = '5s';
SET statement_timeout = '30s';
CREATE TABLE launch_credit_allocations (
  organization_id bigint NOT NULL,
  setup_id uuid NOT NULL,
  order_id bigint NOT NULL REFERENCES orders(id),
  customer_id bigint NOT NULL REFERENCES customers(id),
  amount_toman bigint NOT NULL CHECK (amount_toman > 0),
  PRIMARY KEY (organization_id,setup_id,order_id),
  FOREIGN KEY (organization_id,setup_id) REFERENCES launch_setups(organization_id,id)
);
CREATE INDEX launch_credit_by_customer ON launch_credit_allocations (organization_id,customer_id);
ALTER TABLE launch_credit_allocations ENABLE ROW LEVEL SECURITY;
CREATE POLICY rf_company ON launch_credit_allocations USING (rf_scope_allows(organization_id)) WITH CHECK (rf_scope_allows(organization_id));

-- Down Migration
DROP TABLE launch_credit_allocations;
