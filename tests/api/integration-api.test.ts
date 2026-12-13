import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { expect, it } from "vitest";

process.env.ROUTEFLOW_DB_PATH = `integration-api-${randomUUID()}`;
process.env.SESSION_SECRET = "integration-test-secret";
const { getDb } = await import("@/lib/db");
const { COOKIE_NAME, createSessionToken } = await import("@/lib/auth");
const { PUT: toggle, POST: ownerRevoke, GET: ownerKeys } = await import("@/app/api/admin/api-keys/route");
const { POST: manageKey, GET: ownKeys } = await import("@/app/api/me/api-keys/route");
const { GET: lookup } = await import("@/app/api/v1/customers/route");
const { POST: note } = await import("@/app/api/v1/customers/[id]/historical-notes/route");
const { POST: preview } = await import("@/app/api/v1/historical-sales/preview/route");
const { proxy } = await import("@/proxy");
const { saveHistoricalEntryPolicy } = await import("@/lib/repo/historicalEntry");

type Example = {
  name: string; note: string; noteDate: string; noteSource: string; productName: string;
  sales: { date: string; priceToman: number; packs: number; total: number; source: string; reference: string }[];
};
const customerFile = process.env.ROUTEFLOW_INTEGRATION_CUSTOMER_FILE;
const example: Example = customerFile ? JSON.parse(readFileSync(customerFile, "utf8")) : {
  name: "Integration shop", note: "Requested a follow-up", noteDate: "2025-03-02",
  noteSource: "Dated sales report", productName: "Integration butter",
  sales: [{ date: "2025-03-02", priceToman: 500_000, packs: 1.2, total: 600_000, source: "Invoice photo", reference: "Test-100" }],
};
const lookupPath = "/api/v1/customers";
const ownPath = "/api/me/api-keys";
const adminPath = "/api/admin/api-keys";
const previewPath = "/api/v1/historical-sales/preview";

