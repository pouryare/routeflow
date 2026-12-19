-- Up Migration
-- rf: contract
-- squawk-ignore-file adding-foreign-key-constraint, ban-drop-table, ban-drop-function
SET lock_timeout = '5s';
SET statement_timeout = '30s';

CREATE TABLE launch_setups (
  id uuid PRIMARY KEY,
  organization_id bigint NOT NULL UNIQUE REFERENCES organizations(id),
  cutover_at timestamptz NOT NULL,
  created_by bigint NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  revision bigint NOT NULL DEFAULT 0,
  selected_products bigint[] NOT NULL DEFAULT '{}',
  retained_customers bigint[],
  approved_by bigint REFERENCES users(id),
  approved_at timestamptz,
  activated_by bigint REFERENCES users(id),
  activated_at timestamptz,
  activation_result jsonb,
  UNIQUE (organization_id, id)
);

CREATE TABLE launch_opening_entries (
  id uuid PRIMARY KEY,
  organization_id bigint NOT NULL,
  setup_id uuid NOT NULL,
  customer_id bigint REFERENCES customers(id),
  facility_id bigint REFERENCES facilities(id),
  product_id bigint REFERENCES products(id),
  kind text NOT NULL CHECK (kind IN ('unknown', 'settled', 'debt', 'credit', 'stock')),
  quantity numeric(20,6),
  counted_at timestamptz,
  note text,
  entered_by bigint NOT NULL REFERENCES users(id),
  entered_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, setup_id) REFERENCES launch_setups(organization_id,id),
  UNIQUE NULLS NOT DISTINCT (organization_id, setup_id, customer_id, facility_id, product_id),
  CHECK ((kind = 'stock' AND customer_id IS NULL AND facility_id IS NOT NULL AND product_id IS NOT NULL
      AND quantity >= 0 AND quantity IS NOT NULL AND counted_at IS NOT NULL)
    OR (kind <> 'stock' AND customer_id IS NOT NULL AND facility_id IS NULL AND product_id IS NULL AND counted_at IS NULL
      AND CASE kind WHEN 'unknown' THEN quantity IS NULL WHEN 'settled' THEN quantity IS NOT NULL AND quantity = 0
        ELSE quantity IS NOT NULL AND quantity > 0 AND trunc(quantity) = quantity END))
);

CREATE TABLE launch_assignments (
  id uuid PRIMARY KEY,
  organization_id bigint NOT NULL,
  setup_id uuid NOT NULL,
  facility_id bigint REFERENCES facilities(id),
  customer_id bigint REFERENCES customers(id),
  assignee_id bigint NOT NULL REFERENCES users(id),
  assigned_by bigint NOT NULL REFERENCES users(id),
  FOREIGN KEY (organization_id, setup_id) REFERENCES launch_setups(organization_id,id),
  UNIQUE NULLS NOT DISTINCT (organization_id, setup_id, customer_id, facility_id),
  CHECK ((customer_id IS NOT NULL) <> (facility_id IS NOT NULL))
);
CREATE INDEX launch_assignment_user ON launch_assignments (organization_id, assignee_id);

CREATE TABLE launch_opening_corrections (
  id uuid PRIMARY KEY,
  organization_id bigint NOT NULL,
  setup_id uuid NOT NULL,
  opening_id uuid NOT NULL REFERENCES launch_opening_entries(id),
  before_qty numeric(20,6) NOT NULL,
  after_qty numeric(20,6) NOT NULL,
  reason text NOT NULL CHECK (length(trim(reason)) >= 3),
  recorded_by bigint NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, setup_id) REFERENCES launch_setups(organization_id,id)
);
CREATE INDEX launch_correction_opening ON launch_opening_corrections (organization_id, opening_id, recorded_at DESC);

