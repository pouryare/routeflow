-- Up Migration
-- rf: expand-only
SET lock_timeout = '5s';
SET statement_timeout = '30s';

-- Purging an otherwise unused customer also removes the creation activity for that
-- customer. Every ordinary write and every later activity keeps the append-only rule.
CREATE OR REPLACE FUNCTION activities_no_delete_fn() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.type IN ('lead_created', 'customer_created')
    AND current_setting('rf.purge_customer', true) = OLD.customer_id::text
    AND current_setting('rf.scope', true) = ('org:' || OLD.organization_id::text)
    AND EXISTS (
      SELECT 1 FROM users u JOIN active_user_roles r ON r.user_id = u.id
      WHERE u.organization_id = OLD.organization_id AND u.active = 1 AND r.role = 'owner'
        AND u.id::text = current_setting('rf.actor', true)
    )
  THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'activities is append-only';
  RETURN OLD;
END $$;

-- Down Migration
CREATE OR REPLACE FUNCTION activities_no_delete_fn() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'activities is append-only';
  RETURN OLD;
END $$;
