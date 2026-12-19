import { launchIntegrationPrepare,launchIntegrationRead } from "@/lib/repo/launchIntegration";
import { MCP_SCOPES, type IntegrationScope } from "@/lib/integrationScopes";
import { isIntegrationKeyId } from "@/lib/integrationHttp";
import { parseHistoricalSale } from "@/lib/historicalSale";
import { draftContact, draftOrder, draftPurchase } from "@/lib/repo/mcpDrafts";
import { timelineFor } from "@/lib/repo/crm/profile";
import { recordHistoricalNote } from "@/lib/repo/crm/historicalNote";
import { previewSaleBatchForApproval } from "@/lib/repo/historicalSaleBatchApprovals";
import { confirmedSourceCurrency, correctionStatus, ownSalesDraftStatus, salesBatchStatus, stageCorrection } from "@/lib/repo/integrationCorrections";
import {
  customerReconciliation, findMcpCustomers, findMcpProducts, findMcpSuppliers, recentMcpOrders, historicalStaffFor, historicalSupplierQuotes,
  mcpCommission, mcpExceptions, mcpFollowUps, mcpPriceOnDay, orderEvidence, receiptAllocationContext, traceMcpStock,
} from "@/lib/repo/mcpReads";
import type { Session } from "@/lib/session";
import { tehranTodayIso } from "@/lib/jalali";
import { CORRECTION_KINDS, parseCorrection } from "./corrections";
import { day, id, object, text, toman, ToolInputError } from "./inputs";

type Schema = Record<string, unknown>;
type Args = Record<string, unknown>;
type Run = (session: Session, input: Args, credentialId: string) => Promise<unknown>;
type Tool = {
  scopes: readonly IntegrationScope[];
  description: string;
  inputSchema: Schema;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; openWorldHint: boolean };
  run: Run;
};

const str = { type: "string" };
const date = { type: "string", format: "date", description: "Gregorian business date in Tehran, YYYY-MM-DD." };
const integer = { type: "integer", minimum: 1 };
const uuid = { type: "string", format: "uuid" };
const currency = { type: "object", required: ["amount", "currency"], properties: {
  amount: { type: "integer" }, currency: { enum: ["rial", "toman"] },
}, additionalProperties: false };
const allocation = { type: "array", maxItems: 25, items: { type: "object",
  properties: { orderId: { type: ["integer", "null"] }, amountToman: integer }, required: ["orderId", "amountToman"],
} };
const saleLine = { type: "object", required: ["productId", "packagingId", "packs", "unitsPerPack", "kgPerUnit", "priceToman", "costToman"],
  properties: { productId: integer, packagingId: integer, batchId: { type: ["integer", "null"] },
    packs: { type: "number" }, deliveredPacks: { type: "number" }, unitsPerPack: { type: "number" },
    kgPerUnit: { type: "number" }, priceToman: { type: "integer" }, costToman: { type: ["integer", "null"] },
  },
};
const sale = { type: "object", required: ["customerId", "facilityId", "salespersonId", "driverId", "orderDate", "deliveryDate", "source", "invoiceReference", "lines", "discountToman", "payment"],
  properties: { customerId: integer, facilityId: integer, salespersonId: { type: ["integer", "null"] }, driverId: { type: ["integer", "null"] },
    orderDate: date, deliveryDate: date, source: str, invoiceReference: str, lines: { type: "array", items: saleLine, maxItems: 50 },
    discountToman: { type: "integer", minimum: 0 }, taxToman: { type: "integer", minimum: 0 },
    payment: { type: ["object", "null"], properties: { date, amountToman: integer, method: { enum: ["CASH", "CARD_TO_CARD"] }, reference: str },
      required: ["date", "amountToman", "method", "reference"] },
  },
};
function tool(scope: IntegrationScope | readonly IntegrationScope[], description: string, properties: Record<string, Schema>, required: string[], run: Run, readOnly = true): Tool {
  return { scopes: typeof scope === "string" ? [scope] : scope, description, inputSchema: { type: "object", properties, required, additionalProperties: false },
    annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false }, run };
}