CREATE TABLE launch_archive_records (
  organization_id bigint NOT NULL,
  setup_id uuid NOT NULL,
  record_kind text NOT NULL,
  record_key text NOT NULL,
  record_data jsonb NOT NULL,
  PRIMARY KEY (organization_id, setup_id,record_kind,record_key),
  FOREIGN KEY (organization_id, setup_id) REFERENCES launch_setups(organization_id,id)
);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['launch_setups','launch_opening_entries','launch_assignments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY rf_company ON %I USING (rf_scope_allows(organization_id)) WITH CHECK (rf_scope_allows(organization_id))', table_name);
  END LOOP;
  FOREACH table_name IN ARRAY ARRAY['launch_archive_records','launch_opening_corrections'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY rf_company ON %I FOR SELECT USING (rf_scope_allows(organization_id))', table_name);
    EXECUTE format('CREATE POLICY rf_launch_append ON %I FOR INSERT WITH CHECK (rf_scope_allows(organization_id))', table_name);
  END LOOP;
END $$;

CREATE FUNCTION rf_launch_record_live(org bigint, kind text, key text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM launch_setups s JOIN launch_archive_records a
      ON a.setup_id = s.id AND a.organization_id = s.organization_id
    WHERE s.organization_id = org AND s.activated_at IS NOT NULL
      AND a.record_kind = kind AND a.record_key = key
  )
$$;

CREATE FUNCTION rf_launch_customer_live(org bigint, customer bigint) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM launch_setups s JOIN launch_archive_records a
      ON a.setup_id = s.id AND a.organization_id = s.organization_id
    WHERE s.organization_id = org AND s.activated_at IS NOT NULL
      AND NOT (customer = ANY(s.retained_customers))
      AND a.record_kind = 'customers' AND a.record_key = customer::text
  )
$$;

CREATE POLICY rf_launch_customer ON customers AS RESTRICTIVE FOR ALL
  USING (rf_launch_customer_live(organization_id,id)) WITH CHECK (rf_launch_customer_live(organization_id,id));
CREATE POLICY rf_launch_customer ON contacts AS RESTRICTIVE FOR ALL
  USING (rf_launch_customer_live(organization_id,customer_id)) WITH CHECK (rf_launch_customer_live(organization_id,customer_id));

DO $$
DECLARE source text;
BEGIN
  FOREACH source IN ARRAY ARRAY[
    'orders', 'payments', 'journals', 'ledger_entries', 'stock_movements', 'stock_reservations',
    'deliveries', 'delivery_runs', 'purchases', 'batches', 'cheques', 'commission_payments',
    'driver_commission_payments', 'manager_commission_payments', 'sales', 'credit_approvals',
    'order_discounts', 'purchase_orders', 'cash_refunds', 'deposit_slips', 'expense_claims',
    'staff_loan_entries', 'samples', 'profit_splits', 'delivery_line_batches', 'order_events',
    'order_events_archive', 'activities', 'customer_holds', 'customer_loans', 'cash_handovers',
    'discount_commission_shares', 'order_transfers', 'delivery_ratings', 'entry_places', 'expense_receipts',
    'historical_returns', 'historical_sale_batch_approvals', 'payment_promises', 'profit_split_groups',
    'profit_split_lines', 'quality_complaints', 'reconciliations', 'staff_advance_requests', 'tasks'
  ] LOOP
    EXECUTE format('CREATE POLICY rf_launch_live ON %1$I AS RESTRICTIVE FOR ALL
      USING (rf_launch_record_live(organization_id,%1$L,id::text))
      WITH CHECK (rf_launch_record_live(organization_id,%1$L,id::text))', source);
  END LOOP;
END $$;

-- Down Migration
DO $$
DECLARE source text;
BEGIN
  FOR source IN SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'rf_launch_live' LOOP
    EXECUTE format('DROP POLICY rf_launch_live ON %I', source);
  END LOOP;
END $$;
DROP POLICY rf_launch_customer ON contacts;
DROP POLICY rf_launch_customer ON customers;
DROP FUNCTION rf_launch_customer_live(bigint,bigint);
DROP FUNCTION rf_launch_record_live(bigint,text,text);
DROP TABLE launch_archive_records;
DROP TABLE launch_opening_corrections;
DROP TABLE launch_assignments;
DROP TABLE launch_opening_entries;
DROP TABLE launch_setups;