function request(path: string, method: string, cookie?: string, key?: string, body?: object) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (key) headers.set("authorization", `Bearer ${key}`);
  if (body) headers.set("content-type", "application/json");
  return new NextRequest(`http://localhost${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
}

it("uses scoped API keys for customer lookup, dated notes, and a sales preview without posting", async () => {
  const db = getDb();
  const stamp = "2025-01-01T00:00:00.000Z";
  const id = async (sql: string, ...values: (number | string)[]) =>
    Number((await db.prepare(sql).get(...values))?.id);
  await db.prepare("INSERT INTO organizations (id,name,slug,created_at) VALUES (2,'Other','api-other',?)").run(stamp);
  const group = await id("INSERT INTO groups (organization_id,name,slug,created_at) VALUES (1,'Pardis','api-pardis',?) RETURNING id", stamp);
  const otherGroup = await id("INSERT INTO groups (organization_id,name,slug,created_at) VALUES (1,'Other district','api-other-district',?) RETURNING id", stamp);
  const addUser = "INSERT INTO users (organization_id,group_id,username,password_hash,display_name,role,created_at) VALUES (?,?,?,'x','API fixture',?,?) RETURNING id";
  const owner = await id(addUser, 1, group, "api-owner", "owner", stamp);
  const seller = await id(addUser, 1, group, "api-seller", "phone_sales", stamp);
  const otherOwner = await id(addUser, 2, otherGroup, "api-other-owner", "owner", stamp);
  const addCustomer = "INSERT INTO customers (organization_id,group_id,business_name,customer_code,synced_at) VALUES (?,?,?,?,?) RETURNING id";
  const customer = await id(addCustomer, 1, group, example.name, "API-REAL", stamp);
  const hidden = await id(addCustomer, 1, otherGroup, example.name, "API-HIDDEN", stamp);
  await id(addCustomer, 2, otherGroup, example.name, "API-OTHER", stamp);
  const product = await id("INSERT INTO products (organization_id,name,sku,created_at,updated_at) VALUES (1,?,'API-P',?,?) RETURNING id", example.productName, stamp, stamp);
  const packaging = await id("INSERT INTO packagings (product_id,name,qty_per_pack,created_at) VALUES (?,'One kilogram',1,?) RETURNING id", product, stamp);
  const facility = await id("INSERT INTO facilities (organization_id,name,slug,kind,created_at,updated_at) VALUES (1,'Test warehouse','api-stock','warehouse',?,?) RETURNING id", stamp, stamp);
  // Isolated stock fixture to make preview possible. It is unrelated to the archive's historical stock balances.
  await db.prepare(`INSERT INTO stock_movements
    (organization_id,facility_id,product_id,base_qty,kind,occurred_at,created_at,created_by)
    VALUES (1,?,?,100,'ADJUSTMENT',?,?,?)`).run(facility, product, stamp, stamp, owner);
  const cookieFor = (uid: number, role: "owner" | "phone_sales", oid: number) =>
    `${COOKIE_NAME}=${createSessionToken({ uid, role, gid: group, oid, tv: 0, name: "API fixture" })}`;
  const ownerCookie = cookieFor(owner, "owner", 1);
  const sellerCookie = cookieFor(seller, "phone_sales", 1);
  const otherCookie = cookieFor(otherOwner, "owner", 2);
  const grant = { action: "issue", name: "Staging pilot", scopes: ["customers:read", "history:notes"] };
  const toggleRequest = (enabled: boolean) => request(adminPath, "PUT", ownerCookie, undefined, { enabled });

  expect((await manageKey(request(ownPath, "POST", sellerCookie, undefined, grant))).status).toBe(403);
  expect((await toggle(request(adminPath, "PUT", sellerCookie, undefined, { enabled: true }))).status).toBe(403);
  expect((await toggle(toggleRequest(true))).status).toBe(200);
  await saveHistoricalEntryPolicy(1, { enabled: true, roles: ["owner", "phone_sales"], from: null, through: null });
  const sellerIssued = await manageKey(request(ownPath, "POST", sellerCookie, undefined, grant));
  expect(sellerIssued.status).toBe(201);
  const sellerKey = await sellerIssued.json() as { key: string; id: string };
  const ownerIssued = await manageKey(request(ownPath, "POST", ownerCookie, undefined, {
    ...grant, scopes: ["customers:read", "history:sales-preview"],
  }));
  expect(ownerIssued.status).toBe(201);
  const ownerKey = await ownerIssued.json() as { key: string; id: string };
  const query = `${lookupPath}?q=${encodeURIComponent(example.name)}`;
  expect((await lookup(request(query, "GET", ownerCookie))).status).toBe(401);
  expect(proxy(request(query, "GET", undefined, sellerKey.key)).headers.get("x-middleware-next")).toBe("1");
  expect(await (await lookup(request(query, "GET", undefined, sellerKey.key))).json()).toMatchObject({
    ok: true, customers: [{ id: customer, name: example.name }],
  });

  const notePath = `${lookupPath}/${customer}/historical-notes`;
  const body = { date: example.noteDate, dateBasis: "observed", note: example.note, source: example.noteSource, requestId: randomUUID() };
  const context = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
  expect((await note(request(notePath, "POST", undefined, ownerKey.key, body), context(customer))).status).toBe(403);
  expect((await note(request(`${lookupPath}/${hidden}/historical-notes`, "POST", undefined, sellerKey.key, body), context(hidden))).status).toBe(404);
  const first = await note(request(notePath, "POST", undefined, sellerKey.key, body), context(customer));
  expect(first.status).toBe(201);
  const activity = await first.json();
  expect(await (await note(request(notePath, "POST", undefined, sellerKey.key, body), context(customer))).json()).toEqual(activity);
  expect(await db.prepare("SELECT user_id,occurred_at,answers_json::jsonb AS evidence FROM activities WHERE id=?").get(activity.activityId))
    .toMatchObject({ user_id: seller, occurred_at: `${example.noteDate}T00:00:00.000Z`,
      evidence: { source: example.noteSource, integrationKeyId: sellerKey.id } });
  expect(await db.prepare("SELECT count(*) AS n FROM activities WHERE customer_id=?").get(customer)).toMatchObject({ n: 1 });

  const sales = example.sales.map(sale => ({
    customerId: customer, facilityId: facility, salespersonId: null, driverId: null,
    orderDate: sale.date, deliveryDate: sale.date, source: sale.source, invoiceReference: sale.reference,
    discountToman: 0, lines: [{ productId: product, packagingId: packaging, packs: sale.packs, unitsPerPack: 1,
      kgPerUnit: 1, priceToman: sale.priceToman, costToman: null }], payment: null,
  }));
  expect((await preview(request(previewPath, "POST", undefined, sellerKey.key, { sales }))).status).toBe(403);
  const result = await preview(request(previewPath, "POST", undefined, ownerKey.key, { sales: [...sales].reverse() }));
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ ok: true, outcomes: example.sales.map(sale => ({
    invoiceReference: sale.reference, invoiceToman: sale.total,
  })) });
  expect(await db.prepare("SELECT count(*) AS n FROM orders WHERE customer_id=?").get(customer)).toMatchObject({ n: 0 });

  const listed = await (await ownKeys(request(ownPath, "GET", sellerCookie))).json();
  expect(listed.keys).toHaveLength(1);
  expect(listed.keys[0]).toHaveProperty("last_used_at", expect.any(String));
  expect(JSON.stringify(listed)).not.toContain(sellerKey.key);
  expect((await (await ownerKeys(request(adminPath, "GET", ownerCookie))).json()).keys).toHaveLength(2);
  expect((await ownerRevoke(request(adminPath, "POST", otherCookie, undefined, { id: sellerKey.id }))).status).toBe(404);

  await toggle(toggleRequest(false));
  expect((await lookup(request(query, "GET", undefined, sellerKey.key))).status).toBe(401);
  await toggle(toggleRequest(true));
  await db.prepare("UPDATE users SET group_id=? WHERE id=?").run(otherGroup, seller);
  expect(await (await lookup(request(query, "GET", undefined, sellerKey.key))).json()).toMatchObject({
    ok: true, customers: [{ id: hidden }],
  });
  expect((await ownerRevoke(request(adminPath, "POST", ownerCookie, undefined, { id: sellerKey.id }))).status).toBe(200);
  expect((await lookup(request(query, "GET", undefined, sellerKey.key))).status).toBe(401);
  await db.prepare("UPDATE users SET token_version=token_version+1 WHERE id=?").run(owner);
  expect((await lookup(request(query, "GET", undefined, ownerKey.key))).status).toBe(401);
});
