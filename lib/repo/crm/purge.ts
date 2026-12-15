import { createHash } from "node:crypto";
import type { Db } from "@/lib/database/client";
import { getDb } from "@/lib/db";
import { recordPermanentDeletion } from "@/lib/repo/auditLog";
import { acceptsDeletion, deletionConfirmation } from "@/lib/repo/permanentRecordDeletion";

type CrmPurgeTarget = number | "all";
type Row = { id: number | null; version: string; slot: string };
type IdList = number[];
type Group = { table: string; rows: Row[] };

const offlineTables = new Set(["customers", "activities", "delivery_stops", "deliveries", "orders", "order_lines", "payments"]);
const customerTables = [
  "contacts", "customer_tags", "contact_preferences", "custom_field_values", "churn_scores",
  "payment_promises", "customer_holds", "customer_loans", "samples", "representative_profiles", "cash_refunds",
] as const;

/** IDs are reached by relationships with known ownership. Shared rows (e.g. a bank reconciliation
 * or a driver's run) stay in place. Every listed leaf is explicitly removed before its parent. */
async function crmPurgePlan(db: Db, org: number, target: CrmPurgeTarget, lock: boolean) {
  const groups = new Map<string, Group>();
  const blockers: string[] = [];
  async function collect(table: string, where: string, args: (number | IdList)[], id = "id"): Promise<IdList> {
    const ownership = !withoutOrg.has(table) ? "organization_id=? AND " : "";
    const rows = await db.prepare(`SELECT ${id} AS id, xmin::text AS version, ctid::text AS slot
      FROM ${table} WHERE ${ownership}(${where}) ORDER BY id NULLS LAST, ctid${lock ? " FOR UPDATE" : ""}`)
      .all(...(ownership ? [org, ...args] : args).map(bindValue)) as unknown as Row[];
    groups.set(table, { table, rows });
    return rows.flatMap(row => row.id === null ? [] : [Number(row.id)]);
  }
  const customers = await collect("customers", target === "all" ? "TRUE" : `id IN (
    WITH RECURSIVE aliases(id) AS (
      SELECT id FROM customers WHERE organization_id=? AND id=?
      UNION SELECT c.id FROM customers c JOIN aliases a ON c.merged_into_id=a.id WHERE c.organization_id=?
    ) SELECT id FROM aliases)`, target === "all" ? [] : [org, target, org]);
  if (!customers.length) return null;

  const owned = (table: string, column: string, ids: IdList, id?: string) =>
    collect(table, `${column}=ANY(?::bigint[])`, [ids], id);
  const orders = await owned("orders", "customer_id", customers);
  const lines = await owned("order_lines", "order_id", orders);
  const payments = await owned("payments", "customer_id", customers);
  const cheques = await owned("cheques", "customer_id", customers);
  const activities = await owned("activities", "customer_id", customers);
  const deliveries = await owned("deliveries", "order_id", orders);
  const stops = await owned("delivery_stops", "order_id", orders);
  const returns = await owned("historical_returns", "order_id", orders);
  // Import and MCP review rows carry these references in typed JSON payloads.
  await collect("historical_sale_batch_approvals", `EXISTS (SELECT 1 FROM jsonb_array_elements(sales) s
      WHERE (s->>'customerId')=ANY(?::text[]))
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(sales) s
      WHERE NOT (s->>'customerId')=ANY(?::text[]))`, [customers, customers], "NULL::bigint");
  await collect("integration_corrections", `(payload->>'kind'='receipt' AND (payload->>'customerId')=ANY(?::text[]))
    OR (payload->>'subject'='order_draft' AND (payload#>>'{draft,customerId}')=ANY(?::text[]))
    OR (result->>'recordType'='lead' AND (result#>>'{ids,0}')=ANY(?::text[]))
    OR (payload->>'kind' IN ('allocation','refund') AND (payload->>'paymentId')=ANY(?::text[]))
    OR (payload->>'kind' IN ('return','refund') AND (payload->>'orderId')=ANY(?::text[]))`,
    [customers, customers, customers, payments, orders], "NULL::bigint");

  for (const table of customerTables) {
    await owned(table, "customer_id", customers, table === "contact_preferences" || table === "custom_field_values" ? "NULL::bigint" : undefined);
  }
  await owned("representative_onboarding_steps", "representative_id", idsOf(groups, "representative_profiles"));
  const selectedName = `customer_name IN (SELECT business_name FROM customers WHERE organization_id=? AND id=ANY(?::bigint[]))`;
  const legacySales = await collect("sales", target === "all" ? "TRUE" : selectedName, target === "all" ? [] : [org, customers]);
  if (target !== "all" && legacySales.length && await db.prepare(`SELECT 1 FROM sales WHERE organization_id=? AND id=ANY(?::bigint[])
    AND customer_name IN (SELECT business_name FROM customers WHERE organization_id=? AND NOT id=ANY(?::bigint[])) LIMIT 1`)
    .get(org, bindValue(legacySales), org, bindValue(customers))) {
    blockers.push("فروش قدیمی با نام مشترک چند مشتری");
  }
  await owned("sales_daily", "customer_id", customers, "NULL::bigint");
  await collect("crm_not_duplicates", "low_id=ANY(?::bigint[]) OR high_id=ANY(?::bigint[])", [customers, customers], "NULL::bigint");
  await collect("crm_history_review", "customer_id=ANY(?::bigint[]) OR activity_id=ANY(?::bigint[]) OR order_id=ANY(?::bigint[])",
    [customers, activities, orders]);
  // A sale can be posted against a live stop or, for a historical sale, a negative delivery ID.
  const journals = await collect("journals", `id IN (
    WITH RECURSIVE customer_journals(id) AS (
      SELECT j.id FROM journals j WHERE j.organization_id=? AND (
        (j.source_type='SALE' AND j.source_id=ANY(?::bigint[]))
        OR (j.source_type='PAYMENT' AND j.source_id=ANY(?::bigint[]))
        OR (j.source_type='CHEQUE' AND j.source_id=ANY(?::bigint[]))
        OR j.id IN (SELECT d.historical_journal_id FROM deliveries d WHERE d.organization_id=? AND d.id=ANY(?::bigint[]))
        OR j.id IN (SELECT r.journal_id FROM cash_refunds r WHERE r.organization_id=? AND r.customer_id=ANY(?::bigint[]))
        OR j.id IN (SELECT l.journal_id FROM ledger_entries l WHERE l.organization_id=? AND l.customer_id=ANY(?::bigint[]))
      )
      UNION SELECT j.id FROM journals j JOIN customer_journals c ON j.reverses_journal_id=c.id WHERE j.organization_id=?
    ) SELECT id FROM customer_journals)`, [org, [...stops, ...deliveries.map(id => -id)], payments, cheques, org, deliveries, org, customers, org, customers, org]);
  const entries = await owned("ledger_entries", "journal_id", journals);
  if (journals.length && await db.prepare(`SELECT 1 FROM ledger_entries WHERE organization_id=? AND journal_id=ANY(?::bigint[])
    AND (supplier_id IS NOT NULL OR (customer_id IS NOT NULL AND NOT customer_id=ANY(?::bigint[]))) LIMIT 1`).get(org, bindValue(journals), bindValue(customers))) {
    blockers.push("سند حسابداری مشترک با مشتری دیگر یا تأمین‌کننده");
  }
  await owned("reconciled_entries", "ledger_entry_id", entries, "NULL::bigint");
  const expenses = await owned("expense_receipts", "journal_id", journals);

  await collect("payment_allocations", "payment_id=ANY(?::bigint[]) OR order_id=ANY(?::bigint[])", [payments, orders]);
  if (await db.prepare(`SELECT 1 FROM payment_allocations a JOIN payments p ON p.id=a.payment_id
    LEFT JOIN orders o ON o.id=a.order_id WHERE p.organization_id=?
    AND ((p.id=ANY(?::bigint[]) AND o.id IS NOT NULL AND NOT o.id=ANY(?::bigint[]))
      OR (o.id=ANY(?::bigint[]) AND NOT p.id=ANY(?::bigint[]))) LIMIT 1`).get(org, ...[payments, orders, orders, payments].map(bindValue))) {
    blockers.push("تخصیص پرداخت مشترک با مشتری دیگر");
  }
  for (const table of ["order_events", "order_events_archive", "order_discounts", "discount_commission_shares", "order_transfers",
    "credit_approvals", "run_draft_stops", "stock_reservations"] as const) {
    await owned(table, "order_id", orders);
  }
  for (const table of ["quality_complaints", "change_requests", "delivery_ratings"] as const) {
    await collect(table, "customer_id=ANY(?::bigint[]) OR order_id=ANY(?::bigint[])", [customers, orders]);
  }
  await owned("delivery_lines", "delivery_id", deliveries);
  await collect("delivery_line_batches", "delivery_stop_id=ANY(?::bigint[]) OR order_line_id=ANY(?::bigint[]) OR delivery_id=ANY(?::bigint[])",
    [stops, lines, deliveries]);
  await collect("stock_movements", `(ref_type='historical_delivery' AND ref_id=ANY(?::bigint[]))
    OR (ref_type='historical_return' AND ref_id=ANY(?::bigint[]))
    OR (ref_type IN ('delivery_stop','van_delivery') AND ref_id=ANY(?::bigint[]))
    OR (ref_type='sample' AND ref_id=ANY(?::bigint[]))
    ${target === "all" ? "OR (ref_type='van_delivery' AND ref_id IS NULL)" : ""}`,
    [deliveries, returns, stops, idsOf(groups, "samples")]);

  // The legacy entity type lead points at saved map locations, with a separate ID sequence.
  const entity = `((entity_type='customer' AND entity_id=ANY(?::bigint[]))
    OR (entity_type='order' AND entity_id=ANY(?::bigint[]))
    OR (entity_type='payment' AND entity_id=ANY(?::bigint[])))`;
  const entityIds = [customers, orders, payments];
  for (const table of ["activity_log", "reminders", "visit_plans", "tasks", "task_recurrences", "alerts",
    "notifications", "notifications_archive", "events", "events_archive", "live_events", "live_events_archive"] as const) {
    await collect(table, entity, entityIds);
  }
  await owned("workflow_webhook_deliveries", "event_id", idsOf(groups, "events"));
  const photos = await collect("photos", `${entity} OR activity_id=ANY(?::bigint[])`, [...entityIds, activities]);
  const mediaRefs = `SELECT file_stem FROM photos WHERE id=ANY(?::bigint[])
    UNION SELECT receipt_photo_stem FROM payments WHERE organization_id=? AND id=ANY(?::bigint[])
    UNION SELECT file_stem FROM expense_receipts WHERE organization_id=? AND id=ANY(?::bigint[])`;
  const mediaArgs = [photos, org, payments, org, expenses];
  await collect("photo_comments", `photo_stem IN (${mediaRefs})`, mediaArgs);
  const files = await collect("stored_files", `stem IN (${mediaRefs})
    AND NOT EXISTS (SELECT 1 FROM photos p WHERE p.file_stem=stored_files.stem AND NOT p.id=ANY(?::bigint[]))
    AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.organization_id=? AND p.receipt_photo_stem=stored_files.stem AND NOT p.id=ANY(?::bigint[]))
    AND NOT EXISTS (SELECT 1 FROM expense_receipts r WHERE r.organization_id=? AND r.file_stem=stored_files.stem AND NOT r.id=ANY(?::bigint[]))`,
    [...mediaArgs, photos, org, payments, org, expenses]);
  for (const table of ["rule_runs", "rule_runs_archive"] as const) {
    await collect(table, `${entity} OR task_id=ANY(?::bigint[]) OR alert_id=ANY(?::bigint[])`,
      [...entityIds, idsOf(groups, "tasks"), idsOf(groups, "alerts")]);
  }

  // Surviving branches and referrals lose the relationship only. Their histories remain theirs.
  const links = await db.prepare(`SELECT id, xmin::text FROM customers WHERE organization_id=?
    AND NOT id=ANY(?::bigint[])
    AND (parent_customer_id=ANY(?::bigint[]) OR referred_by_customer_id=ANY(?::bigint[]))
    ORDER BY id${lock ? " FOR UPDATE" : ""}`).all(org, ...[customers, customers, customers].map(bindValue));
  const totals = Object.fromEntries([...groups].filter(([, group]) => group.rows.length).map(([table, group]) => [table, group.rows.length]));
  const state = createHash("sha256").update(JSON.stringify([[...groups], links])).digest("hex");
  return { groups, customers, blockers, state, totals, files };
}

