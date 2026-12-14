import { readCatalogue, resolvePrice } from "@/lib/catalogue";
import { getDb } from "@/lib/db";
import { tehranTodayIso } from "@/lib/jalali";
import { ToolInputError } from "@/lib/mcp/inputs";
import { matchesQuery } from "@/lib/persian";
import { orderFilter, type Session } from "@/lib/session";
import { expiringBatches } from "./batches";
import { listBusinesses, getBusiness } from "./crm/businesses";
import { historicalCommissionReview, historicalDriverCommissionReview } from "./historicalCommission";
import { historicalStaffFor } from "./historicalStaff";
import { allocationsOfPayment, deliveredOrdersForCustomer } from "./payments";
import { listSuppliers } from "./suppliers";
import { historicalSupplierQuotes } from "./supplierPrices";

export async function findMcpCustomers(session: Session, q: string) {
  const { rows, nextOffset } = await listBusinesses(session, { view: "all", q, limit: 20 });
  return { customers: rows.map(c => ({ id: c.id, name: c.business_name, area: c.area_label, address: c.address })), truncated: nextOffset !== null };
}

export async function findMcpProducts(session: Session, query: string, on: string) {
  const catalogue = await readCatalogue(getDb(), session.organizationId, { onDate:on });
  const products = catalogue.filter(p => matchesQuery(`${p.name} ${p.sku ?? ""}`,query)).slice(0,20)
    .map(p => ({ id:p.id, name:p.name, sku:p.sku, baseUnit:p.base_unit,
      packagings:p.packagings.map(pk => ({ id:pk.id, name:pk.name, unitsPerPack:pk.qty_per_pack,
        basePriceToman:pk.price_toman, smallOrderThreshold:pk.small_packs, smallOrderUpliftPercent:pk.small_uplift_percent })) }));
  return { on, products };
}

export async function findMcpSuppliers(session: Session, query: string) {
  const suppliers = await listSuppliers(session.organizationId);
  return { suppliers:suppliers.filter(s => matchesQuery(s.name,query)).slice(0,20).map(s => ({ id:s.id, name:s.name })) };
}

export async function recentMcpOrders(session: Session, customerId?: number) {
  if (customerId !== undefined && !await getBusiness(session,customerId)) throw new ToolInputError("Customer not found.");
  const scope = orderFilter(session,"o");
  const filter = customerId === undefined ? [] : [customerId];
  const orders = await getDb().prepare(`SELECT o.id,o.order_no,o.customer_id,o.status,o.order_date,o.total_toman
    FROM orders o WHERE o.organization_id=?${scope.sql}${filter.length ? " AND o.customer_id=?" : ""}
    ORDER BY o.order_date DESC,o.id DESC LIMIT 20`).all(session.organizationId,...scope.params,...filter);
  return { orders };
}

export async function customerReconciliation(session: Session, customerId: number, asOf: string, comparison?: {
  amount: number; currency: string; toman: number; source: string;
}) {
  const customer = await getBusiness(session, customerId);
  if (!customer) throw new ToolInputError("Customer not found.");
  const db = getDb();
  const args = [session.organizationId, customerId, asOf];
  const ledger = `FROM ledger_entries e JOIN journals j ON e.journal_id=j.id AND j.organization_id=e.organization_id
    JOIN accounts a ON a.id=e.account_id WHERE e.organization_id=? AND e.customer_id=? AND a.code='1201'
      AND j.posted_at::timestamptz < ((?::date + 1)::timestamp AT TIME ZONE 'Asia/Tehran')`;
  const result = await db.prepare(`WITH movements AS MATERIALIZED (
    SELECT j.id AS journal_id,j.posted_at,j.source_type,j.source_id,j.reverses_journal_id,
      j.memo,e.side,e.amount_toman ${ledger}
  ), recent AS (SELECT * FROM movements ORDER BY posted_at::timestamptz DESC,journal_id DESC LIMIT 100)
  SELECT COALESCE(sum(CASE side WHEN 'D' THEN amount_toman ELSE -amount_toman END),0) AS balance,
    count(*) AS entries,
    (SELECT COALESCE(jsonb_agg(to_jsonb(recent) ORDER BY posted_at::timestamptz DESC,journal_id DESC),'[]'::jsonb) FROM recent) AS movements
  FROM movements`).get(...args) as { balance: number; entries: number; movements: unknown[] };
  return { customer: { id: customerId, name: customer.business_name }, asOf, balanceToman: result.balance,
    movementCount: result.entries, movements: result.movements, truncated: result.entries > result.movements.length,
    ...(comparison ? { comparison, differenceToman: result.balance - comparison.toman } : {}),
    basis: "Posted receivable journal entries through end of day in Tehran.",
    ...(result.entries ? {} : { coverage: "No posted receivable journal entries for this date range." }),
  };
}

