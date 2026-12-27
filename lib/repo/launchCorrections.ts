import { randomUUID } from "node:crypto";
import type { OpeningEntry } from "@/lib/launch/inputs";
import { launchCredit } from "@/lib/repo/launchCredit";
import { getDb } from "@/lib/db";
import { tehranTodayIso } from "@/lib/jalali";
import { postJournal } from "@/lib/repo/ledgerCore";
import { onHand, recordMovementsTxn } from "@/lib/repo/stock";
import { launchSetup, openingQuantity, LaunchError } from "@/lib/repo/launchSetup";

export async function correctLaunchEntry(org: number, setup: string, by: number, input: { id: string; openingId: string; value: number; reason: string }) {
  const db = getDb();
  return await db.tx(async () => {
    await db.prepare("SELECT id FROM organizations WHERE id = ? FOR SHARE").get(org);
    await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text,0))").get(`historical-sales:${org}`);
    await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text,0))").get(`launch-credit:${org}`);
    const entry = await db.prepare(`
      SELECT s.cutover_at AS "cutoverAt", EXISTS (SELECT 1 FROM jsonb_array_elements(s.extension_history) w WHERE NOT jsonb_exists(w,'completedAt')) AS extending,e.kind,e.customer_id AS customer,e.facility_id AS facility,e.product_id AS product,
        CASE WHEN e.kind = 'credit' THEN -e.quantity ELSE COALESCE(e.quantity,0) END::float8 AS base
      FROM launch_opening_entries e JOIN launch_setups s ON s.organization_id = e.organization_id AND s.id = e.setup_id
      WHERE e.organization_id = ? AND e.setup_id = ?::uuid AND e.id = ?::uuid AND s.activated_at IS NOT NULL FOR UPDATE OF e
    `).get(org,setup,input.openingId) as { cutoverAt: Date | string; extending: boolean; kind: string; customer: number | null; facility: number | null; product: number | null; base: number } | undefined;
    if (!entry) throw new LaunchError("ردیف آغاز دوره پیدا نشد");
    const old = await db.prepare(`
      SELECT opening_id AS opening, after_qty::float8 AS qty, reason, recorded_by AS actor
      FROM launch_opening_corrections WHERE organization_id = ? AND id = ?::uuid
    `).get(org,input.id) as { opening: string; qty: number; reason: string; actor: number } | undefined;
    if (old) {
      if (old.opening === input.openingId && old.qty === input.value && old.reason === input.reason && old.actor === by) return input.id;
      throw new LaunchError("این شناسه برای اصلاح دیگری استفاده شده است");
    }
    const recent = await db.prepare(`
      SELECT after_qty::float8 AS qty FROM launch_opening_corrections
      WHERE organization_id = ? AND opening_id = ?::uuid ORDER BY recorded_at DESC,id DESC LIMIT 1
    `).get(org,input.openingId) as { qty: number } | undefined;
    const before = recent?.qty ?? entry.base;
    const delta = Number((input.value - before).toFixed(6));
    if (!delta && (entry.kind !== "unknown" || recent)) throw new LaunchError("مقدار جدید با مقدار ثبت‌شده برابر است");
    if (entry.kind === "stock" && entry.facility !== null && entry.product !== null) {
      if (input.value < 0 || (!entry.extending && await onHand(org,{ facility_id: entry.facility, product_id: entry.product }) + delta < 0)) {
        throw new LaunchError("این اصلاح موجودی را منفی می‌کند");
      }
      await recordMovementsTxn(db,org,[{
        facility_id: entry.facility, product_id: entry.product, batch_id: null, base_qty: delta,
        kind: "ADJUSTMENT", ref_type: "launch_correction", occurred_at: new Date(entry.cutoverAt).toISOString(),
        created_by: by, notes: input.reason,
      }]);
    } else if (delta) {
      if (entry.customer === null || !Number.isSafeInteger(input.value)) throw new LaunchError("مانده به تومان نامعتبر است");
      const credit = await launchCredit(db,org,entry.customer);
      if (!entry.extending && credit && credit.spent > Math.max(0,-input.value)) throw new LaunchError("ابتدا مصرف اعتبار آغاز دوره را بررسی کنید");
      const customer = await db.prepare("UPDATE customers SET opening_balance_toman = ? WHERE organization_id = ? AND id = ? RETURNING group_id")
        .get(input.value,org,entry.customer) as { group_id: number | null } | undefined;
      if (!customer) throw new LaunchError("مشتری در دوره جاری پیدا نشد");
      const accounts = await db.prepare("SELECT id,code FROM accounts WHERE code IN ('1201','3101')").all() as { id: number; code: string }[];
      const receivable = accounts.find(row => row.code === "1201");
      const offset = accounts.find(row => row.code === "3101");
      if (!receivable || !offset) throw new LaunchError("حساب‌های مانده آغاز دوره پیدا نشد");
      const amountToman = Math.abs(delta);
      await postJournal(db,{ organizationId: org, createdBy: by, postedAt: tehranTodayIso(new Date(entry.cutoverAt)), sourceType: "OPENING",
        memo: input.reason, legs: [
          { accountId: receivable.id, customerId: entry.customer, groupId: customer.group_id, side: delta > 0 ? "D" : "C", amountToman },
          { accountId: offset.id, side: delta > 0 ? "C" : "D", amountToman },
        ] });
    }
    await db.prepare(`
      INSERT INTO launch_opening_corrections (id,organization_id,setup_id,opening_id,before_qty,after_qty,reason,recorded_by)
      VALUES (?::uuid,?,?::uuid,?::uuid,?,?,?,?)
    `).run(input.id,org,setup,input.openingId,before,input.value,input.reason,by);
    return input.id;
  });
}

