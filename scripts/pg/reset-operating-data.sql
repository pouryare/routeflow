-- One-company reset after a verified backup, with the app and workers stopped.
-- Supply -v apply=true to commit. Otherwise the complete reset is rehearsed and rolled back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '90s';
DO $$
BEGIN
  IF (SELECT count(*) FROM organizations) <> 1 THEN
    RAISE EXCEPTION 'This reset is designed for a single-company database';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE active=1 AND role='owner') THEN
    RAISE EXCEPTION 'No active company owner found';
  END IF;
END $$;

CREATE TEMP TABLE reset_kept ON COMMIT DROP AS
SELECT 'users' AS name,count(*) AS n FROM users UNION ALL
SELECT 'user_roles',count(*) FROM user_roles UNION ALL
SELECT 'organizations',count(*) FROM organizations UNION ALL
SELECT 'groups',count(*) FROM groups UNION ALL
SELECT 'facilities',count(*) FROM facilities UNION ALL
SELECT 'vehicles',count(*) FROM vehicles UNION ALL
SELECT 'bank_accounts',count(*) FROM bank_accounts;

-- Preserve the sync watermark and emit tombstones before deleting cached entities.
DO $$
DECLARE item record; org bigint := (SELECT id FROM organizations);
BEGIN
  FOR item IN SELECT unnest(ARRAY[
    'products','packagings','product_prices','delivery_runs','delivery_stops',
    'lead_run_stops','run_facility_stops','run_unload_lines','saved_locations',
    'orders','order_lines','customers','deliveries'
  ]) AS name LOOP
    EXECUTE format('INSERT INTO deleted_rows(organization_id,entity_type,entity_id,deleted_at)
       SELECT $1,%L,id,now()::text FROM %I',item.name,item.name) USING org;
  END LOOP;
END $$;

-- Use explicit tables and PostgreSQL FK dependency checking; do not cascade into retained tables.
CREATE TEMP TABLE reset_tables(name text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO reset_tables VALUES
 ('activities'),('activity_log'),('air_snapshots'),('alerts'),('assets'),('batches'),
 ('cash_handovers'),('cash_refunds'),('change_requests'),('chat_messages'),('chat_reads'),
 ('cheques'),('churn_models'),('churn_scores'),('commission_payments'),('contact_preferences'),
 ('contacts'),('credit_approvals'),('crm_history_review'),('crm_not_duplicates'),
 ('custom_field_values'),('custom_fields'),('customer_holds'),('customer_loans'),('customer_segments'),
 ('customer_tags'),('customers'),('day_wrapups'),('deliveries'),('delivery_line_batches'),
 ('delivery_lines'),('delivery_ratings'),('delivery_runs'),('delivery_stops'),('deposit_slips'),
 ('discount_commission_shares'),('driver_commission_payments'),('entry_places'),('events'),
 ('events_archive'),('expense_claims'),('expense_receipts'),('export_jobs'),('fiscal_periods'),
 ('forecast_models'),('forecasts'),('hex_area_cells'),('hex_areas'),('historical_returns'),
 ('historical_sale_batch_approvals'),('historical_staff_assignments'),('historical_supplier_quotes'),
 ('integration_corrections'),('journals'),('kpi_snapshots'),('launch_archive_records'),
 ('launch_assignments'),('launch_comparisons'),('launch_credit_allocations'),('launch_history_evidence'),
 ('launch_investigation_events'),('launch_opening_corrections'),('launch_opening_entries'),
 ('launch_reconciliation_preferences'),('launch_setups'),('lead_import_items'),
 ('lead_import_jobs'),('lead_list_items'),('lead_lists'),('lead_run_stops'),('lead_visit_activities'),
 ('ledger_entries'),('live_connections'),('live_events'),('live_events_archive'),('live_latest'),
 ('live_presence'),('live_viewing'),('manager_commission_payments'),('notification_attempts'),
 ('notification_deliveries'),('notifications'),('notifications_archive'),('order_discounts'),
 ('order_events'),('order_events_archive'),('order_lines'),('order_transfers'),('orders'),('packagings'),
 ('payment_allocations'),('payment_promises'),('payments'),('period_openings'),('photo_comments'),
 ('photos'),('price_base_links'),('price_bases'),('private_categories'),('problem_reports'),
 ('product_costs'),('product_prices'),('products'),('profit_split_groups'),('profit_split_lines'),
 ('profit_splits'),('purchase_lines'),('purchase_order_lines'),('purchase_orders'),('purchases'),
 ('quality_complaints'),('reconciled_entries'),('reconciliations'),('reminders'),
 ('representative_onboarding_steps'),('representative_profiles'),('rule_runs'),('rule_runs_archive'),
 ('run_draft_stops'),('run_drafts'),('run_facility_stops'),('run_unload_lines'),('sales'),
 ('sales_daily'),('sales_daily_marks'),('sales_daily_products'),('samples'),('saved_locations'),
 ('saved_views'),('staff_absences'),('staff_advance_requests'),('staff_loan_entries'),('stock_movements'),
 ('stock_reservations'),('supplier_prices'),('suppliers'),('targets'),('task_recurrences'),
 ('tasks'),('van_positions'),('visit_plans'),('weather_snapshots'),('workflow_webhook_deliveries'),
 ('year_closes');

DO $$
DECLARE tables text;
BEGIN
  SELECT string_agg(format('%I',name),', ' ORDER BY name) INTO tables FROM reset_tables;
  EXECUTE 'TRUNCATE TABLE ' || tables || ' CONTINUE IDENTITY';
END $$;

-- Keep security/configuration audit rows, remove deleted business-record audit details.
ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_delete;
DELETE FROM audit_log WHERE table_name IN (SELECT name FROM reset_tables);
ALTER TABLE audit_log ENABLE TRIGGER audit_log_no_delete;

-- Keep the shared geographic reference but clear company coverage/assignment and custom areas.
DELETE FROM districts WHERE is_custom=1;
UPDATE districts SET coverage_status='unknown', notes=NULL, assigned_to=NULL, group_id=NULL
  WHERE coverage_status<>'unknown' OR notes IS NOT NULL OR assigned_to IS NOT NULL OR group_id IS NOT NULL;
UPDATE groups SET last_assigned_user_id=NULL;

-- All five stored files on the target are account avatars; preserve these and educational images.
DELETE FROM stored_files WHERE file_kind NOT IN ('avatar','content_image');

-- Stop pending work from the old operational data. Schedules and queue definitions remain.
TRUNCATE TABLE pgboss.job, pgboss.job_dependency CONTINUE IDENTITY;

-- Prepare the agreed 1 Azar 1405 draft; user chooses the correctly re-entered customers/products.
INSERT INTO launch_setups (id,organization_id,cutover_at,created_by)
SELECT gen_random_uuid(),o.id,'2026-11-22 00:00:00+03:30'::timestamptz,
       (SELECT min(u.id) FROM users u WHERE u.organization_id=o.id AND u.active=1 AND u.role='owner')
FROM organizations o;
UPDATE organizations SET historical_entry_policy = jsonb_set(
  COALESCE(historical_entry_policy,'{"enabled":true,"roles":["owner","accountant"],"from":null,"through":null}'::jsonb),
  '{from}','"2026-11-22"'::jsonb);

DO $$
DECLARE item record; n bigint;
BEGIN
  FOR item IN SELECT name FROM reset_tables WHERE name <> 'launch_setups' LOOP
    EXECUTE format('SELECT count(*) FROM %I',item.name) INTO n;
    IF n<>0 THEN RAISE EXCEPTION 'Not empty: % (% rows)',item.name,n; END IF;
  END LOOP;
  FOR item IN SELECT kept.name,kept.n AS expected FROM reset_kept kept LOOP
    EXECUTE format('SELECT count(*) FROM %I',item.name) INTO n;
    IF n<>item.expected THEN RAISE EXCEPTION 'Retained count changed: %',item.name; END IF;
  END LOOP;
END $$;
SELECT * FROM reset_kept ORDER BY name;
SELECT count(*) AS emptied_tables FROM reset_tables WHERE name<>'launch_setups';
SELECT organization_id,cutover_at,activated_at FROM launch_setups;
\if :{?apply}
  \if :apply
    COMMIT;
  \else
    ROLLBACK;
  \endif
\else
  ROLLBACK;
\endif