export async function receiptAllocationContext(session: Session, customerId: number, paymentId?: number) {
  if (!await getBusiness(session, customerId)) throw new ToolInputError("Customer not found.");
  const org = session.organizationId;
  const db = getDb();
  const orders = (await deliveredOrdersForCustomer(db, org, customerId)).slice(0, 50).map(row => ({
    id: row.id, totalToman: row.total_toman, paidToman: row.paid_toman,
    outstandingToman: Math.max(0, row.total_toman - row.paid_toman),
  }));
  const receipt = paymentId === undefined ? undefined : await db.prepare(`SELECT id,reference,received_at,amount_toman,method,
      voided_at FROM payments WHERE organization_id=? AND customer_id=? AND id=?`).get(org, customerId, paymentId);
  if (paymentId !== undefined && !receipt) throw new ToolInputError("Receipt not found for this customer.");
  return { customerId, orders, ...(receipt && paymentId ? { receipt, allocations: await allocationsOfPayment(org, paymentId) } : {}) };
}

export async function orderEvidence(session: Session, orderId: number) {
  const db = getDb();
  const scope = orderFilter(session, "o");
  const order = await db.prepare(`SELECT o.id,o.order_no,o.customer_id,o.status,o.order_date,o.delivered_at,
      o.historical_invoice_reference,o.total_toman,o.discount_toman,o.paid_toman,o.historical_tax_toman
    FROM orders o WHERE o.id=? AND o.organization_id=?${scope.sql}`).get(orderId, session.organizationId, ...scope.params);
  if (!order) throw new ToolInputError("Order not found.");
  const [lines, deliveries, returns, refunds] = await Promise.all([
    db.prepare(`SELECT id,product_id,packaging_id,packs_ordered,packs_delivered,
      qty_per_pack,kg_per_base_unit,unit_price_toman,historical_batch_id FROM order_lines WHERE order_id=? ORDER BY id LIMIT 100`).all(orderId),
    db.prepare("SELECT id,status,actual_arrival,completed_at,notes FROM deliveries WHERE organization_id=? AND order_id=? ORDER BY id LIMIT 30").all(session.organizationId, orderId),
    db.prepare("SELECT id,returned_on,credit_toman,tax_toman,source FROM historical_returns WHERE organization_id=? AND order_id=? ORDER BY id LIMIT 30").all(session.organizationId, orderId),
    db.prepare("SELECT id,amount_toman,historical_paid_on,historical_source FROM cash_refunds WHERE organization_id=? AND historical_order_id=? ORDER BY id LIMIT 30").all(session.organizationId, orderId),
  ]);
  return { order, lines, deliveries, returns, refunds, url: `/sales/orders/${orderId}` };
}

export async function traceMcpStock(session: Session, productId: number, asOf: string, facilityId?: number, batchId?: number) {
  const db = getDb();
  const org = session.organizationId;
  if (!await db.prepare("SELECT id FROM products WHERE organization_id=? AND id=?").get(org, productId)) throw new ToolInputError("Product not found.");
  const conditions = ["m.organization_id=?", "m.product_id=?", "left(m.occurred_at,10)<=?"];
  const args: (string | number)[] = [org, productId, asOf];
  if (facilityId !== undefined) { conditions.push("m.facility_id=?"); args.push(facilityId); }
  if (batchId !== undefined) { conditions.push("m.batch_id=?"); args.push(batchId); }
  const filter = conditions.join(" AND ");
  const [balances, movements] = await Promise.all([
    db.prepare(`SELECT m.facility_id,m.batch_id,sum(m.base_qty) AS units FROM stock_movements m
      WHERE ${filter} GROUP BY m.facility_id,m.batch_id ORDER BY m.facility_id,m.batch_id`).all(...args),
    db.prepare(`SELECT m.id,m.facility_id,m.batch_id,m.base_qty,m.kind,m.ref_type,m.ref_id,m.occurred_at,m.notes
      FROM stock_movements m WHERE ${filter} ORDER BY m.occurred_at DESC,m.id DESC LIMIT 50`).all(...args),
  ]);
  return { productId, asOf, balances, recentMovements: movements };
}

