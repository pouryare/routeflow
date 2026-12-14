import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { expect, it } from "vitest";

process.env.ROUTEFLOW_DB_PATH = `workflow-${randomUUID()}`;
process.env.SESSION_SECRET = "workflows-test-secret-not-a-production-credential";

const { getDb } = await import("@/lib/db");
const { GET, POST, PATCH, DELETE } = await import("@/app/api/v1/workflows/[...path]/route");
const { deriveKey } = await import("@/lib/auth");
const { mintTrust } = await import("@/lib/stepUp");
const { issueIntegrationKey } = await import("@/lib/repo/integrationKeys");
const { findUserById } = await import("@/lib/users");
const { scopedUserSession } = await import("@/lib/session");

type Method = "GET" | "POST" | "PATCH" | "DELETE";
type Credential = { id: string; key: string };
const handlers = { GET, POST, PATCH, DELETE };

function call(method: Method, path: string, credential: Credential, body?: object, headers: Record<string,string> = {}) {
  return handlers[method](new NextRequest(`https://workflow.test/api/v1/workflows/${path}`,{
    method, headers:{ ...(method === "GET" ? {} : { "Idempotency-Key":randomUUID() }),
      "Content-Type":"application/json", Authorization:`Bearer ${credential.key}`, ...headers },
    body:body === undefined ? undefined : JSON.stringify(body),
  }),{ params:Promise.resolve({path:path.split("?")[0].split("/")}) });
}

