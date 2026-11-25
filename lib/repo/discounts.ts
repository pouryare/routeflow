/** Asking for, approving and reading discounts on an order. The rules are in lib/discounts.ts;
 *  this is the part that touches the database.
 *
 *  An approved discount sets `orders.discount_toman`, which the order's cached total is net of
 *  (lib/repo/orderFigures.ts), and writes one `discount_commission_shares` row per person charged,
 *  with the Toman each share comes to. A pending one changes nothing about the order's money; it
 *  only holds the order at review (advanceOrder refuses `passReview` while one waits). */

import type { Db } from "@/lib/database/client";
import { getDb } from "@/lib/db";
import {
  canDecideDiscount,
  DISCOUNT_REASONS,
  commissionBase,
  discountAmount,
  discountCostReview,
  discountEconomics,
  normalizeDiscountEntry,
  type DiscountEntryKind,
  discountApprovalTier,
  validDiscountPolicy,
  type DiscountPolicy,
  discountPercentOf,
  isDiscountReason,
  routeDiscount,
  splitDeduction,
  validateDiscount,
  validateShares,
  type Asker,
  type Decider,
  type DiscountKind,
  type DiscountStatus,
  type ShareInput,
} from "@/lib/discounts";
import { effectivePacks, lineTotalToman, type LineSnapshot } from "@/lib/orderMath";
import { discountReport, type DiscountReport } from "@/lib/discountReport";
import { refreshOrderFigures } from "./orderFigures";
import { linesByOrder, orderPricingSnapshot } from "./orderLines";
import { advanceOrder, OrderError } from "./orders";

export class DiscountError extends OrderError {}

export interface DiscountRequest {
  kind: DiscountEntryKind;
  value: number;
  reason: string;
  note?: string | null;
  /** Whose commission pays for it. Empty: the company absorbs it. */
  shares: ShareInput[];
}

export interface DiscountRow {
  pricing_snapshot?: string | null;
  id: number;
  organization_id: number;
  order_id: number;
  kind: DiscountKind;
  value: number;
  amount_toman: number;
  reason: string;
  note: string | null;
  status: DiscountStatus;
  requested_by: number;
  requested_at: string;
  decided_by: number | null;
  decided_at: string | null;
  decision_note: string | null;
  commission_base_toman: number;
}

export interface DiscountSettings {
  policy?: DiscountPolicy | null;
  /** A discount below this percent passes without approval; 0 means every discount waits. */
  auto_pass_pct: number;
  /** How much of an approved discount comes out of commission (100 = all of it). */
  commission_pct: number;
}

export async function discountSettings(organizationId: number, db: Db = getDb()): Promise<DiscountSettings> {
  const row = await db
    .prepare("SELECT discount_auto_pass_pct, discount_commission_pct, discount_policy FROM organizations WHERE id = ?")
    .get(organizationId) as { discount_auto_pass_pct: number; discount_commission_pct: number; discount_policy: unknown } | undefined;
  return {
    auto_pass_pct: Number(row?.discount_auto_pass_pct ?? 0),
    commission_pct: Number(row?.discount_commission_pct ?? 100),
    ...(validDiscountPolicy(row?.discount_policy) ? { policy: row.discount_policy } : {}),
  };
}

export async function saveDiscountSettings(organizationId: number, s: DiscountSettings, db: Db = getDb()): Promise<void> {
  if (!(s.auto_pass_pct >= 0 && s.auto_pass_pct <= 100)) throw new DiscountError("حد تخفیف بدون تأیید باید بین ۰ و ۱۰۰ باشد");
  if (!(s.commission_pct >= 0 && s.commission_pct <= 100)) throw new DiscountError("سهم کسر از پورسانت باید بین ۰ و ۱۰۰ باشد");
  await db
    .prepare("UPDATE organizations SET discount_auto_pass_pct = ?, discount_commission_pct = ?, discount_policy = CASE WHEN ? THEN ?::jsonb ELSE discount_policy END WHERE id = ?")
    .run(s.auto_pass_pct, s.commission_pct, s.policy !== undefined, s.policy ? JSON.stringify(s.policy) : null, organizationId);
}