export async function mcpPriceOnDay(session: Session, productId: number, packagingId: number, on: string) {
  const db = getDb();
  const packing = await db.prepare(`SELECT p.name,pk.qty_per_pack,p.kg_per_base_unit FROM products p JOIN packagings pk ON pk.product_id=p.id
    WHERE p.organization_id=? AND p.id=? AND pk.id=?`).get(session.organizationId, productId, packagingId);
  if (!packing) throw new ToolInputError("Product or packaging not found.");
  return { productId, packagingId, on, packing, price: await resolvePrice(db, productId, packagingId, on),
    packingBasis: "Current catalogue packaging. Historical sale records carry their original packaging snapshots." };
}

export async function mcpCommission(session: Session, orderId: number) {
  const row = await getDb().prepare(`SELECT o.order_date,o.delivered_at,o.salesperson_user_id,
    (SELECT d.historical_driver_user_id FROM deliveries d WHERE d.organization_id=o.organization_id AND d.order_id=o.id
      AND d.historical_driver_user_id IS NOT NULL ORDER BY id DESC LIMIT 1) AS driver_id
    FROM orders o WHERE o.organization_id=? AND o.id=?`).get(session.organizationId, orderId) as {
      order_date: string; delivered_at: string | null; salesperson_user_id: number | null; driver_id: number | null;
    } | undefined;
  if (!row) throw new ToolInputError("Order not found.");
  return { orderId, salespersonId: row.salesperson_user_id, historicalDriverId: row.driver_id,
    sales: row.salesperson_user_id ? await historicalCommissionReview(orderId, row.salesperson_user_id, row.order_date) : null,
    driver: row.driver_id && row.delivered_at ? await historicalDriverCommissionReview(orderId, row.driver_id, row.delivered_at) : null,
  };
}

export async function mcpFollowUps(session: Session, before: string) {
  const customers = await listBusinesses(session, { view: "at_risk", limit: 20, nowIso: `${before}T12:00:00.000Z` });
  return { asOf: before, customers: customers.rows.map(row => ({ customerId: row.id, name: row.business_name,
    lastOrder: row.last_order_at, lastActivity: row.last_activity_at, nextTask: row.next_title, nextDue: row.next_due_at })),
    nextOffset: customers.nextOffset, basis: "Visible customers with a delivered order and over 30 days since their last order." };
}

export async function mcpExceptions(session: Session) {
  const db = getDb();
  const org = session.organizationId;
  const today = tehranTodayIso();
  const [cheques, unallocated, expiring] = await Promise.all([
    db.prepare(`SELECT id,customer_id,amount_toman,due_date,status FROM cheques WHERE organization_id=? AND due_date<=?
      AND status IN ('in_hand','deposited') ORDER BY due_date,id LIMIT 30`).all(org, today),
    db.prepare(`SELECT p.id,p.customer_id,p.reference,p.received_at,sum(a.amount_toman) AS unallocated_toman
      FROM payments p JOIN payment_allocations a ON a.payment_id=p.id
      WHERE p.organization_id=? AND p.voided_at IS NULL AND a.order_id IS NULL
      GROUP BY p.id ORDER BY p.received_at DESC LIMIT 30`).all(org),
    expiringBatches(org, { withinDays: 14, asOf: today }),
  ]);
  return { today, cheques, unallocated, expiringBatches: expiring.slice(0, 30) };
}

export { historicalStaffFor, historicalSupplierQuotes };
