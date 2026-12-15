import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { COOKIE_NAME, createSessionToken } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { POST } from "@/app/api/crm/purge/route";

it("purges one customer or all company customers only after owner confirmation and removes posted sales", async () => {
  process.env.SESSION_SECRET = "crm-purge-test-secret";
  const db = getDb();
  const now = new Date().toISOString();
  const day = now.slice(0, 10);
  const id = async (sql: string, ...values: (number | string)[]) => Number((await db.prepare(sql).get(...values))?.id);
  const other = await id("INSERT INTO organizations(name,slug,created_at) VALUES ('Outside','purge-outside',?) RETURNING id", now);
  const user = (role: string) => id(`INSERT INTO users (organization_id,username,password_hash,display_name,role,created_at)
    VALUES(1,?,'fixture','CRM purge',?,?) RETURNING id`, `purge-${role}`, role, now);
  const owner = await user("owner");
  const seller = await user("phone_sales");
  const customer = (org: number, code: string) => id(`INSERT INTO customers
    (organization_id,customer_code,business_name,synced_at) VALUES (?,?,?,?) RETURNING id`, org, code, code, now);
  const first = await customer(1, "PURGE-FIRST");
  const keep = await customer(1, "PURGE-KEEP");
  const outside = await customer(other, "PURGE-OUTSIDE");
  const request = (body: object, role: "owner" | "phone_sales" = "owner", key = randomUUID() as string) => POST(
    new NextRequest("http://localhost/api/crm/purge", {
      method: "POST",
      headers: {
        Cookie: `${COOKIE_NAME}=${createSessionToken({ uid: role === "owner" ? owner : seller, role, gid: null, oid: 1, tv: 0, name: role })}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      body: JSON.stringify(body),
    }),
  );

  expect((await request({ target: "all", preview: true }, "phone_sales")).status).toBe(403);
  expect((await request({ target: outside, preview: true })).status).toBe(404);
  const emptyPreview = await (await request({ target: first, preview: true })).json();
  const activity = await id(`INSERT INTO activities (organization_id,customer_id,type,occurred_at,created_at,note)
    VALUES(1,?,'customer_created',?,?,'fixture') RETURNING id`, first, now, now);
  expect((await request({ target: first, typed: "حذف پرونده", reason: "Fixture", confirmation: emptyPreview.confirmation })).status).toBe(409);
  await expect(db.prepare("DELETE FROM activities WHERE id=?").run(activity)).rejects.toThrow("activities is append-only");

  const order = await id(`INSERT INTO orders(organization_id,customer_id,order_no,status,order_date,created_at,updated_at,created_by)
    VALUES(1,?,'PURGE-ORDER','DELIVERED',?,?,?,?) RETURNING id`, first, day, now, now, owner);
  const delivery = await id(`INSERT INTO deliveries(organization_id,order_id,status,created_at)
    VALUES(1,?,'DELIVERED',?) RETURNING id`, order, now);
  const product = await id("INSERT INTO products(organization_id,name,created_at,updated_at) VALUES(1,'Purge fixture',?,?) RETURNING id", now, now);
  const facility = await id(`INSERT INTO facilities(organization_id,name,slug,kind,created_at,updated_at)
    VALUES(1,'Purge warehouse','purge-fixture','warehouse',?,?) RETURNING id`, now, now);
  await db.prepare(`INSERT INTO stock_movements(organization_id,facility_id,product_id,base_qty,kind,occurred_at,created_at)
    VALUES (1,?,?,10,'ADJUSTMENT',?,?)`).run(facility, product, now, now);
  await db.prepare(`INSERT INTO stock_movements(organization_id,facility_id,product_id,base_qty,kind,ref_type,ref_id,occurred_at,created_at)
    VALUES (1,?,?,-1,'DELIVERY_OUT','historical_delivery',?,?,?)`).run(facility, product, delivery, now, now);
  const payment = await id(`INSERT INTO payments(organization_id,customer_id,amount_toman,method,received_at,received_by,created_at)
    VALUES(1,?,1000,'CASH',?,?,?) RETURNING id`, first, now, owner, now);
  await db.prepare("INSERT INTO payment_allocations(payment_id,order_id,amount_toman,created_at) VALUES(?,?,1000,?)").run(payment, order, now);
  const journal = await id(`INSERT INTO journals
    (organization_id,seq,posted_at,period_key,source_type,source_id,created_by,created_at)
    VALUES(1,1000,?,?,'SALE',?,?,?) RETURNING id`, now, day.slice(0,7), -delivery, owner, now);
  const addLeg = (code: string, side: string, customerId: number | null) =>
    db.prepare(`INSERT INTO ledger_entries(organization_id,journal_id,account_id,side,amount_toman,customer_id,created_at)
      SELECT 1,?,id,?,1000,?,? FROM accounts WHERE code=?`).run(journal, side, customerId, now, code);
  expect(Number((await addLeg("1101", "D", first)).changes)).toBe(1);
  expect(Number((await addLeg("4101", "C", keep)).changes)).toBe(1);
  const shared = await request({ target: first, preview: true });
  expect(shared.status, await shared.clone().text()).toBe(200);
  expect(await shared.json()).toMatchObject({ blockers: expect.any(Array), confirmation: null });

  const response = await request({ target: "all", preview: true });
  expect(response.status, await response.clone().text()).toBe(200);
  const preview = await response.json();
  expect(preview.totals).toMatchObject({ customers: 2, orders: 1, deliveries: 1, payments: 1, journals: 1, ledger_entries: 2, stock_movements: 1 });
  const all = { target: "all", typed: "حذف همه", reason: "Test company cleanup", confirmation: preview.confirmation };
  expect((await request({ ...all, typed: "حذف پرونده" })).status).toBe(400);
  const requestKey = randomUUID();
  const result = await request(all, "owner", requestKey);
  expect(result.status, await result.clone().text()).toBe(200);
  expect(await result.json()).toEqual({ deleted: 2 });
  expect(await (await request(all, "owner", requestKey)).json()).toEqual({ deleted: 2 });
  for (const [table, record] of [["customers", first], ["orders", order], ["deliveries", delivery], ["payments", payment],
    ["journals", journal], ["activities", activity]] as const) {
    expect(await db.prepare(`SELECT id FROM ${table} WHERE id=?`).get(record)).toBeUndefined();
  }
  expect(await db.prepare("SELECT sum(base_qty) AS on_hand FROM stock_movements WHERE facility_id=?").get(facility))
    .toMatchObject({ on_hand: 10 });
  expect(await db.prepare("SELECT id FROM customers WHERE id=?").get(outside)).toMatchObject({ id: outside });
  expect(await db.prepare("SELECT entity_id FROM deleted_rows WHERE entity_type='orders' AND entity_id=?").get(order)).toMatchObject({ entity_id: order });
  const single = await customer(1, "PURGE-SINGLE");
  for (const kind of ["customer", "lead_location"]) {
    await db.prepare("INSERT INTO visit_plans(entity_type,entity_id,planned_date,created_at) VALUES(?,?,?,?)")
      .run(kind, single, day, now);
  }
  const finalPreview = await (await request({ target: single, preview: true })).json();
  expect(await (await request({ target: single, typed: "حذف پرونده", reason: "One fixture", confirmation: finalPreview.confirmation })).json())
    .toEqual({ deleted: 1 });
  expect(await db.prepare("SELECT entity_type FROM visit_plans WHERE entity_id=?").all(single))
    .toMatchObject([{ entity_type: "lead_location" }]);
});
