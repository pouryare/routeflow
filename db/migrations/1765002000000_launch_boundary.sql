-- Up Migration
-- rf: contract
-- squawk-ignore-file ban-drop-function
SET lock_timeout = '5s';
SET statement_timeout = '30s';

CREATE FUNCTION rf_launch_date_boundary() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  cutoff timestamptz;
  entered text;
  instant timestamptz;
BEGIN
  SELECT cutover_at INTO cutoff FROM launch_setups
    WHERE organization_id = NEW.organization_id AND activated_at IS NOT NULL;
  IF cutoff IS NULL THEN RETURN NEW; END IF;
  entered := to_jsonb(NEW)->>TG_ARGV[0];
  IF entered IS NULL THEN RETURN NEW; END IF;
  IF entered ~ '(Z|[+-][0-9]{2}:?[0-9]{2})$'
      AND pg_input_is_valid(entered,'timestamptz') THEN
    instant := entered::timestamptz;
  ELSIF pg_input_is_valid(entered,'timestamp') THEN
    instant := entered::timestamp AT TIME ZONE 'Asia/Tehran';
  ELSE
    RAISE EXCEPTION 'تاریخ ثبت معتبر نیست' USING ERRCODE = '22007';
  END IF;
  IF instant < cutoff THEN
    RAISE EXCEPTION 'تاریخ ثبت پیش از شروع دوره است؛ از فضای بازسازی استفاده کنید' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER rf_launch_date BEFORE INSERT OR UPDATE OF order_date ON orders FOR EACH ROW EXECUTE FUNCTION rf_launch_date_boundary('order_date');
CREATE TRIGGER rf_launch_date BEFORE INSERT OR UPDATE OF received_at ON payments FOR EACH ROW EXECUTE FUNCTION rf_launch_date_boundary('received_at');
CREATE TRIGGER rf_launch_date BEFORE INSERT OR UPDATE OF posted_at ON journals FOR EACH ROW EXECUTE FUNCTION rf_launch_date_boundary('posted_at');
CREATE TRIGGER rf_launch_date BEFORE INSERT OR UPDATE OF occurred_at ON stock_movements FOR EACH ROW EXECUTE FUNCTION rf_launch_date_boundary('occurred_at');

DO $$
DECLARE item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('delivery_stops','delivery_runs','run_id'),
    ('delivery_lines','deliveries','delivery_id'),
    ('purchase_lines','purchases','purchase_id'),
    ('purchase_order_lines','purchase_orders','purchase_order_id'),
    ('lead_run_stops','delivery_runs','run_id')
  ) AS children(child,parent,reference)
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', item.child);
    EXECUTE format('CREATE POLICY rf_launch_parent ON %1$I USING (EXISTS(SELECT 1 FROM %2$I p WHERE p.id = %1$I.%3$I))
      WITH CHECK (EXISTS(SELECT 1 FROM %2$I p WHERE p.id = %1$I.%3$I))', item.child,item.parent,item.reference);
  END LOOP;
END $$;

-- Down Migration
DO $$
DECLARE child text;
BEGIN
  FOREACH child IN ARRAY ARRAY['delivery_stops','delivery_lines','purchase_lines','purchase_order_lines','lead_run_stops'] LOOP
    EXECUTE format('DROP POLICY rf_launch_parent ON %I',child);
    EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY',child);
  END LOOP;
END $$;
DROP TRIGGER rf_launch_date ON stock_movements;
DROP TRIGGER rf_launch_date ON journals;
DROP TRIGGER rf_launch_date ON payments;
DROP TRIGGER rf_launch_date ON orders;
DROP FUNCTION rf_launch_date_boundary();
