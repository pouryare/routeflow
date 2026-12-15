-- Up Migration
-- rf: expand-only
SET lock_timeout = '5s';
SET statement_timeout = '30s';

-- A CRM purge is a separately confirmed, owner-only transaction. Ordinary writes
-- and all updates still use the append-only rules.
CREATE FUNCTION rf_crm_customer_purge(org bigint) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT current_setting('rf.crm_purge_org', true) = org::text
    AND current_setting('rf.scope', true) = ('org:' || org::text)
    AND EXISTS (
      SELECT 1 FROM users u JOIN active_user_roles r ON r.user_id = u.id
      WHERE u.organization_id = org AND u.active = 1 AND r.role = 'owner'
        AND u.id::text = current_setting('rf.actor', true)
    );
$$;

CREATE OR REPLACE FUNCTION activities_no_delete_fn() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF rf_crm_customer_purge(OLD.organization_id) OR (
    OLD.type IN ('lead_created', 'customer_created')
    AND current_setting('rf.purge_customer', true) = OLD.customer_id::text
    AND current_setting('rf.scope', true) = ('org:' || OLD.organization_id::text)
    AND EXISTS (
      SELECT 1 FROM users u JOIN active_user_roles r ON r.user_id = u.id
      WHERE u.organization_id = OLD.organization_id AND u.active = 1 AND r.role = 'owner'
        AND u.id::text = current_setting('rf.actor', true)
    )
  ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'activities is append-only';
END $$;

CREATE OR REPLACE FUNCTION journals_no_delete_fn() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF rf_crm_customer_purge(OLD.organization_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'journals is append-only';
END $$;

CREATE OR REPLACE FUNCTION ledger_entries_no_delete_fn() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF rf_crm_customer_purge(OLD.organization_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'ledger_entries is append-only';
END $$;

-- Down Migration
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
END $$;

CREATE OR REPLACE FUNCTION journals_no_delete_fn() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'journals is append-only';
END $$;

CREATE OR REPLACE FUNCTION ledger_entries_no_delete_fn() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is append-only';
END $$;

-- squawk-ignore ban-drop-function
DROP FUNCTION rf_crm_customer_purge(bigint);