function idsOf(groups: Map<string, Group>, table: string): IdList {
  return groups.get(table)?.rows.flatMap(row => row.id === null ? [] : [Number(row.id)]) ?? [];
}

// These legacy tables have no organization_id. Each is reached solely through globally unique IDs
// obtained under tenant scope, including the typed entity IDs for the legacy polymorphic tables.
const withoutOrg = new Set([
  "order_lines", "payment_allocations", "delivery_lines", "delivery_stops", "photos", "reminders",
  "activity_log", "visit_plans", "run_draft_stops", "representative_onboarding_steps",
]);
const bindValue = (arg: number | IdList) => Array.isArray(arg) ? `{${arg.join(",")}}` : arg;
type Plan = NonNullable<Awaited<ReturnType<typeof crmPurgePlan>>>;

async function commitCrmPurge(org: number, user: number, reason: string, plan: Plan) {
  const db = getDb();
  const targets = bindValue(plan.customers);
  await db.prepare(`UPDATE customers SET
    parent_customer_id=CASE WHEN parent_customer_id=ANY(?::bigint[]) THEN NULL ELSE parent_customer_id END,
    referred_by_customer_id=CASE WHEN referred_by_customer_id=ANY(?::bigint[]) THEN NULL ELSE referred_by_customer_id END
    WHERE organization_id=? AND NOT id=ANY(?::bigint[])
    AND (parent_customer_id=ANY(?::bigint[]) OR referred_by_customer_id=ANY(?::bigint[]))`)
    .run(targets, targets, org, targets, targets, targets);
  await db.prepare("SELECT set_config('rf.crm_purge_org',?,true)").get(String(org));

  for (const table of deleteOrder) {
    const rows = plan.groups.get(table)?.rows ?? [];
    if (!rows.length) continue;
    const slots = `{${rows.map(row => `"${row.slot}"`).join(",")}}`;
    const own = withoutOrg.has(table) ? "" : " AND organization_id=?";
    const result = await db.prepare(`DELETE FROM ${table} WHERE ctid=ANY(?::tid[])${own}`)
      .run(...(own ? [slots, org] : [slots]));
    if (Number(result.changes) !== rows.length) throw new Error(`CRM purge changed while deleting ${table}`);
    if (offlineTables.has(table)) {
      await db.prepare(`INSERT INTO deleted_rows (organization_id, entity_type, entity_id, deleted_at)
        SELECT ?, ?, unnest(?::bigint[]), ?`).run(org, table, bindValue(idsOf(plan.groups, table)), new Date().toISOString());
    }
  }
  await db.prepare("SELECT set_config('rf.crm_purge_org','',true)").get();
  if (plan.files.length) {
    // The storage sweeper removes the physical copies. A deleted CRM profile cannot be restored from the trash.
    await db.prepare(`UPDATE stored_files SET deleted_at=COALESCE(deleted_at,?), deleted_by=?, trash_ref=NULL
      WHERE organization_id=? AND id=ANY(?::bigint[])`).run(new Date().toISOString(), user, org, bindValue(plan.files));
  }
  await recordPermanentDeletion(org, user, "customers", plan.customers[0], reason);
}

