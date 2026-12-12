import { expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";

process.env.ROUTEFLOW_DB_PATH = `historical-sale-${randomUUID()}`;
process.env.SESSION_SECRET = "test-secret";
const { getDb } = await import("@/lib/db");
const { POST: postRefund } = await import("@/app/api/sales/orders/[id]/historical-refund/route");
const { POST: postReturn } = await import("@/app/api/sales/orders/[id]/historical-return/route");
const { POST: postReceipt } = await import("@/app/api/payments/route");
const { historicalDriverCommissionReview } = await import("@/lib/repo/historicalCommission");
const { batchTrace } = await import("@/lib/repo/batches");
const { POST: postOpening } = await import("@/app/api/sales/stock/historical-opening/route");
const { POST } = await import("@/app/api/sales/historical-sales/route");
const { createSessionToken, COOKIE_NAME } = await import("@/lib/auth");
const { booksFor } = await import("@/lib/repo/documentBooks");
const { saveHistoricalEntryPolicy } = await import("@/lib/repo/historicalEntry");

it("previews and atomically records an original sale, with ledgers, no live dispatch and a safe retry", async () => {
  const db = getDb();
  const stamp = "2025-01-01T00:00:00.000Z";
  const owner = Number((await db.prepare(`INSERT INTO users
    (organization_id,username,password_hash,display_name,role,created_at)
    VALUES (1,'historical-owner','x','Owner','owner',?)`).run(stamp)).lastInsertRowid);
  const customer = Number((await db.prepare(`INSERT INTO customers
    (organization_id,business_name,customer_code,lifecycle,synced_at)
    VALUES (1,'Historical shop','HISTORY-C','active',?)`).run(stamp)).lastInsertRowid);
  const product = Number((await db.prepare(`INSERT INTO products
    (organization_id,name,sku,created_at,updated_at) VALUES (1,'Historic butter','HISTORY-P',?,?)`)
    .run(stamp, stamp)).lastInsertRowid);
  const packaging = Number((await db.prepare(`INSERT INTO packagings
    (product_id,name,qty_per_pack,created_at) VALUES (?,'Carton',99,?)`)
    .run(product, stamp)).lastInsertRowid);
  const facility = Number((await db.prepare(`INSERT INTO facilities
    (organization_id,name,slug,kind,created_at,updated_at) VALUES (1,'Warehouse','historical-warehouse','warehouse',?,?)`)
    .run(stamp, stamp)).lastInsertRowid);
  const orderDate = "2025-01-02";
  const sale = {
    customerId: customer, facilityId: facility, salespersonId: owner, driverId: owner,
    orderDate, deliveryDate: "2025-01-03", invoiceReference: "Original 15", source: "Invoice photo",
    discountToman: 20_000, taxToman: 80_000,
    lines: [{ productId: product, packagingId: packaging, packs: 2, unitsPerPack: 12, kgPerUnit: 1.2, priceToman: 500_000, costToman: 300_000 }],
    payment: { date: "2025-01-04", amountToman: 700_000, method: "CARD_TO_CARD", reference: "bank-17" },
  };
  const cookie = `${COOKIE_NAME}=${createSessionToken({ uid: owner, role: "owner", gid: null, oid: 1, tv: 0, name: "Owner" })}`;
  const send = (preview: boolean, key?: string, value: unknown = sale) => POST(new NextRequest("http://localhost/api/sales/historical-sales", {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
    body: JSON.stringify({ preview, sale: value }),
  }));
  expect((await send(true)).status).toBe(409);
  await saveHistoricalEntryPolicy(1, { enabled: true, roles: ["owner"], from: null, through: null });
  expect((await send(true)).status).toBe(409);
  const opening = (batchId: number | null = null) => postOpening(new NextRequest("http://localhost/api/sales/stock/historical-opening", {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
    body: JSON.stringify({ date: "2025-01-01", quantity: 30, productId: product, facilityId: facility, batchId, source: "Opening inventory sheet" }),
  }));
  expect((await opening()).status).toBe(201);
  expect((await opening()).status).toBe(409);
  const preview = await send(true);
  expect(await preview.json()).toMatchObject({ ok: true, revenueToman: 900_000, invoiceToman: 980_000, taxToman: 80_000, costToman: 600_000, outstandingToman: 280_000 });
  expect(await db.prepare("SELECT id FROM orders WHERE customer_id=?").get(customer)).toBeUndefined();
  const key = randomUUID();
  const saved = await send(false, key);
  const result = await saved.json();
  expect(result).toMatchObject({ ok: true, orderId: expect.any(Number), paymentId: expect.any(Number) });
  expect(await (await send(false, key)).json()).toEqual(result);
  expect((await send(false, randomUUID())).status).toBe(409);
  expect(await db.prepare("SELECT status,paid_toman,order_date FROM orders WHERE id=?").get(result.orderId))
    .toMatchObject({ status: "DELIVERED", paid_toman: 700_000, order_date: orderDate });
  expect(await db.prepare("SELECT qty_per_pack FROM order_lines WHERE order_id=?").get(result.orderId)).toMatchObject({ qty_per_pack: 12 });
  expect(await db.prepare("SELECT route_stop_id,historical_driver_user_id FROM deliveries WHERE order_id=?").get(result.orderId))
    .toMatchObject({ route_stop_id: null, historical_driver_user_id: owner });
  expect(await db.prepare("SELECT sum(base_qty) AS qty FROM stock_movements WHERE facility_id=? AND product_id=?").get(facility, product))
    .toMatchObject({ qty: 6 });
  expect(await booksFor(1, "order", result.orderId)).toMatchObject([{ sourceType: "SALE" }]);
  expect(await booksFor(1, "payment", result.paymentId)).toMatchObject([{ sourceType: "PAYMENT" }]);

  const batch = Number((await db.prepare(`INSERT INTO batches
    (organization_id,product_id,batch_code,qty_received_base,created_at,updated_at)
    VALUES (1,?,'HISTORY-BATCH',30,?,?)`).run(product, stamp, stamp)).lastInsertRowid);
  expect((await opening(batch)).status).toBe(201);
  const partialSale = {
    ...sale, invoiceReference: "Partial 16", payment: null,
    lines: sale.lines.map(line => ({ ...line, deliveredPacks: 1, batchId: batch })),
  };
  const partial = await (await send(false, randomUUID(), partialSale)).json();
  expect(partial).toMatchObject({ ok: true, revenueToman: 400_000, invoiceToman: 480_000, costToman: 300_000 });
  expect(await db.prepare("SELECT status FROM orders WHERE id=?").get(partial.orderId))
    .toMatchObject({ status: "PARTIALLY_DELIVERED" });
  expect(await batchTrace(1, batch)).toMatchObject({ deliveries: [{ order_id: partial.orderId, delivery_stop_id: null, base_qty: 12 }] });

  await db.prepare(`INSERT INTO driver_commission_rates
    (organization_id,driver_user_id,rate_per_kg_toman,valid_from,created_at) VALUES (1,?,10000,'2025-01-01',?)`)
    .run(owner, stamp);
  expect(await historicalDriverCommissionReview(result.orderId, owner, sale.deliveryDate))
    .toMatchObject({ saleAccrual: 288_000, periodAccrual: 432_000, periodPaid: 0 });
  const soldLine = await db.prepare("SELECT id FROM order_lines WHERE order_id=?").get(result.orderId) as { id: number };
  const partialReturn = await postReturn(new NextRequest(`http://localhost/api/sales/orders/${result.orderId}/historical-return`, {
    method: "POST", headers: { cookie, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
    body: JSON.stringify({
      date: "2025-01-05", source: "Partial return slip",
      selection: { lines: [{ lineId: soldLine.id, packs: 1 }], creditToman: 490_000, taxToman: 40_000 },
    }),
  }), { params: Promise.resolve({ id: String(result.orderId) }) });
  expect(await partialReturn.json()).toMatchObject({ ok: true });
  const netOrder = await db.prepare("SELECT total_toman,paid_toman,kg_total FROM orders WHERE id=?")
    .get(result.orderId) as { kg_total: number };
  expect(netOrder).toMatchObject({ total_toman: 490_000, paid_toman: 490_000 });
  expect(netOrder.kg_total).toBeCloseTo(14.4);
  const refund = () => postRefund(new NextRequest(`http://localhost/api/sales/orders/${result.orderId}/historical-refund`, {
    method: "POST", headers: { cookie, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
    body: JSON.stringify({ date: "2025-01-06", source: "Refund voucher", paymentId: result.paymentId, amount: 100_000 }),
  }), { params: Promise.resolve({ id: String(result.orderId) }) });
  expect((await refund()).status).toBe(201);
  expect((await refund()).status).toBe(409);
  expect(await db.prepare("SELECT sum(amount_toman) AS amount FROM payment_allocations WHERE payment_id=? AND order_id IS NULL")
    .get(result.paymentId)).toMatchObject({ amount: 110_000 });
  const exchange = () => postReturn(new NextRequest(`http://localhost/api/sales/orders/${result.orderId}/historical-return`, {
    method: "POST", headers: { cookie, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
    body: JSON.stringify({ date: "2025-01-06", source: "Return slip" }),
  }), { params: Promise.resolve({ id: String(result.orderId) }) });
  expect(await (await exchange()).json()).toMatchObject({ ok: true });
  expect((await exchange()).status).toBe(409);
  expect(await db.prepare("SELECT order_id FROM payment_allocations WHERE payment_id=?").get(result.paymentId))
    .toMatchObject({ order_id: null });
  expect(await db.prepare("SELECT sum(base_qty) AS qty FROM stock_movements WHERE facility_id=? AND product_id=? AND batch_id IS NULL").get(facility, product))
    .toMatchObject({ qty: 30 });
  const [saleJournal, reversalJournal, lastReversalJournal] = await booksFor(1, "order", result.orderId);
  expect(saleJournal.legs).toContainEqual(expect.objectContaining({ code: "2104", side: "C", amountToman: 80_000 }));
  expect(reversalJournal.legs).toContainEqual(expect.objectContaining({ code: "2104", side: "D", amountToman: 40_000 }));
  expect(lastReversalJournal.legs).toContainEqual(expect.objectContaining({ code: "2104", side: "D", amountToman: 40_000 }));

  expect(await historicalDriverCommissionReview(result.orderId, owner, sale.deliveryDate))
    .toMatchObject({ saleAccrual: 0, periodAccrual: 144_000, periodPaid: 0 });

  const receipt = () => postReceipt(new NextRequest("http://localhost/api/payments", {
    method: "POST", headers: { cookie, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
    body: JSON.stringify({
      customer_id: customer, amount_toman: 100_000, method: "CARD_TO_CARD",
      reference: "bank-18", received_at: "2025-01-05", historical_source: "Receipt photo",
    }),
  }));
  const recordedReceipt = await (await receipt()).json();
  expect(recordedReceipt).toMatchObject({ ok: true, id: expect.any(Number) });
  expect(await db.prepare("SELECT order_id FROM payment_allocations WHERE payment_id=?").get(recordedReceipt.id))
    .toMatchObject({ order_id: null });
  expect((await receipt()).status).toBe(409);

  const batchSales = ["Draft-01", "Draft-02"].map(invoiceReference => ({ ...sale, invoiceReference, deliveryDate: "2025-01-07", payment: null }));
  const sendBatch = (preview: boolean) => POST(new NextRequest("http://localhost/api/sales/historical-sales", {
    method: "POST", headers: { cookie, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
    body: JSON.stringify({ preview, sales: batchSales }),
  }));
  expect((await sendBatch(true)).status).toBe(409);
  expect((await sendBatch(false)).status).toBe(409);
  expect(await db.prepare("SELECT id FROM orders WHERE historical_invoice_reference IN ('Draft-01','Draft-02')").all())
    .toHaveLength(0);
  const okBatch = batchSales.map((entry, index) => ({
    ...entry, deliveryDate: index === 0 ? "2025-01-09" : "2025-01-08",
    lines: entry.lines.map(line => ({ ...line, deliveredPacks: 1 })),
  }));
  const postBatch = await POST(new NextRequest("http://localhost/api/sales/historical-sales", {
    method: "POST", headers: { cookie, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
    body: JSON.stringify({ preview: false, sales: okBatch }),
  }));
  expect(await postBatch.json()).toMatchObject({ ok: true, outcomes: [
    { invoiceReference: "Draft-02", orderId: expect.any(Number) },
    { invoiceReference: "Draft-01", orderId: expect.any(Number) },
  ] });
});