function eligible(asker: Asker, decider: Decider, group: number | null, lines: LineSnapshot[], gross: number, amount: number, policy?: DiscountPolicy | null) {
  if (asker.id === decider.id) return false;
  if (decider.role === "owner" || decider.role === "platform_owner") return true;
  if (!policy) return discountCostReview(lines, gross, amount) === "covered" && canDecideDiscount(asker, decider, group);
  const tier = discountApprovalTier(lines, gross, amount, asker.role, policy);
  if (decider.role === "rep_manager") return tier === "deputy";
  return tier === "manager" && canDecideDiscount(asker, decider, group);
}

function requiresExceptionReason(lines: LineSnapshot[], gross: number, amount: number, policy?: DiscountPolicy | null) {
  return discountCostReview(lines, gross, amount) !== "covered" ||
    (!!policy && discountEconomics(lines, gross - amount, policy).contribution < 0);
}

/** What the order's lines come to before any discount, delivered quantities where there are some. */
async function grossTotal(db: Db, orderId: number): Promise<number> {
  return (await grossTotals(db, [orderId])).get(orderId) ?? 0;
}

/** The same for many orders in one query, by order id (the approval deck was one query per card). */
async function grossTotals(db: Db, orderIds: number[]): Promise<Map<number, number>> {
  const lines = await linesByOrder(db, orderIds);
  return new Map([...lines].map(([id, ls]) => [id, ls.reduce((t, l) => t + lineTotalToman(l), 0)]));
}

interface OrderBrief {
  id: number;
  status: string;
  group_id: number | null;
  customer_id: number;
  order_type: string;
  created_by: number;
}

async function orderBrief(db: Db, organizationId: number, orderId: number, lock = false): Promise<OrderBrief> {
  const order = await db
    .prepare(`SELECT id, status, group_id, customer_id, order_type, created_by FROM orders
      WHERE id = ? AND organization_id = ? ${lock ? "FOR UPDATE" : ""}`)
    .get(orderId, organizationId) as OrderBrief | undefined;
  if (!order) throw new DiscountError("سفارش پیدا نشد");
  return order;
}

/** Every person named as paying must belong to this company; a share on a stranger would move
 *  money out of someone else's statement. */
async function assertSharesInOrg(db: Db, organizationId: number, shares: readonly ShareInput[]): Promise<void> {
  for (const s of shares) {
    const u = await db
      .prepare("SELECT 1 FROM users WHERE id = ? AND organization_id = ? AND active = 1")
      .get(s.user_id, organizationId);
    if (!u) throw new DiscountError("فردِ انتخاب‌شده برای کسر از پورسانت معتبر نیست");
  }
}

/** Asks for a discount on an order that has not been confirmed yet. One open request per order:
 *  asking again replaces a pending one and is refused once one has been approved. Returns the row,
 *  which is already approved when the owner asked or the amount is under the company's limit. */
