import { getDb } from "@/lib/db";
import { tehranTodayIso } from "@/lib/jalali";
import { ARCHIVE_CHILDREN, ARCHIVE_TABLES } from "@/lib/launch/archive";
import { approveLaunchSetup, LaunchError, launchSetup, lockLaunchDraft } from "@/lib/repo/launchSetup";
import { postJournal } from "@/lib/repo/ledgerCore";
import { recordMovementsTxn } from "@/lib/repo/stock";

type Result = { archiveRecords: number; stockRows: number; customerRows: number };

class Rehearsed extends Error {
  constructor(readonly result: Result) { super("launch rehearsal"); }
}

async function capture(org: number, id: string) {
  const queries = ARCHIVE_TABLES.map(table => `SELECT t.org,t.setup,'${table}',r.id::text,to_jsonb(r)
    FROM ${table} r CROSS JOIN target t WHERE r.organization_id = t.org`);
  for (const [table, { parent, foreignKey }] of Object.entries(ARCHIVE_CHILDREN)) {
    queries.push(`SELECT t.org,t.setup,'${table}',r.id::text,to_jsonb(r)
      FROM ${table} r JOIN ${parent} p ON p.id = r.${foreignKey} CROSS JOIN target t WHERE p.organization_id = t.org`);
  }
  return (await getDb().prepare(`
    WITH target AS (SELECT ?::bigint AS org, ?::uuid AS setup)
    INSERT INTO launch_archive_records (organization_id,setup_id,record_kind,record_key,record_data)
    ${queries.join("\nUNION ALL\n")}
  `).run(org, id)).changes;
}

