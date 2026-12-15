import { randomUUID } from "node:crypto";
import { tehranTodayIso } from "@/lib/jalali";
import { NextRequest } from "next/server";
import { expect, it } from "vitest";

process.env.ROUTEFLOW_DB_PATH = `mcp-${randomUUID()}`;
process.env.SESSION_SECRET = "mcp-staging-test-secret";
process.env.ROUTEFLOW_MCP_ORIGIN = "https://routeflow.test";
process.env.ROUTEFLOW_MCP_CLIENTS = JSON.stringify([{ id: "fixture", name: "Fixture client", redirectUris: ["https://client.test/callback"] }]);
const { proxy } = await import("@/proxy");
const { getDb } = await import("@/lib/db");
const { POST: mcp } = await import("@/app/api/mcp/route");
const { POST: consent } = await import("@/app/api/mcp/oauth/consent/route");
const { POST: token } = await import("@/app/api/mcp/oauth/token/route");
const { POST: ownerDecision } = await import("@/app/api/admin/integration-corrections/[id]/route");
const { POST: manageKey } = await import("@/app/api/me/api-keys/route");
const { GET: lookup } = await import("@/app/api/v1/customers/route");
const { COOKIE_NAME, createSessionToken, deriveKey } = await import("@/lib/auth");
const { mintTrust, TRUST_COOKIE } = await import("@/lib/stepUp");
const { getSessionFromCookies } = await import("@/lib/session");
const { authorizationRequest, pkceChallenge, signMcpConsent } = await import("@/lib/mcp/oauth");
const { saveHistoricalEntryPolicy } = await import("@/lib/repo/historicalEntry");

function jsonReq(path: string, method: string, headers: Record<string,string>, data?: object) {
  return new NextRequest(`https://routeflow.test${path}`, {
    method, headers: { ...headers, ...(data ? { "content-type":"application/json" } : {}) }, body: data ? JSON.stringify(data) : undefined,
  });
}
function formReq(path: string, form: URLSearchParams, headers: Record<string,string> = {}) {
  return new NextRequest(`https://routeflow.test${path}`, { method: "POST",
    headers: { ...headers, "content-type":"application/x-www-form-urlencoded" }, body: form.toString() });
}
function rpc(method: string, params: object = {}, key?: string, origin?: string) {
  return mcp(jsonReq("/api/mcp","POST",{ ...(key ? { authorization:`Bearer ${key}` } : {}), ...(origin ? { origin } : {}) },
    { jsonrpc:"2.0", id:1, method, params }));
}
async function call(name: string, args: object, key: string) {
  const response = await rpc("tools/call",{ name, arguments:args },key);
  expect(response.status).toBe(200);
  return (await response.json()).result;
}

