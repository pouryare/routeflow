import type { NextRequest } from "next/server";
import { PERMANENT_DELETE_SCOPE, type IntegrationScope } from "@/lib/integrationScopes";

type Verb = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
type Handler = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
type Entry = { verb: Verb; scope: IntegrationScope; pattern: string[]; run: Handler };

const entries: Entry[] = [];

// Explicit allowlist. Methods and credential scopes are fixed here, independently of the request.
function expose<T>(path: string, load: () => Promise<T>, scopes: Partial<Record<Extract<keyof T, Verb>, IntegrationScope>>) {
  for (const [method, scope] of Object.entries(scopes)) {
    const verb = method as Verb;
    const run: Handler = async (request, context) => {
      const handlerModule = await load();
      // Next provides per-route named params; this registry constructs the same shape after matching.
      return (handlerModule[verb as keyof T] as unknown as Handler)(request, context);
    };
    entries.push({ verb, scope: scope as IntegrationScope, pattern: path.split("/"), run });
  }
}

expose("launch/prepare", () => import("@/app/api/launch/prepare/route"), { GET: "launch:read", POST: "launch:prepare" });

expose("crm/businesses", () => import("@/app/api/crm/businesses/route"), { GET: "customers:read", POST: "customers:write" });
expose("crm/businesses/[id]", () => import("@/app/api/crm/businesses/[id]/route"), { GET: "customers:read", PATCH: "customers:write" });
expose("crm/businesses/[id]/timeline", () => import("@/app/api/crm/businesses/[id]/timeline/route"), { GET: "customers:read", POST: "customers:write" });
expose("crm/businesses/[id]/contacts", () => import("@/app/api/crm/businesses/[id]/contacts/route"), { GET: "customers:read", POST: "customers:write" });
expose("crm/businesses/[id]/contacts/[contactId]", () => import("@/app/api/crm/businesses/[id]/contacts/[contactId]/route"), { PATCH: "customers:write" });
expose("crm/businesses/[id]/snapshot", () => import("@/app/api/crm/businesses/[id]/snapshot/route"), { GET: "customers:read" });
expose("crm/businesses/[id]/claim", () => import("@/app/api/crm/businesses/[id]/claim/route"), { POST: "customers:write" });
expose("customers/[id]/lifecycle", () => import("@/app/api/customers/[id]/lifecycle/route"), { PATCH: "customers:write" });
expose("crm/businesses/duplicates", () => import("@/app/api/crm/businesses/duplicates/route"), { GET: "customers:read", POST: "customers:write" });
expose("crm/businesses/dedupe", () => import("@/app/api/crm/businesses/dedupe/route"), { GET: "customers:read" });
expose("crm/businesses/[id]/verify", () => import("@/app/api/crm/businesses/[id]/verify/route"), { POST: "customers:write" });
expose("crm/reassign-request", () => import("@/app/api/crm/reassign-request/route"), { POST: "customers:write" });
expose("crm/businesses/[id]/flow", () => import("@/app/api/crm/businesses/[id]/flow/route"), { POST: "customers:write" });
expose("tasks", () => import("@/app/api/tasks/route"), { GET: "customers:write", POST: "customers:write" });
expose("tasks/[id]", () => import("@/app/api/tasks/[id]/route"), { PATCH: "customers:write" });
expose("reminders", () => import("@/app/api/reminders/route"), { GET: "customers:write", POST: "customers:write" });
expose("reminders/[id]", () => import("@/app/api/reminders/[id]/route"), { PATCH: "customers:write" });
expose("visit-plans", () => import("@/app/api/visit-plans/route"), { GET: "customers:write", POST: "customers:write" });
expose("visit-plans/[id]", () => import("@/app/api/visit-plans/[id]/route"), { PATCH: "customers:write" });
expose("sales/orders", () => import("@/app/api/sales/orders/route"), { GET: "orders:read", POST: "orders:write" });
expose("sales/orders/[id]", () => import("@/app/api/sales/orders/[id]/route"), { GET: "orders:read", PATCH: "orders:write" });
expose("sales/orders/[id]/detail", () => import("@/app/api/sales/orders/[id]/detail/route"), { PATCH: "orders:write" });
expose("payments/[id]", () => import("@/app/api/payments/[id]/route"), { GET: "finance:write", POST: "finance:write" });
expose("sales/orders/[id]/events", () => import("@/app/api/sales/orders/[id]/events/route"), { GET: "orders:read" });
expose("sales/orders/[id]/transition", () => import("@/app/api/sales/orders/[id]/transition/route"), { POST: "orders:write" });
expose("sales/orders/day-load", () => import("@/app/api/sales/orders/day-load/route"), { GET: "orders:read" });
expose("sales/customers/[id]/summary", () => import("@/app/api/sales/customers/[id]/summary/route"), { GET: "orders:read" });
expose("sales/reason-codes", () => import("@/app/api/sales/reason-codes/route"), { GET: "orders:write" });
expose("sales/discounts/[id]/decide", () => import("@/app/api/sales/discounts/[id]/decide/route"), { POST: "approvals:decide" });
expose("sales/credit-approvals", () => import("@/app/api/sales/credit-approvals/route"), { GET: "approvals:decide" });
expose("sales/credit-approvals/[id]/decide", () => import("@/app/api/sales/credit-approvals/[id]/decide/route"), { POST: "approvals:decide" });
expose("sales/order-transfers", () => import("@/app/api/sales/order-transfers/route"), { POST: "approvals:decide" });
expose("sales/deliveries", () => import("@/app/api/sales/deliveries/route"), { GET: "delivery:manage" });
expose("sales/deliveries/[id]/complete", () => import("@/app/api/sales/deliveries/[id]/complete/route"), { POST: "delivery:manage" });
expose("sales/deliveries/[id]/retry", () => import("@/app/api/sales/deliveries/[id]/retry/route"), { POST: "delivery:manage" });
expose("sales/runs", () => import("@/app/api/sales/runs/route"), { GET: "delivery:manage", POST: "delivery:manage" });
expose("sales/runs/[id]/freeze", () => import("@/app/api/sales/runs/[id]/freeze/route"), { POST: "delivery:manage" });
expose("sales/runs/[id]/stops", () => import("@/app/api/sales/runs/[id]/stops/route"), { POST: "delivery:manage" });
expose("sales/runs/commit-plan", () => import("@/app/api/sales/runs/commit-plan/route"), { POST: "delivery:manage" });
expose("sales/routing/plan", () => import("@/app/api/sales/routing/plan/route"), { POST: "delivery:manage" });
expose("sales/routing/commit", () => import("@/app/api/sales/routing/commit/route"), { POST: "delivery:manage" });
expose("sales/route-templates", () => import("@/app/api/sales/route-templates/route"), { GET: "delivery:manage", POST: "delivery:manage" });
expose("runs/drafts/commit", () => import("@/app/api/runs/drafts/commit/route"), { POST: "delivery:manage" });
expose("runs/drafts/move", () => import("@/app/api/runs/drafts/move/route"), { POST: "delivery:manage" });
expose("sales/van-load", () => import("@/app/api/sales/van-load/route"), { POST: "delivery:manage" });
expose("sales/vehicles", () => import("@/app/api/sales/vehicles/route"), { GET: "delivery:manage", POST: "delivery:manage" });
expose("sales/vans", () => import("@/app/api/sales/vans/route"), { GET: "delivery:manage" });
expose("sales/pickups", () => import("@/app/api/sales/pickups/route"), { POST: "delivery:manage" });
expose("sales/products", () => import("@/app/api/sales/products/route"), { GET: "catalogue:write", POST: "catalogue:write" });
expose("sales/products/[id]/vat", () => import("@/app/api/sales/products/[id]/vat/route"), { PATCH: "catalogue:write" });
expose("sales/products/[id]/info", () => import("@/app/api/sales/products/[id]/info/route"), { PATCH: "catalogue:write" });
expose("sales/packagings", () => import("@/app/api/sales/packagings/route"), { POST: "catalogue:write" });
expose("sales/prices", () => import("@/app/api/sales/prices/route"), { POST: "catalogue:write" });
expose("sales/price-bases", () => import("@/app/api/sales/price-bases/route"), { GET: "catalogue:write", POST: "catalogue:write" });
expose("sales/costs", () => import("@/app/api/sales/costs/route"), { POST: "catalogue:write" });
expose("sales/purchases", () => import("@/app/api/sales/purchases/route"), { POST: "inventory:write" });
expose("sales/purchase-orders", () => import("@/app/api/sales/purchase-orders/route"), { GET: "inventory:write", POST: "inventory:write" });
expose("sales/purchase-orders/[id]", () => import("@/app/api/sales/purchase-orders/[id]/route"), { PATCH: "inventory:write" });
expose("sales/stock", () => import("@/app/api/sales/stock/route"), { GET: "inventory:write" });
expose("sales/stock/movements", () => import("@/app/api/sales/stock/movements/route"), { GET: "inventory:write" });
expose("sales/stock/expiry", () => import("@/app/api/sales/stock/expiry/route"), { GET: "inventory:write" });
expose("sales/batches", () => import("@/app/api/sales/batches/route"), { GET: "inventory:write", POST: "inventory:write" });
expose("sales/batches/[id]", () => import("@/app/api/sales/batches/[id]/route"), { GET: "inventory:write", PATCH: "inventory:write" });
expose("sales/batches/[id]/trace", () => import("@/app/api/sales/batches/[id]/trace/route"), { GET: "inventory:write" });
expose("sales/products/[id]/stock-thresholds", () => import("@/app/api/sales/products/[id]/stock-thresholds/route"), { PATCH: "inventory:write" });
expose("sales/stock/historical-opening", () => import("@/app/api/sales/stock/historical-opening/route"), { POST: "inventory:write" });
expose("sales/stock/historical-movement", () => import("@/app/api/sales/stock/historical-movement/route"), { POST: "inventory:write" });
expose("payments", () => import("@/app/api/payments/route"), { GET: "finance:write", POST: "finance:write" });
expose("payments/[id]", () => import("@/app/api/payments/[id]/route"), { PATCH: "finance:write", POST: "finance:write" });
expose("payments/apply-credit", () => import("@/app/api/payments/apply-credit/route"), { POST: "finance:write" });
expose("payments/credit-note", () => import("@/app/api/payments/credit-note/route"), { POST: "finance:write" });
expose("payments/[id]/receipt", () => import("@/app/api/payments/[id]/receipt/route"), { GET: "finance:write" });
expose("cheques", () => import("@/app/api/cheques/route"), { GET: "finance:write", POST: "finance:write" });
expose("cheques/[id]", () => import("@/app/api/cheques/[id]/route"), { PATCH: "finance:write" });
expose("cheques/deposit", () => import("@/app/api/cheques/deposit/route"), { POST: "finance:write" });
expose("bank-accounts", () => import("@/app/api/bank-accounts/route"), { GET: "finance:write", POST: "finance:write" });
expose("accounting/expenses", () => import("@/app/api/accounting/expenses/route"), { GET: "finance:write", POST: "finance:write" });
expose("accounting/expenses/[id]/void", () => import("@/app/api/accounting/expenses/[id]/void/route"), { POST: "finance:write" });
expose("accounting/journals", () => import("@/app/api/accounting/journals/route"), { POST: "finance:write" });
expose("accounting/periods", () => import("@/app/api/accounting/periods/route"), { GET: "finance:write", POST: "finance:write" });
expose("accounting/reconcile", () => import("@/app/api/accounting/reconcile/route"), { GET: "finance:write", POST: "finance:write" });
expose("accounting/transfers", () => import("@/app/api/accounting/transfers/route"), { POST: "finance:write" });
expose("customers/[id]/statement", () => import("@/app/api/customers/[id]/statement/route"), { GET: "finance:write" });
expose("sales/orders/[id]/historical-refund", () => import("@/app/api/sales/orders/[id]/historical-refund/route"), { POST: "finance:write" });
expose("sales/orders/[id]/historical-return", () => import("@/app/api/sales/orders/[id]/historical-return/route"), { POST: "finance:write" });
expose("staff-loans", () => import("@/app/api/staff-loans/route"), { POST: "finance:write" });
expose("sales/commission/rates", () => import("@/app/api/sales/commission/rates/route"), { POST: "payroll:write" });
expose("sales/commission/payments", () => import("@/app/api/sales/commission/payments/route"), { POST: "payroll:write" });
expose("sales/commission/manager-overrides", () => import("@/app/api/sales/commission/manager-overrides/route"), { POST: "payroll:write" });
expose("sales/commission/tiers", () => import("@/app/api/sales/commission/tiers/route"), { GET: "payroll:write", POST: "payroll:write" });
expose("sales/commission/month", () => import("@/app/api/sales/commission/month/route"), { GET: "payroll:write" });
expose("admin/users/[id]/historical-staff", () => import("@/app/api/admin/users/[id]/historical-staff/route"), { POST: "payroll:write" });
expose("sales/absences", () => import("@/app/api/sales/absences/route"), { POST: "payroll:write" });
expose("admin/users", () => import("@/app/api/admin/users/route"), { GET: "company:manage", POST: "company:manage" });
expose("admin/users/[id]", () => import("@/app/api/admin/users/[id]/route"), { PATCH: "company:manage" });
expose("admin/groups", () => import("@/app/api/admin/groups/route"), { GET: "company:manage", POST: "company:manage" });
expose("admin/groups/[id]", () => import("@/app/api/admin/groups/[id]/route"), { PATCH: "company:manage" });
expose("admin/representatives", () => import("@/app/api/admin/representatives/route"), { GET: "company:manage", POST: "company:manage" });
expose("admin/representatives/[id]", () => import("@/app/api/admin/representatives/[id]/route"), { PATCH: "company:manage" });
expose("admin/historical-entry", () => import("@/app/api/admin/historical-entry/route"), { PUT: "company:manage" });
expose("admin/thresholds", () => import("@/app/api/admin/thresholds/route"), { PUT: "company:manage" });
expose("admin/discount-settings", () => import("@/app/api/admin/discount-settings/route"), { GET: "company:manage", PUT: "company:manage" });
expose("admin/invoice-settings", () => import("@/app/api/admin/invoice-settings/route"), { PUT: "company:manage" });
expose("facilities", () => import("@/app/api/facilities/route"), { GET: "company:manage", POST: "company:manage" });
expose("facilities/[id]", () => import("@/app/api/facilities/[id]/route"), { PATCH: "company:manage" });
expose("districts", () => import("@/app/api/districts/route"), { GET: "company:manage", POST: "company:manage" });
expose("districts/[id]", () => import("@/app/api/districts/[id]/route"), { PATCH: "company:manage" });
expose("accounting/books", () => import("@/app/api/accounting/books/route"), { GET: "reports:read" });
expose("accounting/month-pack", () => import("@/app/api/accounting/month-pack/route"), { GET: "reports:read" });
expose("sales/orders/export", () => import("@/app/api/sales/orders/export/route"), { GET: "reports:read" });
expose("sales/commission", () => import("@/app/api/sales/commission/route"), { GET: "reports:read" });
expose("exports/[id]", () => import("@/app/api/exports/[id]/route"), { GET: "reports:read" });
expose("admin/data/export", () => import("@/app/api/admin/data/export/route"), { GET: "reports:read" });
expose("admin/data/preview", () => import("@/app/api/admin/data/preview/route"), { POST: "history:sales-preview" });
expose("admin/data/import", () => import("@/app/api/admin/data/import/route"), { POST: "approvals:decide" });
expose("admin/historical-sale-batches/[id]/post", () => import("@/app/api/admin/historical-sale-batches/[id]/post/route"), { POST: "approvals:decide" });
expose("admin/integration-corrections/[id]", () => import("@/app/api/admin/integration-corrections/[id]/route"), { POST: "approvals:decide" });