it("runs scoped business workflows, replays writes and permits only confirmed owner purges", async () => {
  const db = getDb(), now = new Date().toISOString();
  await db.prepare("UPDATE organizations SET integrations_enabled=true WHERE id=1").run();
  const owner = await db.prepare(`INSERT INTO users (organization_id,username,password_hash,display_name,role,created_at)
    VALUES (1,'workflow-owner','x','Owner','owner',?) RETURNING id`).get(now);
  const rep = await db.prepare(`INSERT INTO users (organization_id,username,password_hash,display_name,role,created_at)
    VALUES (1,'workflow-rep','x','Rep','phone_sales',?) RETURNING id`).get(now);
  const ownerUser = (await findUserById(Number(owner?.id)))!;
  const repUser = (await findUserById(Number(rep?.id)))!;
  const ownerSession = await scopedUserSession(ownerUser,"owner",["owner"]);
  const repSession = await scopedUserSession(repUser,"phone_sales",["phone_sales"]);
  const ownerKey = (await issueIntegrationKey(ownerSession,"Owner workflows",[
    "customers:write","customers:read","orders:write","catalogue:write","records:purge","events:write","drafts:sales","approvals:decide",
  ],30))!;
  const sellerKey = (await issueIntegrationKey(repSession,"Sales workflows",["customers:write","orders:write"],30))!;
  expect(await issueIntegrationKey(repSession,"Forbidden",["records:purge"],30)).toBeNull();
  expect(await issueIntegrationKey(ownerSession,"Forbidden OAuth grant",["records:purge"],1,"https://workflow.test/api/mcp")).toBeNull();

  const routes = await (await call("GET","catalog",sellerKey)).json();
  expect(routes.operations.some((entry: { path:string }) => entry.path.includes("purge"))).toBe(false);
  const outsideOrg = await db.prepare("INSERT INTO organizations (name,slug,created_at) VALUES ('Outside fixture','workflow-outside',?) RETURNING id").get(now);
  const outside = await db.prepare(`INSERT INTO customers (organization_id,customer_code,business_name,synced_at)
    VALUES (?,'OUTSIDE','Outside tenant',?) RETURNING id`).get(Number(outsideOrg?.id),now);
  expect((await call("GET",`records/customers/${outside?.id}/purge-preview`,ownerKey)).status).toBe(404);

  const firstRequest = randomUUID();
  const newCustomer = { name:"Disposable workflow lead", phone:"09120000020" };
  const handle = () => call("POST","customers",ownerKey,newCustomer,{"Idempotency-Key":firstRequest});
  const pair = await Promise.all([handle(),handle()]);
  expect(pair.map(response => response.status)).toEqual([201,201]);
  const [created,replayed] = await Promise.all(pair.map(response => response.json()));
  expect(replayed.id).toBe(created.id);
  expect((await call("POST","customers",ownerKey,{name:"Different body"},{"Idempotency-Key":firstRequest})).status).toBe(409);

  expect((await call("PATCH",`crm/businesses/${created.id}`,sellerKey,{address:"Scoped change"})).status).toBe(404);
  expect((await call("POST",`customers/${created.id}/archive`,ownerKey)).status).toBe(200);
  expect((await db.prepare("SELECT closed_at FROM customers WHERE id=?").get(created.id))?.closed_at).toBeTruthy();
  expect((await call("POST",`customers/${created.id}/restore`,ownerKey)).status).toBe(200);
  expect((await db.prepare("SELECT closed_at FROM customers WHERE id=?").get(created.id))?.closed_at).toBeNull();

  const product = await db.prepare(`INSERT INTO products (organization_id,name,created_at,updated_at)
    VALUES (1,'Workflow product',?,?) RETURNING id`).get(now,now);
  const pack = await db.prepare(`INSERT INTO packagings (product_id,name,qty_per_pack,created_at)
    VALUES (?,'Box',1,?) RETURNING id`).get(Number(product?.id),now);
  const order = await db.prepare(`INSERT INTO orders (organization_id,customer_id,order_no,status,order_date,created_at,updated_at,created_by)
    VALUES (1,?,'WORKFLOW-1','DRAFT',?,?,?,?) RETURNING id`).get(created.id,now.slice(0,10),now,now,ownerUser.id);
  await db.prepare("INSERT INTO product_prices (product_id,packaging_id,price_toman,valid_from,created_at) VALUES (?,?,500000,?,?)")
    .run(Number(product?.id),Number(pack?.id),now.slice(0,10),now);
  expect((await call("PATCH",`sales/orders/${order?.id}/draft`,sellerKey,{notes:"Other rep"})).status).toBe(404);
  const updated = await call("PATCH",`sales/orders/${order?.id}/draft`,ownerKey,{
    notes:"Updated draft",lines:[{productId:product?.id,packagingId:pack?.id,packs:2}],
  });
  expect(updated.status,await updated.clone().text()).toBe(200);
  expect((await call("POST",`sales/orders/${order?.id}/discard`,ownerKey)).status).toBe(200);
  expect((await db.prepare("SELECT status FROM orders WHERE id=?").get(Number(order?.id)))?.status).toBe("CANCELLED");

  const linked = await call("GET",`records/customers/${created.id}/purge-preview`,ownerKey);
  expect(linked.status,await linked.clone().text()).toBe(200);
  expect(await linked.json()).toMatchObject({ blockers:expect.arrayContaining(["orders"]),confirmation:null });
  const disposable = await (await call("POST","customers",ownerKey,{name:"Unreferenced workflow lead"})).json();
  const path = `records/customers/${disposable.id}`;
  await expect(db.prepare("DELETE FROM activities WHERE organization_id=1 AND customer_id=?").run(disposable.id))
    .rejects.toThrow("activities is append-only");
  expect((await call("GET",`${path}/purge-preview`,sellerKey)).status).toBe(403);
  const preview = await call("GET",`${path}/purge-preview`,ownerKey);
  expect(preview.status,await preview.clone().text()).toBe(200);
  const { confirmation, blockers } = await preview.json();
  expect(blockers).toEqual([]);
  expect(typeof confirmation).toBe("string");
  expect((await call("DELETE",`${path}/purge`,ownerKey,{confirmation,reason:"Disposable test lead"})).status).toBe(403);
  const proof = mintTrust(deriveKey(`workflow-step-up:${ownerKey.id}`),ownerUser.id,ownerUser.token_version);
  const deletion = () => call("DELETE",`${path}/purge`,ownerKey,{confirmation,reason:"Disposable test lead"},{
    "x-routeflow-step-up":proof,"Idempotency-Key":"purge-workflow-fixture",
  });
  const deleted = await deletion();
  expect(deleted.status,await deleted.clone().text()).toBe(200);
  expect((await deletion()).status).toBe(200);
  expect(await db.prepare("SELECT id FROM customers WHERE id=?").get(disposable.id)).toBeUndefined();
  expect(await db.prepare("SELECT entity_type FROM deleted_rows WHERE entity_type='customers' AND entity_id=?").get(disposable.id))
    .toMatchObject({ entity_type:"customers" });
  expect(await db.prepare("SELECT op FROM audit_log WHERE table_name='customers' AND row_id=? AND op='delete'").get(disposable.id))
    .toMatchObject({ op:"delete" });

  const staged = await call("POST","proposals/contact",ownerKey,{name:"Proposed contact",source:"Test evidence"});
  expect(staged.status,await staged.clone().text()).toBe(201);
  const { proposal } = await staged.json();
  const approvalPath = `admin/integration-corrections/${proposal.id}`;
  const forbidden = await call("POST",approvalPath,ownerKey,{decision:"posted"},{"x-routeflow-step-up":proof});
  expect(forbidden.status).toBe(403);
  expect(await forbidden.json()).toMatchObject({code:"separate_approval_key_required"});
  const approverKey = (await issueIntegrationKey(ownerSession,"Approver",["approvals:decide"],30))!;
  const approverProof = mintTrust(deriveKey(`workflow-step-up:${approverKey.id}`),ownerUser.id,ownerUser.token_version);
  const accepted = await call("POST",approvalPath,approverKey,{decision:"posted"},{"x-routeflow-step-up":approverProof});
  expect(accepted.status,await accepted.clone().text()).toBe(200);
  expect(await (await call("GET",`proposals/${proposal.id}`,ownerKey)).json()).toMatchObject({
    proposal:{decision:"posted",result:{recordType:"lead"}},
  });

  process.env.ROUTEFLOW_WEBHOOK_DESTINATIONS = JSON.stringify({ test:{organizationId:1,url:"https://webhook.example.test/routeflow"} });
  try {
    const subscription = await (await call("POST","webhooks",ownerKey,{destination:"test",kinds:["lead.created"]})).json();
    expect(subscription.id).toBeTruthy();
    expect(subscription.secret).toBeUndefined();
    expect((await call("POST","customers",ownerKey,{name:"Webhook test fixture"})).status).toBe(201);
    expect(await db.prepare("SELECT count(*) AS n FROM workflow_webhook_deliveries WHERE webhook_id=?::uuid")
      .get(subscription.id)).toMatchObject({ n:1 });
    const signing = await (await call("GET",`webhooks/${subscription.id}/signing-secret`,ownerKey,undefined,{"x-routeflow-step-up":proof})).json();
    expect(signing.secret).toMatch(/^[a-f0-9]{64}$/);
  } finally {
    delete process.env.ROUTEFLOW_WEBHOOK_DESTINATIONS;
  }
});