const salesDraftScopes = ["drafts:sales", "history:proposals"] as const;
const launchMoney = { enum: ["rial", "toman"] };
const toolAmount = { type: "number" };
const tools: Record<string, Tool> = {
  launch_status: tool("launch:read", "Read the launch setup and discrepancies, with optional daily and weekly live figures.",
    { day:date }, [], (session,args) => launchIntegrationRead(session,args.day)),
  stage_opening_entry: tool("launch:prepare", "Stage a verified net customer balance or physical count for owner approval.",
    { setupId:uuid,id:uuid,kind:{ enum:["unknown","settled","debt","credit","stock"] },customerId:integer,facilityId:integer,
      productId:integer,method:{ enum:["units","kg","packages"] },packagingId:integer,amount:toolAmount,currency:launchMoney,
      countedAt:{ type:"string",format:"date-time" },note:str },
    ["setupId","id","kind"], (session,args) => launchIntegrationPrepare(session,{ ...args,action:"opening" }),false),
  record_launch_comparison: tool("launch:prepare", "Record a confirmed parallel-book figure or physical stock count without changing live transactions.",
    { id:uuid,day:date,metric:{ enum:["sales","receipts","deliveries","stock"] },period:{ enum:["day","week"] },amount:toolAmount,
      currency:launchMoney,source:str,facilityId:integer,productId:integer,countedAt:{ type:"string",format:"date-time" } },
    ["id","day","metric","amount","source"], (session,args) => launchIntegrationPrepare(session,{ ...args,action:"comparison" }),false),
  stage_launch_history: tool("launch:prepare", "Stage pre-cutover invoices, receipts, credits or stock movements for review in the separate history workspace.",
    { id:uuid,day:date,kind:{ enum:["invoice","receipt","credit","stock"] },amount:toolAmount,currency:launchMoney,
      customerId:integer,facilityId:integer,productId:integer,reference:str,evidence:str },
    ["id","day","kind","amount","reference","evidence"], (session,args) => launchIntegrationPrepare(session,{ ...args,action:"history" }),false),
  get_my_profile: tool(MCP_SCOPES, "Verify which RouteFlow staff account and company this connection is using.",
    {}, [], async s => ({ userId:s.user.id, name:s.user.display_name, role:s.role, companyId:s.organizationId })),
  find_products: tool(["drafts:sales", "operations:read", "history:proposals"], "Find active products and packaging by name or SKU, with the catalogue price on a date. Order drafts calculate quantity-dependent pricing.",
    { query:str, on:date }, [], (s,a) => findMcpProducts(s,a.query === undefined ? "" : text(a.query,"product query",100),a.on === undefined ? tehranTodayIso() : day(a.on))),
  find_suppliers: tool(["operations:read", "history:proposals"], "Find active suppliers by name before drafting a purchase.",
    { query:str }, [], (s,a) => findMcpSuppliers(s,a.query === undefined ? "" : text(a.query,"supplier query",100))),
  recent_orders: tool("orders:read", "List up to 20 recent visible orders, optionally for one customer.",
    { customerId:integer }, [], (s,a) => recentMcpOrders(s,a.customerId === undefined ? undefined : id(a.customerId,"customer ID"))),
  sales_draft_status: tool(salesDraftScopes, "Read the decision and resulting IDs for a contact or order draft you submitted.",
    { proposalId:uuid }, ["proposalId"], async (s,a) => {
      if (!isIntegrationKeyId(a.proposalId)) throw new ToolInputError("Invalid proposal ID.");
      const result = await ownSalesDraftStatus(s,a.proposalId);
      if (!result) throw new ToolInputError("Proposal not found.");
      return result;
    }),

  find_customer: tool("customers:read", "Find visible RouteFlow customers by name, phone, area or address. Use returned application IDs.", { query: str }, ["query"],
    (s, a) => findMcpCustomers(s, text(a.query, "query", 100))),
  customer_notes: tool("customers:read", "Read dated CRM activities for a visible customer.", { customerId: integer, before: str }, ["customerId"],
    async (s, a) => {
      const result = await timelineFor(s, id(a.customerId, "customer ID"), { kind: "activity", before: a.before === undefined ? undefined : text(a.before, "cursor", 500) });
      if (!result) throw new ToolInputError("Customer not found.");
      return result;
    }),
  follow_up_candidates: tool("customers:read", "List visible lapsed customers with their last order and recent activity.", { asOf: date }, [],
    (s, a) => mcpFollowUps(s, a.asOf === undefined ? tehranTodayIso() : day(a.asOf))),
  explain_order: tool("orders:read", "Trace a visible order to its lines, deliveries, historical returns and refunds.", { orderId: integer }, ["orderId"],
    (s, a) => orderEvidence(s, id(a.orderId, "order ID"))),
  explain_customer_balance: tool("finance:reconcile", "Compare posted receivable journal entries through the end of the Tehran business day with an optional evidenced balance. Positive means the customer owes money.",
    { customerId: integer, asOf: date, comparison: { type: "object", required: ["amount", "currency", "source"],
      properties: { ...currency.properties, source: str } } }, ["customerId", "asOf"],
    (s, a) => customerReconciliation(s, id(a.customerId, "customer ID"), day(a.asOf), a.comparison === undefined ? undefined :
      { ...toman(a.comparison, "comparison balance"), source: text(object(a.comparison).source, "comparison source", 500) })),
  match_receipt: tool("finance:reconcile", "Find a customer's delivered orders, outstanding amounts, and an optional receipt's current allocation. No write.",
    { customerId: integer, paymentId: integer }, ["customerId"],
    (s, a) => receiptAllocationContext(s, id(a.customerId, "customer ID"), a.paymentId === undefined ? undefined : id(a.paymentId, "payment ID"))),
  trace_stock: tool("operations:read", "Trace historical stock by product, warehouse and optional batch. Returns quantities and recent movements.",
    { productId: integer, asOf: date, facilityId: integer, batchId: integer }, ["productId", "asOf"],
    (s, a) => traceMcpStock(s, id(a.productId, "product ID"), day(a.asOf), a.facilityId === undefined ? undefined : id(a.facilityId, "facility ID"),
      a.batchId === undefined ? undefined : id(a.batchId, "batch ID"))),
  price_on_date: tool("operations:read", "Find the catalogue price in effect on a given date and identify the packaging used for this lookup.",
    { productId: integer, packagingId: integer, on: date }, ["productId", "packagingId", "on"],
    (s, a) => mcpPriceOnDay(s, id(a.productId, "product ID"), id(a.packagingId, "packaging ID"), day(a.on))),
  supplier_quotes: tool("operations:read", "Read dated supplier quote evidence.", { supplierId: integer }, ["supplierId"],
    async (s, a) => ({ quotes: (await historicalSupplierQuotes(s.organizationId, id(a.supplierId, "supplier ID"))).slice(0, 30) })),
  explain_commission: tool("payroll:read", "Explain the salesperson accrual and historical driver accrual for an order and the relevant payroll periods.",
    { orderId: integer }, ["orderId"], (s, a) => mcpCommission(s, id(a.orderId, "order ID"))),
  staff_history: tool("payroll:read", "Read dated assignment evidence for a worker in the company.", { userId: integer }, ["userId"],
    async (s, a) => ({ assignments: (await historicalStaffFor(s, id(a.userId, "worker ID"))).slice(0, 30) })),
  finance_exceptions: tool("finance:reconcile", "Show due cheques, unapplied receipts, and stock batches expiring within 14 days.",
    {}, [], (s) => mcpExceptions(s)),
  record_historical_note: tool("history:notes", "Save an evidenced historical customer note. Reuse requestId for retries of the identical note.",
    { customerId: integer, date, dateBasis: { enum: ["observed", "occurred"] }, note: str, source: str, requestId: uuid },
    ["customerId", "date", "dateBasis", "note", "source", "requestId"], async (s, a, key) =>
      ({ activityId: await recordHistoricalNote(s, id(a.customerId, "customer ID"), a, key) }), false),
  preview_historical_sales: tool("history:sales-preview", "Validate an archived batch and save it for owner approval. Money fields are whole toman. No order is posted.",
    { sales: { type: "array", minItems: 1, maxItems: 25, items: sale } }, ["sales"], async (s, a, key) => {
      if (!Array.isArray(a.sales) || !a.sales.length || a.sales.length > 25) throw new ToolInputError("Provide one to 25 historical sales.");
      const sales = a.sales.map(value => {
        const parsed = parseHistoricalSale(value);
        if (!parsed) throw new ToolInputError("Invalid historical sale.");
        return parsed;
      });
      return previewSaleBatchForApproval(s, key, sales);
    }, false),
  sales_batch_status: tool("history:sales-preview", "Read a saved historical sales preview and any posted order IDs.", { batchId: uuid }, ["batchId"],
    async (s, a) => {
      if (!isIntegrationKeyId(a.batchId)) throw new ToolInputError("Invalid batch ID.");
      const batch = await salesBatchStatus(s.organizationId, a.batchId);
      if (!batch) throw new ToolInputError("Batch not found.");
      return batch;
    }),
  draft_contact: tool(salesDraftScopes, "Prepare a contact for owner approval. RouteFlow checks possible duplicates and creates a lead with a generated ID on approval.",
    { name: str, phone: str, address: str, lat: { type: "number" }, lng: { type: "number" }, source: str },
    ["name", "source"], (s, a, key) => draftContact(s, key, a), false),
  draft_order: tool(salesDraftScopes, "Prepare an order for owner approval using catalogue prices for the selected date. Approval creates an ordinary draft order.",
    { customerId: integer, on: date, source: str, lines: { type: "array", items: { type: "object",
      required: ["productId", "packagingId", "packs"], properties: { productId: integer, packagingId: integer, packs: { type: "number" } },
    } } }, ["customerId", "on", "source", "lines"], (s, a, key) => draftOrder(s, key, a), false),
  draft_purchase: tool("history:proposals", "Prepare a purchase for owner approval using confirmed currency and dated supplier evidence. Include the supplier invoice reference when available to help prevent duplicates.",
    { supplierId: integer, on: date, source: str, invoiceReference: str, lines: { type: "array", items: { type: "object",
      required: ["productId", "quantity", "unitCost"], properties: { productId: integer, quantity: { type: "number" }, unitCost: currency },
    } } }, ["supplierId", "on", "source", "lines"], (s, a, key) => draftPurchase(s, key, a), false),
  propose_correction: tool("history:proposals",
    "Preview an evidenced historical receipt, allocation, return, refund, stock movement or commission rate for owner approval. For an uncertain currency or match, submit a review_question. No correction is posted.",
    { kind: { enum: CORRECTION_KINDS }, date, source: str, customerId: integer, paymentId: integer, orderId: integer,
      amount: currency, method: { enum: ["CASH", "POS", "CARD_TO_CARD"] }, reference: str, allocations: allocation,
      selection: { type: "object", required: ["lines", "credit", "tax"], properties: {
        lines: { type: "array", items: { type: "object", required: ["lineId", "packs"], properties: { lineId: integer, packs: { type: "number" } } } },
        credit: currency, tax: currency,
      } },
      productId: integer, facilityId: integer, batchId: { type: ["integer", "null"] }, destinationId: integer,
      quantity: { type: "number" }, movement: { enum: ["adjustment", "count", "sample", "writeoff", "transfer"] },
      assignment: { enum: ["employment", "role", "group", "territory", "leave"] }, through: { type: ["string", "null"], format: "date" }, detail: str,
      userId: integer, rate: currency, worker: { enum: ["salesperson", "driver"] },
      subject: { enum: ["currency", "customer_match", "duplicate", "missing_evidence"] }, question: str, sourceKey: str,
    }, ["kind", "date", "source"], (s, a, key) => stageCorrection(s, key, parseCorrection(a)), false),
  confirmed_source_currency: tool("history:proposals", "Look up the owner's confirmed rial or toman decision for a stable source or workbook reference.",
    { sourceKey: str }, ["sourceKey"], (s, a) => confirmedSourceCurrency(s.organizationId,text(a.sourceKey,"stable workbook reference"))),
  correction_status: tool("history:proposals", "Read the decision, owner answer or posted IDs for an integration proposal.", { proposalId: uuid }, ["proposalId"],
    async (s, a) => {
      if (!isIntegrationKeyId(a.proposalId)) throw new ToolInputError("Invalid proposal ID.");
      const result = await correctionStatus(s.organizationId, a.proposalId);
      if (!result) throw new ToolInputError("Proposal not found.");
      return result;
    }),
};

export function availableMcpTools(scopes: IntegrationScope[]) {
  return Object.entries(tools).filter(([, tool]) => tool.scopes.some(scope => scopes.includes(scope))).map(([name, item]) => ({
    name, description: item.description, inputSchema: item.inputSchema, annotations: item.annotations,
  }));
}

export function mcpTool(name: unknown, scopes: IntegrationScope[]) {
  if (typeof name !== "string" || !Object.hasOwn(tools, name)) return null;
  return tools[name].scopes.some(scope => scopes.includes(scope)) ? tools[name] : null;
}