/** New master records discovered while reconstructing a prior month have their own opening. */
export async function addActiveOpening(org:number,setupId:string,by:number,input:OpeningEntry) {
  const db = getDb();
  return db.tx(async () => {
    await db.prepare("SELECT id FROM organizations WHERE id=? FOR SHARE").get(org);
    await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text,0))").get(`historical-sales:${org}`);
    await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text,0))").get(`launch-credit:${org}`);
    const setup = await launchSetup(org);
    if (!setup?.activatedAt || setup.id!==setupId) throw new LaunchError("دوره فعال پیدا نشد");
    const customer = input.kind==="stock" ? null : input.customerId;
    const product = input.kind==="stock" ? input.productId : null;
    const facility = input.kind==="stock" ? input.facilityId : null;
    const quantity = await openingQuantity(org,input);
    const value = input.kind==="credit" ? -Number(quantity) : Number(quantity ?? 0);
    const existing = await db.prepare(`SELECT id FROM launch_opening_entries WHERE organization_id=? AND setup_id=?::uuid
      AND customer_id IS NOT DISTINCT FROM ?::bigint AND facility_id IS NOT DISTINCT FROM ?::bigint
      AND product_id IS NOT DISTINCT FROM ?::bigint`).get(org,setupId,customer,facility,product) as {id:string}|undefined;
    if (existing) {
      if (existing.id===input.id) return;
      throw new LaunchError("مانده آغاز دوره قبلاً ثبت شده است؛ از اصلاح استفاده کنید");
    }
    if (customer!==null && !await db.prepare("SELECT id FROM customers WHERE organization_id=? AND id=? AND opening_balance_toman=0")
      .get(org,customer)) throw new LaunchError("مشتری پیدا نشد یا مانده دارد");
    if (product!==null && (!await db.prepare("SELECT id FROM products WHERE organization_id=? AND id=?").get(org,product)
      || !await db.prepare("SELECT id FROM facilities WHERE organization_id=? AND id=?").get(org,facility))) {
      throw new LaunchError("کالا یا انبار پیدا نشد");
    }
    await db.prepare(`INSERT INTO launch_opening_entries(id,organization_id,setup_id,customer_id,facility_id,product_id,
      kind,quantity,counted_at,note,entered_by) VALUES (?::uuid,?,?::uuid,?,?,?,?,?,?::timestamptz,?,?)`)
      .run(input.id,org,setupId,customer,facility,product,input.kind==="stock"?"stock":"unknown",
        input.kind==="stock"?0:null,input.kind==="stock"?input.countedAt:null,input.note,by);
    if (input.kind!=="unknown" && (value!==0 || input.kind!=="stock")) {
      await correctLaunchEntry(org,setupId,by,{id:randomUUID(),openingId:input.id,value,reason:input.note || "ثبت مانده آغاز دوره"});
    }
  });
}