export async function launchActivation(org: number, user: number, id: string, revision: number, rehearse: boolean) {
  const db = getDb();
  try {
    return await db.tx(async () => {
      await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text, 0))").get(`launch:${org}`);
      const previous = await db.prepare(`
        SELECT activation_result AS result FROM launch_setups
        WHERE organization_id = ? AND id = ?::uuid AND revision = ? AND activated_at IS NOT NULL
      `).get(org,id,revision) as { result: Result } | undefined;
      if (!rehearse && previous?.result) return previous.result;
      await lockLaunchDraft(org,id);
      const setup = await launchSetup(org);
      if (!setup?.approvedAt || setup.revision !== revision) throw new LaunchError("ابتدا نسخه فعلی را تأیید کنید");
      const cutover = new Date(setup.cutoverAt);
      if (!rehearse && cutover.getTime() > Date.now()) throw new LaunchError("زمان شروع دوره هنوز نرسیده است");
      const locked = [...new Set([...ARCHIVE_TABLES, ...Object.keys(ARCHIVE_CHILDREN), "sales_daily", "sales_daily_products", "sales_daily_marks"])].sort();
      await db.exec(`LOCK TABLE ${locked.join(", ")} IN SHARE ROW EXCLUSIVE MODE`);
      const open = await db.prepare(`SELECT 1 FROM orders WHERE organization_id = ? AND status IN
        ('DRAFT','PENDING_REVIEW','PENDING_CREDIT','ON_HOLD','CONFIRMED','PLANNED','READY','OUT_FOR_DELIVERY') LIMIT 1`).get(org);
      if (open) throw new LaunchError("ابتدا تکلیف سفارش‌های باز را مشخص کنید");
      await approveLaunchSetup(org,user,id,revision);
      const archiveRecords = Number(await capture(org,id));
      await db.prepare(`
        INSERT INTO launch_opening_entries (id,organization_id,setup_id,customer_id,kind,entered_by)
        SELECT gen_random_uuid(),s.organization_id,s.id,c.id,'unknown',?
        FROM launch_setups s JOIN customers c ON c.organization_id = s.organization_id AND c.id = ANY(s.retained_customers)
        WHERE s.organization_id = ? AND s.id = ?::uuid
        ON CONFLICT (organization_id,setup_id,customer_id,facility_id,product_id) DO NOTHING
      `).run(user,org,id);
      await db.prepare("UPDATE launch_setups SET activated_at = now(), activated_by = ? WHERE organization_id = ? AND id = ?::uuid")
        .run(user,org,id);
      await db.prepare("DELETE FROM sales_daily WHERE organization_id = ?").run(org);
      await db.prepare("DELETE FROM sales_daily_products WHERE organization_id = ?").run(org);
      await db.prepare("DELETE FROM sales_daily_marks WHERE organization_id = ?").run(org);
      await db.prepare(`
        UPDATE products p SET active = 0, updated_at = ?
        WHERE p.organization_id = ? AND p.active = 1 AND NOT EXISTS (
          SELECT 1 FROM launch_setups s WHERE s.id = ?::uuid AND s.organization_id = p.organization_id
            AND p.id = ANY(s.selected_products))
      `).run(cutover.toISOString(),org,id);
      await db.prepare(`
        UPDATE customers c SET opening_balance_toman = COALESCE((
          SELECT CASE kind WHEN 'debt' THEN quantity WHEN 'credit' THEN -quantity ELSE 0 END
          FROM launch_opening_entries e WHERE e.organization_id = c.organization_id
            AND e.setup_id = ?::uuid AND e.customer_id = c.id),0)
        WHERE c.organization_id = ?
      `).run(id,org);
      const customerRows = await db.prepare(`
        SELECT c.id, c.group_id AS "groupId", c.opening_balance_toman AS balance
        FROM customers c WHERE c.organization_id = ? AND c.opening_balance_toman <> 0 ORDER BY c.id
      `).all(org) as { id: number; groupId: number | null; balance: number }[];
      const accounts = await db.prepare("SELECT code,id FROM accounts WHERE code IN ('1201','3101')").all() as { code: string; id: number }[];
      const receivable = accounts.find(row => row.code === "1201");
      const offset = accounts.find(row => row.code === "3101");
      if (!receivable || !offset) throw new LaunchError("حساب‌های مانده آغاز دوره پیدا نشد");
      for (const row of customerRows) {
        const amountToman = Math.abs(row.balance);
        const debt = row.balance > 0;
        await postJournal(db, { organizationId: org, createdBy: user, sourceType: "OPENING",
          postedAt: tehranTodayIso(cutover), memo: "مانده اول دوره مشتری", legs: [
            { accountId: receivable.id, customerId: row.id, groupId: row.groupId, side: debt ? "D" : "C", amountToman },
            { accountId: offset.id, side: debt ? "C" : "D", amountToman },
          ] });
      }
      const stock = await db.prepare(`
        SELECT facility_id,product_id,quantity::float8 AS qty FROM launch_opening_entries
        WHERE organization_id = ? AND setup_id = ?::uuid AND kind = 'stock' AND quantity > 0
        ORDER BY facility_id,product_id
      `).all(org,id) as { facility_id: number; product_id: number; qty: number }[];
      const posted = await recordMovementsTxn(db, org, stock.map(row => ({
        facility_id: row.facility_id, product_id: row.product_id, batch_id: null, base_qty: row.qty,
        kind: "ADJUSTMENT", ref_type: "launch_opening", occurred_at: cutover.toISOString(), created_by: user,
      })));
      const leaked = await db.prepare(`WITH target AS (SELECT ?::bigint AS org)
        SELECT 1 FROM target WHERE EXISTS (SELECT id FROM orders WHERE organization_id = org)
          OR EXISTS (SELECT id FROM payments WHERE organization_id = org)
          OR EXISTS (SELECT id FROM stock_movements WHERE organization_id = org AND ref_type IS DISTINCT FROM 'launch_opening')
      `).get(org);
      if (leaked) throw new LaunchError("سوابق بایگانی هنوز در دوره جاری دیده می‌شوند");
      const result = { archiveRecords, stockRows: posted.length, customerRows: customerRows.length };
      if (rehearse) throw new Rehearsed(result);
      await db.prepare("UPDATE launch_setups SET activation_result = ?::jsonb WHERE organization_id = ? AND id = ?::uuid")
        .run(JSON.stringify(result),org,id);
      return result;
    });
  } catch (error) {
    if (error instanceof Rehearsed) return error.result;
    throw error;
  }
}