export async function requestDiscount(
  organizationId: number,
  orderId: number,
  asker: Asker,
  input: DiscountRequest,
  db: Db = getDb()
): Promise<DiscountRow> {
  if (!isDiscountReason(input.reason)) throw new DiscountError("دلیل تخفیف را انتخاب کنید");
  const shareProblem = validateShares(input.shares);
  if (shareProblem) throw new DiscountError(shareProblem);

  return await db.tx(async () => {
    const order = await orderBrief(db, organizationId, orderId, true);
    if (order.status !== "DRAFT" && order.status !== "PENDING_REVIEW") {
      throw new DiscountError("برای سفارش تأییدشده تخفیف ثبت نمی‌شود");
    }
    const lines = (await linesByOrder(db, [orderId])).get(orderId) ?? [];
    const total = lines.reduce((sum, line) => sum + lineTotalToman(line), 0);
    const { kind, value } = normalizeDiscountEntry(input.kind, input.value, total, lines.length === 1 ? effectivePacks(lines[0]) : 0);
    const problem = validateDiscount(kind, value, total);
    if (problem) throw new DiscountError(problem);
    await assertSharesInOrg(db, organizationId, input.shares);

    const approved = await db.prepare("SELECT 1 FROM order_discounts WHERE order_id = ? AND status = 'approved' LIMIT 1").get(orderId);
    if (approved) throw new DiscountError("این سفارش تخفیف تأییدشده دارد");
    await db.prepare("DELETE FROM discount_commission_shares WHERE discount_id IN (SELECT id FROM order_discounts WHERE order_id = ? AND status = 'pending')").run(orderId);
    await db.prepare("DELETE FROM order_discounts WHERE order_id = ? AND status = 'pending'").run(orderId);

    const amount = discountAmount(kind, value, total);
    const settings = await discountSettings(organizationId, db);
    const costReview = discountCostReview(lines, total, amount);
    const isOwner = asker.role === "owner" || asker.role === "platform_owner";
    const routing = costReview === "covered" || isOwner
      ? routeDiscount(asker, discountPercentOf(amount, total), settings.auto_pass_pct)
      : "needs_approval";
    const id = Number(
      (await db
        .prepare(
          `INSERT INTO order_discounts (organization_id, order_id, kind, value, amount_toman, reason, note,
                                         status, requested_by, requested_at, pricing_snapshot)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
        )
        .run(organizationId, orderId, kind, value, amount, input.reason, input.note ?? null, asker.id, new Date().toISOString(), orderPricingSnapshot(lines))).lastInsertRowid
    );
    for (const s of input.shares) {
      await db
        .prepare(
          `INSERT INTO discount_commission_shares (organization_id, discount_id, order_id, user_id, ledger, share_pct)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(organizationId, id, orderId, s.user_id, s.ledger, s.share_pct);
    }
    const autoApprove = settings.policy
      ? isOwner || discountApprovalTier(lines, total, amount, asker.role, settings.policy) === "rep"
      : routing !== "needs_approval";
    if (autoApprove) {
      const reason = isOwner && requiresExceptionReason(lines, total, amount, settings.policy)
        ? input.note?.trim() || DISCOUNT_REASONS.find(({ id }) => id === input.reason)?.label || input.reason
        : null;
      await settle(db, organizationId, id, "approved", asker.id, reason);
    }
    return await readDiscount(db, organizationId, id);
  });
}

/** Writes the verdict, and for an approval fixes the amount against the order as it is now, applies
 *  it to the order and works out each person's Toman. */
async function settle(db: Db, organizationId: number, id: number, verdict: "approved" | "rejected", by: number, note: string | null) {
  const d = await readDiscount(db, organizationId, id);
  const now = new Date().toISOString();
  if (verdict === "rejected") {
    await db
      .prepare("UPDATE order_discounts SET status = 'rejected', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?")
      .run(by, now, note, id);
    return;
  }
  const total = await grossTotal(db, d.order_id);
  const amount = discountAmount(d.kind, d.value, total);
  const settings = await discountSettings(organizationId, db);
  const base = commissionBase(amount, settings.commission_pct);
  const shares = await db
    .prepare("SELECT id, share_pct FROM discount_commission_shares WHERE discount_id = ? ORDER BY id")
    .all(id) as unknown as { id: number; share_pct: number }[];
  const parts = splitDeduction(base, shares);
  for (let i = 0; i < shares.length; i++) {
    await db.prepare("UPDATE discount_commission_shares SET amount_toman = ? WHERE id = ?").run(parts[i], shares[i].id);
  }
  await db
    .prepare(
      `UPDATE order_discounts SET status = 'approved', amount_toman = ?, commission_base_toman = ?,
                                  decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?`
    )
    .run(amount, base, by, now, note, id);
  await db.prepare("UPDATE orders SET discount_toman = ? WHERE id = ?").run(amount, d.order_id);
  await refreshOrderFigures(db, d.order_id);
}

async function readDiscount(db: Db, organizationId: number, id: number): Promise<DiscountRow> {
  const row = await db
    .prepare("SELECT * FROM order_discounts WHERE id = ? AND organization_id = ?")
    .get(id, organizationId) as DiscountRow | undefined;
  if (!row) throw new DiscountError("درخواست تخفیف پیدا نشد");
  return row;
}

/** The decider's answer. Refused for the person who asked, for a group manager outside their own
 *  group, and for anyone who is neither. An approval of a representative's or sample order lets it
 *  on to confirmed, as it would have gone at submit had there been no discount. */
export async function decideDiscount(
  organizationId: number,
  id: number,
  verdict: "approved" | "rejected",
  decider: Decider,
  note?: string | null,
  db: Db = getDb()
): Promise<DiscountRow> {
  const d = await db.tx(async () => {
    const candidate = await readDiscount(db, organizationId, id);
    const order = await orderBrief(db, organizationId, candidate.order_id, true);
    const row = await readDiscount(db, organizationId, id);
    if (row.status !== "pending") throw new DiscountError("این درخواست قبلاً تعیین‌تکلیف شده است");
    const asker = await db.prepare("SELECT id, role FROM users WHERE id = ?").get(row.requested_by) as Asker | undefined;
    const settings = await discountSettings(organizationId, db);
    const lines = (await linesByOrder(db, [row.order_id])).get(row.order_id) ?? [];
    const gross = lines.reduce((sum, line) => sum + lineTotalToman(line), 0);
    const amount = discountAmount(row.kind, row.value, gross);
    if (!asker || !eligible(asker, decider, order.group_id, lines, gross, amount, settings.policy)) {
      throw new DiscountError("شما اجازهٔ تعیین‌تکلیف این تخفیف را ندارید");
    }
    if (verdict === "approved") {
      if (order.status !== "DRAFT" && order.status !== "PENDING_REVIEW") {
        throw new DiscountError("وضعیت سفارش تغییر کرده است؛ تخفیف قابل تأیید نیست");
      }
      if ((row.pricing_snapshot && row.pricing_snapshot !== orderPricingSnapshot(lines)) ||
        amount !== Number(row.amount_toman) || validateDiscount(row.kind, row.value, gross)) {
        throw new DiscountError("مبلغ سفارش تغییر کرده است؛ درخواست تخفیف را دوباره ثبت کنید");
      }
      if (requiresExceptionReason(lines, gross, amount, settings.policy) && !note?.trim()) {
        throw new DiscountError("برای تأیید این استثنا، دلیل تصمیم را وارد کنید");
      }
    }
    await settle(db, organizationId, id, verdict, decider.id, note ?? null);
    return row;
  });

  /* After the transaction: the order machine opens its own. Only an order that is waiting at review
     with nobody to review it (a representative's or a sample) moves on by itself. */
  if (verdict === "approved") {
    const order = await orderBrief(db, organizationId, d.order_id);
    if (order.status === "PENDING_REVIEW") {
      const rep = await db
        .prepare("SELECT 1 FROM representative_profiles WHERE customer_id = ? AND organization_id = ?")
        .get(order.customer_id, organizationId);
      if (rep || order.order_type === "SAMPLE") {
        await advanceOrder(organizationId, d.order_id, "passReview", { id: decider.id, role: "system" });
      }
    }
  }
  return await readDiscount(db, organizationId, id);
}

interface DiscountShareView {
  user_id: number;
  ledger: string;
  display_name: string;
  share_pct: number;
  amount_toman: number;
}

export interface OrderDiscountView extends DiscountRow {
  requested_by_name: string | null;
  decided_by_name: string | null;
  shares: DiscountShareView[];
}

/** The latest discount of an order with the people it is charged to, for the order page. */
export async function discountOfOrder(organizationId: number, orderId: number, db: Db = getDb()): Promise<OrderDiscountView | null> {
  const row = await db
    .prepare(
      `SELECT d.*, ru.display_name AS requested_by_name, du.display_name AS decided_by_name
         FROM order_discounts d
         LEFT JOIN users ru ON ru.id = d.requested_by
         LEFT JOIN users du ON du.id = d.decided_by
        WHERE d.order_id = ? AND d.organization_id = ?
        ORDER BY d.id DESC LIMIT 1`
    )
    .get(orderId, organizationId) as (DiscountRow & { requested_by_name: string | null; decided_by_name: string | null }) | undefined;
  if (!row) return null;
  const shares = await db
    .prepare(
      `SELECT s.user_id, s.ledger, u.display_name, s.share_pct, s.amount_toman
         FROM discount_commission_shares s JOIN users u ON u.id = s.user_id
        WHERE s.discount_id = ? ORDER BY s.id`
    )
    .all(row.id) as unknown as DiscountShareView[];
  return { ...row, shares };
}

export interface PendingDiscountCard {
  cost_review?: ReturnType<typeof discountCostReview>;
  break_even_toman?: number;
  contribution_toman?: number;
  exception_reason_required?: boolean;
  id: number;
  order_id: number;
  order_no: string;
  customer_name: string;
  gross_toman: number;
  amount_toman: number;
  percent: number;
  reason: string;
  note: string | null;
  requested_by_name: string;
  requested_at: string;
  shares: { display_name: string; share_pct: number }[];
}

/** The requests this person may answer, oldest first. The decider's rules are applied here so the
 *  deck never shows a card whose buttons would be refused. */
export async function pendingForDecider(organizationId: number, decider: Decider, db: Db = getDb()): Promise<PendingDiscountCard[]> {
  const rows = await db
    .prepare(
      `SELECT d.id, d.order_id, o.order_no, o.group_id, c.business_name AS customer_name, d.kind, d.value,
              d.amount_toman, d.reason, d.note, d.requested_at, d.requested_by,
              ru.display_name AS requested_by_name, ru.role AS requested_by_role
         FROM order_discounts d
         JOIN orders o ON o.id = d.order_id
         JOIN customers c ON c.id = o.customer_id
         JOIN users ru ON ru.id = d.requested_by
        WHERE d.organization_id = ? AND d.status = 'pending'
        ORDER BY d.requested_at, d.id`
    )
    .all(organizationId) as unknown as {
    id: number; order_id: number; order_no: string; group_id: number | null; customer_name: string;
    kind: DiscountKind; value: number; amount_toman: number; reason: string; note: string | null;
    requested_at: string; requested_by: number; requested_by_name: string; requested_by_role: string;
  }[];
  const settings = await discountSettings(organizationId, db);
  const mine = rows.filter((r) => decider.role === "rep_manager"
    ? !!settings.policy && r.requested_by !== decider.id
    : canDecideDiscount({ id: r.requested_by, role: r.requested_by_role }, decider, r.group_id));
  if (mine.length === 0) return [];
  const linesBy = await linesByOrder(db, mine.map((r) => r.order_id));
  const shareRows = await db
    .prepare(
      `SELECT s.discount_id, u.display_name, s.share_pct FROM discount_commission_shares s JOIN users u ON u.id = s.user_id
        WHERE s.discount_id IN (${mine.map(() => "?").join(",")}) ORDER BY s.id`
    )
    .all(...mine.map((r) => r.id)) as unknown as { discount_id: number; display_name: string; share_pct: number }[];
  const out: PendingDiscountCard[] = [];
  for (const r of mine) {
    const lines = linesBy.get(r.order_id) ?? [];
    const gross = lines.reduce((sum, line) => sum + lineTotalToman(line), 0);
    const amount = discountAmount(r.kind, r.value, gross);
    const review = discountCostReview(lines, gross, amount);
    if (!eligible({ id: r.requested_by, role: r.requested_by_role }, decider, r.group_id, lines, gross, amount, settings.policy)) continue;
    const shares = shareRows
      .filter((s) => s.discount_id === r.id)
      .map(({ display_name, share_pct }) => ({ display_name, share_pct }));
    const economics = settings.policy && review !== "unknown" ? discountEconomics(lines, gross - amount, settings.policy) : null;
    out.push({
      id: r.id, order_id: r.order_id, order_no: r.order_no, customer_name: r.customer_name,
      gross_toman: gross, amount_toman: amount, percent: discountPercentOf(amount, gross), reason: r.reason, note: r.note,
      requested_by_name: r.requested_by_name, requested_at: r.requested_at, shares, cost_review: review,
      break_even_toman: economics?.breakEven,
      contribution_toman: economics ? Math.round(economics.contribution) : undefined,
      exception_reason_required: requiresExceptionReason(lines, gross, amount, settings.policy),
    });
  }
  return out;
}

export interface RecentDiscount {
  id: number;
  order_id: number;
  order_no: string;
  customer_name: string;
  amount_toman: number;
  reason: string;
  status: DiscountStatus;
  requested_by_name: string;
  requested_at: string;
}

/** The latest discounts of the company with their status, for the owner's settings page. */
export async function recentDiscounts(organizationId: number, limit = 20, db: Db = getDb()): Promise<RecentDiscount[]> {
  return await db
    .prepare(
      `SELECT d.id, d.order_id, o.order_no, c.business_name AS customer_name, d.amount_toman, d.reason, d.status,
              ru.display_name AS requested_by_name, d.requested_at
         FROM order_discounts d
         JOIN orders o ON o.id = d.order_id
         JOIN customers c ON c.id = o.customer_id
         JOIN users ru ON ru.id = d.requested_by
        WHERE d.organization_id = ?
        ORDER BY d.id DESC LIMIT ?`
    )
    .all(organizationId, limit) as unknown as RecentDiscount[];
}

/** A11: approved discounts of the last `days` days, grouped by rep, customer and product (lib/discountReport.ts). */
export async function discountsGiven(organizationId: number, days = 30, db: Db = getDb()): Promise<DiscountReport> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = (await db
    .prepare(
      `SELECT d.order_id, d.amount_toman, d.requested_by, d.decided_by, ru.display_name AS rep, c.business_name AS customer
         FROM order_discounts d
         JOIN orders o ON o.id = d.order_id
         JOIN customers c ON c.id = o.customer_id
         JOIN users ru ON ru.id = d.requested_by
        WHERE d.organization_id = ? AND d.status = 'approved' AND d.requested_at >= ?`
    )
    .all(organizationId, since)) as unknown as { order_id: number; amount_toman: number; requested_by: number; decided_by: number | null; rep: string; customer: string }[];
  if (rows.length === 0) return discountReport([]);
  const ids = [...new Set(rows.map((r) => Number(r.order_id)))];
  const lines = (await db
    .prepare(
      `SELECT l.order_id, p.name AS product, l.packs_ordered, l.packs_delivered, l.unit_price_toman, l.unit_cost_toman, l.qty_per_pack, l.kg_per_base_unit
         FROM order_lines l JOIN products p ON p.id = l.product_id
        WHERE l.order_id IN (${ids.map(() => "?").join(",")})`
    )
    .all(...ids)) as unknown as (LineSnapshot & { order_id: number; product: string })[];
  const byOrder = new Map<number, { product: string; value: number }[]>();
  for (const l of lines) {
    const list = byOrder.get(Number(l.order_id)) ?? [];
    list.push({ product: l.product, value: lineTotalToman(l) });
    byOrder.set(Number(l.order_id), list);
  }
  return discountReport(
    rows.map((r) => ({
      amount: Number(r.amount_toman),
      rep: r.rep,
      customer: r.customer,
      how: r.decided_by === null || Number(r.decided_by) === Number(r.requested_by) ? "auto" : "approved",
      lines: byOrder.get(Number(r.order_id)) ?? [],
    }))
  );
}
