-- Up Migration
-- rf: expand-only
-- squawk-ignore-file adding-foreign-key-constraint, ban-drop-table
SET lock_timeout = '5s';
SET statement_timeout = '30s';

CREATE TABLE launch_comparisons (
  id uuid PRIMARY KEY,
  organization_id bigint NOT NULL REFERENCES organizations(id),
  setup_id uuid NOT NULL,
  business_day date NOT NULL,
  metric text NOT NULL CHECK (metric IN ('sales','receipts','deliveries','stock')),
  facility_id bigint REFERENCES facilities(id),
  product_id bigint REFERENCES products(id),
  counted_at timestamptz,
  period text NOT NULL DEFAULT 'day' CHECK (period IN ('day','week')),
  observed numeric(20,6) NOT NULL CHECK (observed >= 0),
  expected numeric(20,6) NOT NULL,
  source text NOT NULL CHECK (length(trim(source)) BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','waiting','corrected','accepted')),
  assigned_to bigint REFERENCES users(id),
  recorded_by bigint NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,setup_id) REFERENCES launch_setups(organization_id,id),
  UNIQUE (organization_id,id),
  CHECK ((metric = 'stock' AND period = 'week' AND facility_id IS NOT NULL AND product_id IS NOT NULL AND counted_at IS NOT NULL)
    OR (metric <> 'stock' AND facility_id IS NULL AND product_id IS NULL AND counted_at IS NULL))
);
CREATE INDEX launch_comparison_day ON launch_comparisons (organization_id,setup_id,business_day DESC,recorded_at DESC);
CREATE INDEX launch_comparison_assignment ON launch_comparisons (organization_id,assigned_to,status);

CREATE TABLE launch_investigation_events (
  id uuid PRIMARY KEY,
  organization_id bigint NOT NULL,
  comparison_id uuid NOT NULL,
  note text NOT NULL CHECK (length(trim(note)) BETWEEN 3 AND 1000),
  evidence text,
  status text NOT NULL,
  assignee bigint REFERENCES users(id),
  actor bigint NOT NULL REFERENCES users(id),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,comparison_id) REFERENCES launch_comparisons(organization_id,id)
);
CREATE INDEX launch_investigations_recent ON launch_investigation_events (organization_id,comparison_id,occurred_at DESC);

CREATE TABLE launch_reconciliation_preferences (
  organization_id bigint NOT NULL REFERENCES organizations(id),
  user_id bigint NOT NULL REFERENCES users(id),
  daily_time text CHECK (daily_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  weekly_day bigint CHECK (weekly_day BETWEEN 0 AND 6),
  weekly_time text CHECK (weekly_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  push_enabled boolean NOT NULL DEFAULT false,
  PRIMARY KEY(organization_id,user_id)
);

CREATE TABLE launch_history_evidence (
  id uuid PRIMARY KEY,
  organization_id bigint NOT NULL,
  setup_id uuid NOT NULL,
  business_day date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('invoice','receipt','credit','stock')),
  customer_id bigint REFERENCES customers(id),
  facility_id bigint REFERENCES facilities(id),
  product_id bigint REFERENCES products(id),
  signed_qty numeric(20,6) NOT NULL CHECK (signed_qty <> 0),
  reference text NOT NULL CHECK (length(trim(reference)) BETWEEN 1 AND 200),
  evidence text NOT NULL CHECK (length(trim(evidence)) BETWEEN 1 AND 2000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
  submitted_by bigint NOT NULL REFERENCES users(id),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by bigint REFERENCES users(id),
  reviewed_at timestamptz,
  decision_note text,
  FOREIGN KEY (organization_id,setup_id) REFERENCES launch_setups(organization_id,id),
  UNIQUE NULLS NOT DISTINCT (organization_id,setup_id,business_day,kind,customer_id,facility_id,product_id,reference),
  CHECK ((kind = 'stock' AND customer_id IS NULL AND facility_id IS NOT NULL AND product_id IS NOT NULL)
    OR (kind <> 'stock' AND customer_id IS NOT NULL AND facility_id IS NULL AND product_id IS NULL))
);
CREATE INDEX launch_history_reviews ON launch_history_evidence (organization_id,setup_id,status,business_day);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['launch_comparisons','launch_reconciliation_preferences','launch_history_evidence'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',table_name);
    EXECUTE format('CREATE POLICY rf_company ON %I USING (rf_scope_allows(organization_id)) WITH CHECK (rf_scope_allows(organization_id))',table_name);
  END LOOP;
END $$;
ALTER TABLE launch_investigation_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY rf_company ON launch_investigation_events FOR SELECT USING (rf_scope_allows(organization_id));
CREATE POLICY rf_launch_append ON launch_investigation_events FOR INSERT WITH CHECK (rf_scope_allows(organization_id));

INSERT INTO notification_types (organization_id,code,name_fa,category,directedness,priority,group_scope,active,created_at,updated_at,default_push,default_telegram)
VALUES (NULL,'launch.reconciliation','یادآوری تطبیق دوره','task','directed','NORMAL','type_day',1,now()::text,now()::text,0,0);

-- Down Migration
DELETE FROM notification_types WHERE organization_id IS NULL AND code = 'launch.reconciliation';
DROP TABLE launch_history_evidence;
DROP TABLE launch_reconciliation_preferences;
DROP TABLE launch_investigation_events;
DROP TABLE launch_comparisons;