export const dedicatedWorkflows = [
  {method:"POST",path:"customers",scope:"customers:write"},
  {method:"POST",path:"customers/[id]/archive",scope:"customers:write"},
  {method:"POST",path:"customers/[id]/restore",scope:"customers:write"},
  {method:"PATCH",path:"sales/orders/[id]/draft",scope:"orders:write"},
  {method:"POST",path:"sales/orders/[id]/discard",scope:"orders:write"},
  {method:"GET",path:"accounting/suppliers",scope:"catalogue:write"},
  {method:"POST",path:"accounting/suppliers",scope:"catalogue:write"},
  {method:"POST",path:"proposals/contact",scope:"drafts:sales"},
  {method:"POST",path:"proposals/order",scope:"drafts:sales"},
  {method:"POST",path:"proposals/purchase",scope:"history:proposals"},
  {method:"POST",path:"proposals/correction",scope:"history:proposals"},
  {method:"GET",path:"proposals/[id]",scope:"drafts:sales"},
  {method:"GET",path:"proposals/history/[id]",scope:"history:proposals"},
  {method:"GET",path:"webhooks",scope:"events:write"},
  {method:"POST",path:"webhooks",scope:"events:write"},
  {method:"GET",path:"webhooks/[id]",scope:"events:write"},
  {method:"DELETE",path:"webhooks/[id]",scope:"events:write"},
  {method:"GET",path:"webhooks/[id]/signing-secret",scope:"events:write"},
  {method:"GET",path:"keys",scope:"keys:manage"},
  {method:"PATCH",path:"keys/[id]",scope:"keys:manage"},
  {method:"DELETE",path:"keys/[id]",scope:"keys:manage"},
  {method:"POST",path:"keys/rotate",scope:"keys:manage"},
  {method:"POST",path:"sales/stock/movements",scope:"inventory:write"},
  {method:"POST",path:"accounting/journals/[id]/reverse",scope:"approvals:decide"},
  {method:"GET",path:"events",scope:"events:read"},
  {method:"GET",path:"records/[target]/[id]/purge-preview",scope:PERMANENT_DELETE_SCOPE},
  {method:"DELETE",path:"records/[target]/[id]/purge",scope:PERMANENT_DELETE_SCOPE},
] as const satisfies readonly { method:Verb; path:string; scope:IntegrationScope }[];

export function workflowCatalog(scopes: readonly IntegrationScope[]) {
  const operations = entries.filter(entry => scopes.includes(entry.scope)).map(({ verb, scope, pattern }) => ({
    method: verb, scope, path: `/api/v1/workflows/${pattern.join("/")}`,
  }));
  return [...operations,...dedicatedWorkflows.filter(entry => scopes.includes(entry.scope))
    .map(entry => ({ ...entry,path:`/api/v1/workflows/${entry.path}` }))];

}

export function matchWorkflow(path: string[], method: string) {
  const ordered = entries.filter(entry => entry.verb === method && entry.pattern.length === path.length);
  // Prefer a named route over a parameter if both take the same number of segments.
  ordered.sort((a,b) => a.pattern.filter(part => part.startsWith("[")).length - b.pattern.filter(part => part.startsWith("[")).length);
  for (const entry of ordered) {
    const params: Record<string,string> = {};
    if (entry.pattern.every((part,index) => {
      if (!part.startsWith("[")) return part === path[index];
      params[part.slice(1,-1)] = path[index];
      return true;
    })) return { ...entry, params };
  }
  return null;
}