// Delete in dependency order with the customer rows last.
const deleteOrder = [
  "historical_sale_batch_approvals", "integration_corrections", "workflow_webhook_deliveries", "rule_runs", "rule_runs_archive", "notifications", "notifications_archive", "alerts", "tasks", "task_recurrences",
  "photo_comments", "photos", "reminders", "visit_plans", "activity_log", "live_events", "live_events_archive", "events", "events_archive",
  "crm_history_review", "activities", "order_events", "order_events_archive", "order_discounts", "discount_commission_shares",
  "order_transfers", "change_requests", "delivery_ratings", "quality_complaints", "credit_approvals", "run_draft_stops",
  "historical_returns", "delivery_line_batches", "delivery_lines", "stock_reservations", "stock_movements",
  "deliveries", "payment_allocations", "payments", "delivery_stops", "cheques", "order_lines", "orders",
  "representative_onboarding_steps", ...customerTables, "reconciled_entries", "expense_receipts", "ledger_entries", "journals", "crm_not_duplicates",
  "sales_daily", "sales", "customers",
] as const;

const confirmationContext = "crm-customer-purge";

export async function previewCrmPurge(org: number, user: number, target: CrmPurgeTarget) {
  const db = getDb();
  return db.tx(async () => {
    const plan = await crmPurgePlan(db, org, target, false);
    if (!plan) return null;
    const id = target === "all" ? 0 : target;
    return {
      totals: plan.totals, blockers: plan.blockers,
      name: target === "all" ? null : (await db.prepare("SELECT business_name FROM customers WHERE organization_id=? AND id=?")
        .get(org, target))?.business_name ?? null,
      confirmation: plan.blockers.length ? null : deletionConfirmation(org, user, confirmationContext, "customers", id, plan.state),
    };
  });
}

/** Called inside the atomic idempotency transaction. */
export async function executeCrmPurge(org: number, user: number, target: CrmPurgeTarget, confirmation: string, reason: string) {
  const db = getDb();
  await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended('crm-customer-purge:' || ?::text, 0))").get(org);
  const plan = await crmPurgePlan(db, org, target, true);
  const id = target === "all" ? 0 : target;
  if (!plan || plan.blockers.length || !acceptsDeletion(confirmation, org, user, confirmationContext, "customers", id, plan.state)) return null;
  await commitCrmPurge(org, user, reason, plan);
  return plan.customers.length;
}
