import { expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";

process.env.ROUTEFLOW_DB_PATH = `historical-sale-${randomUUID()}`;
process.env.SESSION_SECRET = "test-secret";
const { getDb } = await import("@/lib/db");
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
    discountToman: 20_000,
    lines: [{ productId: product, packagingId: packaging, packs: 2, unitsPerPack: 12, kgPerUnit: 1.2, priceToman: 500_000, costToman: 300_000 }],
    payment: { date: "2025-01-04", amountToman: 700_000, method: "CARD_TO_CARD", reference: "bank-17" },
  };
  const cookie = `${COOKIE_NAME}=${createSessionToken({ uid: owner, role: "owner", gid: null, oid: 1, tv: 0, name: "Owner" })}`;
  const send = (preview: boolean, key?: string) => POST(new NextRequest("http://localhost/api/sales/historical-sales", {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
    body: JSON.stringify({ preview, sale }),
  }));
  expect((await send(true)).status).toBe(409);
  await saveHistoricalEntryPolicy(1, { enabled: true, roles: ["owner"], from: null, through: null });
  expect((await send(true)).status).toBe(409);
  const opening = () => postOpening(new NextRequest("http://localhost/api/sales/stock/historical-opening", {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
    body: JSON.stringify({ date: "2025-01-01", quantity: 30, productId: product, facilityId: facility, source: "Opening inventory sheet" }),
  }));
  expect((await opening()).status).toBe(201);
  expect((await opening()).status).toBe(409);
  const preview = await send(true);
  expect(await preview.json()).toMatchObject({ ok: true, revenueToman: 980_000, costToman: 600_000, outstandingToman: 280_000 });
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
});