it("authorizes an audience-bound MCP client and revalidates a receipt through the review inbox", async () => {
  const db = getDb();
  const stamp = "2025-06-01T00:00:00.000Z";
  const owner = Number((await db.prepare(`INSERT INTO users (organization_id,username,password_hash,display_name,role,created_at)
    VALUES (1,'mcp-owner','x','Owner','owner',?) RETURNING id`).get(stamp))?.id);
  const customer = Number((await db.prepare(`INSERT INTO customers (organization_id,business_name,customer_code,synced_at)
    VALUES (1,'MCP pilot shop','MCP-C',?) RETURNING id`).get(stamp))?.id);
  await db.prepare("UPDATE organizations SET integrations_enabled=true WHERE id=1").run();
  await saveHistoricalEntryPolicy(1,{ enabled:true,roles:["owner"],from:null,through:null });
  const cookieValue = createSessionToken({uid:owner,role:"owner",gid:null,oid:1,tv:0,name:"Owner"});
  const cookie = `${COOKIE_NAME}=${cookieValue}`;
  const browser = { cookie, origin:"https://routeflow.test" };
  const verifier = "mcp-fixture-code-verifier-with-more-than-43-characters";
  const redirectUri = "https://client.test/callback", resource = "https://routeflow.test/api/mcp";
  const authz = new URLSearchParams({client_id:"fixture",redirect_uri:redirectUri,resource,response_type:"code",
    code_challenge_method:"S256",code_challenge:pkceChallenge(verifier),state:"fixture-state",
    scope:"customers:read finance:reconcile history:proposals operations:read"});
  const session = await getSessionFromCookies(cookieValue);
  const parsed = authorizationRequest(authz,session!);
  authz.set("proof",signMcpConsent(session!,parsed!));
  authz.set("decision","approve");
  expect((await consent(formReq("/api/mcp/oauth/consent",authz,{...browser,origin:"https://elsewhere.test"}))).status).toBe(400);
  const approved = await consent(formReq("/api/mcp/oauth/consent",authz,browser));
  expect(approved.status).toBe(303);
  const callback = new URL(approved.headers.get("location")!);
  expect(callback.searchParams.get("state")).toBe("fixture-state");
  expect(callback.searchParams.get("error")).toBeNull();
  const code = callback.searchParams.get("code")!;
  expect(code).toHaveLength(43);
  expect(await db.prepare("SELECT client_id,role,challenge,scopes,consumed_at FROM mcp_authorization_codes").get())
    .toMatchObject({ client_id: "fixture", role: "owner", challenge: pkceChallenge(verifier), consumed_at: null });
  const exchange = new URLSearchParams({ grant_type:"authorization_code",code,code_verifier:verifier,client_id:"fixture",redirect_uri:redirectUri,resource });
  const wrong = new URLSearchParams(exchange);
  wrong.set("code_verifier",verifier+"invalid");
  expect((await token(formReq("/api/mcp/oauth/token",wrong))).status).toBe(400);
  const tokenResponse = await token(formReq("/api/mcp/oauth/token",exchange));
  expect(tokenResponse.status).toBe(200);
  const { access_token:key, refresh_token:refreshToken } = await tokenResponse.json();
  expect((await token(formReq("/api/mcp/oauth/token",exchange))).status).toBe(400);
  expect((await lookup(jsonReq("/api/v1/customers?q=MCP","GET",{authorization:`Bearer ${key}`}))).status).toBe(401);
  expect((await rpc("tools/list",{},undefined)).status).toBe(401);
  expect((await rpc("tools/list",{},key,"https://elsewhere.test")).status).toBe(403);
  expect((await (await rpc("initialize",{protocolVersion:"2025-11-25"},key)).json()).result.protocolVersion).toBe("2025-11-25");
  const listed = (await (await rpc("tools/list",{},key)).json()).result.tools.map((tool:{name:string})=>tool.name);
  expect(listed).toContain("explain_customer_balance");
  expect(listed).not.toContain("explain_commission");
  expect((await call("find_customer",{query:"MCP pilot"},key)).structuredContent.customers).toMatchObject([{id:customer}]);
  expect((await call("explain_customer_balance",{customerId:customer,asOf:"2025-06-03"},key)).structuredContent.balanceToman).toBe(0);

  const receipt = {kind:"receipt",date:"2025-06-03",source:"Bank screenshot, fixture 1",customerId:customer,
    method:"CARD_TO_CARD",reference:"mcp-receipt-1",amount:{amount:100_000,currency:"rial"}};
  expect((await call("propose_correction",{...receipt,amount:{amount:100_000}},key)).isError).toBe(true);
  const proposal = (await call("propose_correction",receipt,key)).structuredContent;
  expect(proposal.preview).toMatchObject({recorded:false});
  expect((await call("propose_correction",receipt,key)).structuredContent.id).toBe(proposal.id);
  const count = () => db.prepare("SELECT count(*) AS n FROM payments WHERE customer_id=?").get(customer);
  expect(await count()).toMatchObject({n:0});
  const decide = () => ownerDecision(jsonReq(`/api/admin/integration-corrections/${proposal.id}`,"POST",browser,{decision:"posted"}),
    {params:Promise.resolve({id:proposal.id})});
  await saveHistoricalEntryPolicy(1,{enabled:false,roles:[],from:null,through:null});
  expect((await decide()).status).toBe(409);
  await saveHistoricalEntryPolicy(1,{enabled:true,roles:["owner"],from:null,through:null});
  const posted = await Promise.all([decide(),decide()]);
  expect(posted.map(r=>r.status)).toEqual([200,200]);
  const reviews = await Promise.all(posted.map(r=>r.json()));
  expect(reviews[0]).toEqual(reviews[1]);
  expect(await count()).toMatchObject({n:1});
  expect((await call("explain_customer_balance",{customerId:customer,asOf:"2025-06-03",
    comparison:{amount:0,currency:"toman",source:"Worksheet control"}},key)).structuredContent)
    .toMatchObject({balanceToman:-10_000,differenceToman:-10_000,movementCount:1});

  const product = Number((await db.prepare(`INSERT INTO products (organization_id,name,sku,created_at,updated_at)
    VALUES (1,'Staging butter','MCP-P',?,?) RETURNING id`).get(stamp,stamp))?.id);
  const facility = Number((await db.prepare(`INSERT INTO facilities (organization_id,name,slug,kind,created_at,updated_at)
    VALUES (1,'Warehouse','mcp-stock','warehouse',?,?) RETURNING id`).get(stamp,stamp))?.id);
  const draft = (await call("propose_correction",{kind:"stock",date:"2025-06-03",source:"Physical count sheet",
    movement:"count",quantity:15,productId:product,facilityId:facility},key)).structuredContent;
  expect(draft.preview.movements).toMatchObject([{base_qty:15,kind:"COUNT"}]);
  const stockCount = () => db.prepare("SELECT count(*) AS n FROM stock_movements WHERE facility_id=?").get(facility);
  expect(await stockCount()).toMatchObject({n:0});
  await db.prepare(`INSERT INTO stock_movements (organization_id,facility_id,product_id,base_qty,kind,occurred_at,created_at)
    VALUES (1,?,?,5,'ADJUSTMENT',?,?)`).run(facility,product,stamp,stamp);
  const decideStock = (decision: string) => ownerDecision(jsonReq(`/api/admin/integration-corrections/${draft.id}`,"POST",browser,{decision}),
    {params:Promise.resolve({id:draft.id})});
  expect((await decideStock("posted")).status).toBe(409);
  expect(await stockCount()).toMatchObject({n:1});
  expect((await decideStock("dismissed")).status).toBe(200);
  expect((await call("trace_stock",{productId:product,asOf:"2025-06-03"},key)).structuredContent.balances)
    .toMatchObject([{facility_id:facility,units:5}]);
  await exerciseDraftApprovals({ customer, product, key, browser, stamp });

  const currency = (await call("propose_correction",{kind:"review_question",subject:"currency",date:"2025-06-03",
    source:"Sales workbook",sourceKey:"sales-workbook-1",question:"Which currency is used in this workbook?"},key)).structuredContent;
  const answer = await ownerDecision(jsonReq(`/api/admin/integration-corrections/${currency.id}`,"POST",browser,{decision:"posted",answer:"rial"}),
    {params:Promise.resolve({id:currency.id})});
  expect(answer.status).toBe(200);
  expect((await call("confirmed_source_currency",{sourceKey:"sales-workbook-1"},key)).structuredContent)
    .toMatchObject({confirmed:{currency:"rial",source:"Sales workbook"}});

  const refresh = new URLSearchParams({grant_type:"refresh_token",client_id:"fixture",resource,refresh_token:refreshToken});
  const renew = () => token(formReq("/api/mcp/oauth/token",refresh));
  const renewals = await Promise.all([renew(),renew()]);
  expect(renewals.map(r => r.status).sort()).toEqual([200,400]);
  const renewed = await renewals.find(r => r.ok)!.json();
  expect(renewed.refresh_token).not.toBe(refreshToken);
  expect((await rpc("tools/list",{},key)).status).toBe(401);
  expect((await rpc("tools/list",{},renewed.access_token)).status).toBe(200);

  const row = await db.prepare("SELECT id FROM integration_keys WHERE organization_id=1 AND mcp_resource IS NOT NULL").get();
  expect((await manageKey(jsonReq("/api/me/api-keys","POST",browser,{action:"revoke",id:row?.id}))).status).toBe(200);
  expect((await rpc("tools/list",{},renewed.access_token)).status).toBe(401);
  refresh.set("refresh_token",renewed.refresh_token);
  expect((await renew()).status).toBe(400);

  try {
    process.env.ROUTEFLOW_MCP_COMPANY_SIGN_IN = "1";
    process.env.MAIN_HOST = "admin.routeflow.test";
    const gatewayRequest = (path:string) => new NextRequest(`https://routeflow.test${path}`,{headers:{host:"routeflow.test"}});
    expect(proxy(gatewayRequest("/mcp/authorize")).status).toBe(200);
    expect(proxy(gatewayRequest("/login")).status).toBe(404);
    const tenant = new NextRequest(`https://company.routeflow.test/mcp/authorize?${authz}`,{headers:{host:"company.routeflow.test"}});
    expect(new URL(proxy(tenant).headers.get("location")!).searchParams.get("next")).toContain("client_id=fixture");
    await db.prepare("INSERT INTO company_domains (organization_id,hostname,status,created_at) VALUES (1,'company.routeflow.test','active',?)").run(stamp);
    const tenantConsent = (host:string) => consent(formReq("/api/mcp/oauth/consent",authz,{cookie,host,origin:`https://${host}`}));
    expect((await tenantConsent("admin.routeflow.test")).status).toBe(403);
    expect((await tenantConsent("company.routeflow.test")).status).toBe(303);
    const navigation = await consent(formReq("/api/mcp/oauth/consent",authz,{
      cookie,host:"company.routeflow.test",origin:"https://company.routeflow.test",accept:"application/json",
    }));
    expect(navigation.status).toBe(200);
    expect(new URL((await navigation.json()).redirectTo).searchParams.get("code")).toHaveLength(43);
    const browserNavigation = await consent(formReq("/api/mcp/oauth/consent",authz,{
      cookie,host:"company.routeflow.test",origin:"https://company.routeflow.test",accept:"text/html,application/xhtml+xml",
    }));
    expect(browserNavigation.status).toBe(200);
    expect(await browserNavigation.text()).toMatch(/href="https:\/\/client.test\/callback\?state=fixture-state&amp;code=/);
  } finally {
    delete process.env.ROUTEFLOW_MCP_COMPANY_SIGN_IN;
    delete process.env.MAIN_HOST;
  }
});


async function exerciseDraftApprovals({ customer, product, key, browser, stamp }: {
  customer: number; product: number; key: string; browser: Record<string,string>; stamp: string;
}) {
  const db = getDb();
  const approve = (id: string, headers = browser) => ownerDecision(
    jsonReq(`/api/admin/integration-corrections/${id}`,"POST",headers,{decision:"posted"}),
    {params:Promise.resolve({id})});
  const approveTwice = async (id: string) => {
    const responses = await Promise.all([approve(id),approve(id)]);
    const bodies = await Promise.all(responses.map(response => response.json()));
    expect(responses.map(response => response.status), JSON.stringify(bodies)).toEqual([200,200]);
    expect(bodies[0]).toEqual(bodies[1]);
    return bodies[0].review.result;
  };

  const contact = (await call("draft_contact",{name:"New staging contact",phone:"09120000019",address:"Test address",source:"Evidence message"},key)).structuredContent;
  expect(contact.payload).toMatchObject({subject:"new_contact",draft:{name:"New staging contact",duplicates:[]}});
  const leads = () => db.prepare("SELECT customer_code,address,lifecycle,next_task_id FROM customers WHERE business_name='New staging contact'").all();
  expect(await leads()).toEqual([]);
  expect((await approve(contact.id,{authorization:`Bearer ${key}`})).status).toBe(401);
  expect(await approveTwice(contact.id)).toMatchObject({recordType:"lead"});
  expect(await leads()).toEqual([{customer_code:expect.stringMatching(/^CRM-/),address:"Test address",lifecycle:"lead",next_task_id:null}]);
  const duplicate = (await call("draft_contact",{name:"Different draft",phone:"09120000019",source:"Later reference"},key)).structuredContent;
  expect((await approve(duplicate.id)).status).toBe(409);

  const on = tehranTodayIso();
  const packaging = Number((await db.prepare(`INSERT INTO packagings (product_id,name,qty_per_pack,created_at)
    VALUES (?,'Box',1,?) RETURNING id`).get(product,stamp))?.id);
  const price = Number((await db.prepare(`INSERT INTO product_prices (product_id,packaging_id,price_toman,valid_from,created_at)
    VALUES (?,?,500000,?,?) RETURNING id`).get(product,packaging,on,stamp))?.id);
  expect((await call("find_products",{query:"MCP-P",on},key)).structuredContent.products).toMatchObject([{id:product,packagings:[{id:packaging,basePriceToman:500_000}]}]);
  const orderInput = {customerId:customer,on,source:"Order conversation",lines:[{productId:product,packagingId:packaging,packs:2}]};
  const orderDraft = (await call("draft_order",orderInput,key)).structuredContent;
  expect(orderDraft.payload.draft.lines).toMatchObject([{unitPriceToman:500_000}]);
  const orders = () => db.prepare("SELECT id,status FROM orders WHERE customer_id=?").all(customer);
  expect(await orders()).toEqual([]);
  await db.prepare("UPDATE product_prices SET price_toman=600000 WHERE id=?").run(price);
  expect((await approve(orderDraft.id)).status).toBe(409);
  expect(await orders()).toEqual([]);
  const salesperson = Number((await db.prepare(`INSERT INTO users (organization_id,username,password_hash,display_name,role,created_at)
    VALUES (1,'mcp-rep','x','Sales rep','phone_sales',?) RETURNING id`).get(stamp))?.id);
  await db.prepare("UPDATE customers SET owner_user_id=? WHERE id=?").run(salesperson,customer);
  const repCookie = createSessionToken({uid:salesperson,role:"phone_sales",gid:null,oid:1,tv:0,name:"Sales rep"});
  const repTrust = mintTrust(deriveKey("step-up-trust"), salesperson, 0);
  const repHeaders = {...browser,cookie:`${COOKIE_NAME}=${repCookie}; ${TRUST_COOKIE}=${repTrust}`};
  const keyResponse = await manageKey(jsonReq("/api/me/api-keys","POST",repHeaders,
    {action:"issue",name:"Staff connector",scopes:["drafts:sales","orders:read"],expiresInDays:60}));
  expect(keyResponse.status).toBe(201);
  const { key:repKey } = await keyResponse.json();
  const available = (await (await rpc("tools/list",{},repKey)).json()).result.tools.map((tool:{name:string})=>tool.name);
  expect(available).toContain("draft_order");
  expect(available).not.toContain("draft_purchase");
  expect((await call("get_my_profile",{},repKey)).structuredContent).toMatchObject({userId:salesperson,companyId:1,role:"phone_sales"});
  expect((await call("sales_draft_status",{proposalId:orderDraft.id},repKey)).isError).toBe(true);
  const fresh = (await call("draft_order",orderInput,repKey)).structuredContent;
  expect(fresh.id).not.toBe(orderDraft.id);
  const order = await approveTwice(fresh.id);
  expect(order).toMatchObject({recordType:"order",status:"DRAFT"});
  expect(await orders()).toEqual([{id:order.ids[0],status:"DRAFT"}]);
  expect((await call("recent_orders",{customerId:customer},repKey)).structuredContent.orders).toMatchObject([{id:order.ids[0],status:"DRAFT"}]);
  expect((await call("sales_draft_status",{proposalId:fresh.id},repKey)).structuredContent).toMatchObject({decision:"posted",result:{ids:order.ids}});
  expect(await db.prepare("SELECT unit_price_toman FROM order_lines WHERE order_id=?").get(order.ids[0]))
    .toMatchObject({unit_price_toman:600_000});

  const supplier = Number((await db.prepare(`INSERT INTO suppliers (organization_id,name,created_at)
    VALUES (1,'Fixture supplier',?) RETURNING id`).get(stamp))?.id);
  const purchaseInput = {supplierId:supplier,on,invoiceReference:"MCP-PO-1",source:"Supplier invoice",lines:[
    {productId:product,quantity:3,unitCost:{amount:500_000,currency:"rial"}},
  ]};
  const purchaseDraft = (await call("draft_purchase",purchaseInput,key)).structuredContent;
  expect(purchaseDraft.payload.draft).toMatchObject({invoiceReference:"MCP-PO-1",totalToman:150_000});
  const purchases = () => db.prepare("SELECT id FROM purchases WHERE supplier_id=?").all(supplier);
  expect(await purchases()).toEqual([]);
  const purchase = await approveTwice(purchaseDraft.id);
  expect(purchase).toMatchObject({recordType:"purchase"});
  expect(await db.prepare("SELECT count(*) AS n FROM journals WHERE source_type='PURCHASE' AND source_id=?").get(purchase.ids[0])).toMatchObject({n:1});
  expect(await purchases()).toEqual([{id:purchase.ids[0]}]);
  expect(await db.prepare("SELECT base_qty FROM stock_movements WHERE product_id=? AND kind='PURCHASE_IN'").all(product))
    .toEqual([{base_qty:3}]);
  const sameInvoice = (await call("draft_purchase",{...purchaseInput,source:"Forwarded copy of invoice"},key)).structuredContent;
  expect((await approve(sameInvoice.id)).status).toBe(409);
  expect(await purchases()).toEqual([{id:purchase.ids[0]}]);
}
