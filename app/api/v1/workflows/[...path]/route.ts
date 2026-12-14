import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { isId } from "@/lib/inputChecks";
import { integrationBytes, integrationError, integrationFromRequest, integrationInput, integrationJson, isIntegrationKeyId } from "@/lib/integrationHttp";
import { withDbActor, withDbScope } from "@/lib/database/scope";
import { getBusiness } from "@/lib/repo/crm/businesses";
import { onceAtomic } from "@/lib/repo/idempotency";
import { integrationKeys, markIntegrationKeyUsed, renameIntegrationKey, revokeIntegrationKey, rotateIntegrationKey } from "@/lib/repo/integrationKeys";
import { orderVisible } from "@/lib/repo/ordersAccess";
import { createWorkflowProposal, isSubmittingCredential, workflowProposalStatus } from "@/lib/repo/workflowProposals";
import { getWebhookSigningSecret } from "@/lib/repo/workflowWebhooks";
import { trustCookieFor } from "@/lib/repo/stepUp";
import { issueWorkflowStepUp, validWorkflowStepUp } from "@/lib/repo/workflowStepUp";
import { isOwner } from "@/lib/roles";
import { bindWorkflowSession, orderFilter, type Session } from "@/lib/session";
import { dedicatedWorkflows, matchWorkflow, workflowCatalog } from "../registry";

import { currentStockChange, reverseManualJournal, createCustomer, customerArchive, discardDraft, editDraft, permanentDeletion, suppliers, webhookOperations, workflowEvents } from "@/lib/repo/workflowRecords";

type Context = RouteContext<"/api/v1/workflows/[...path]">;
type Operation = NonNullable<ReturnType<typeof matchWorkflow>>;

const missing = () => integrationError(404, "not_found", "مسیر یا رکورد پیدا نشد");

async function dispatch(req: NextRequest, { params }: Context) {
  const auth = await integrationFromRequest(req);
  if (!auth || auth.resource !== null) return integrationError(401, "invalid_key", "کلید API معتبر نیست");
  const { path } = await params;
  if (path.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) return missing();
  const { session, id, scopes } = auth;
  return withDbScope(`org:${session.organizationId}`, () => withDbActor(String(session.user.id), async () => {
    if (req.method === "GET" && path.length === 1 && path[0] === "catalog") return integrationJson({ operations: workflowCatalog(scopes) });
    if (req.method === "POST" && path.length === 1 && path[0] === "step-up") return issueWorkflowStepUp(req, session, id);
    const privileged = validWorkflowStepUp(req, session, id);
    const operation = dedicatedOperation(req.method,path,session,id,privileged) ?? matchWorkflow(path, req.method);
    if (!operation) return missing();
    if (!scopes.includes(operation.scope)) return integrationError(403, "insufficient_scope", "این کلید برای این عملیات مجاز نیست");
    if (operation.scope === "approvals:decide" && req.method !== "GET") {
      if (!privileged) return integrationError(403,"step_up_required","برای تصمیم‌گیری، تأیید دومرحله‌ای لازم است");
      if (await isSubmittingCredential(session.organizationId,id,path,operation.params.id)) {
        return integrationError(403,"separate_approval_key_required","برای تأیید از کلیدی جدا از کلید ثبت استفاده کنید");
      }
    }
    if (path.length === 2 && path.join("/") === "keys/rotate" && req.method === "POST") {
      if (!privileged) return integrationError(403,"step_up_required","برای جایگزینی کلید، تأیید دومرحله‌ای لازم است");
      // A returned secret must never enter the request replay store.
      const replacement = await rotateIntegrationKey(session,id);
      return replacement ? integrationJson(replacement,201) : integrationError(409,"key_rotation_failed","کلید قابل جایگزینی نیست");
    }
    const response = await runWorkflow(req, path, session, id, operation, privileged);
    if (response.ok) await markIntegrationKeyUsed(id);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }));
}

async function runWorkflow(req: NextRequest, path: string[], session: Session, keyId: string, operation: Operation, privileged: boolean) {
  const editing = req.method !== "GET";
  const requestId = req.headers.get("Idempotency-Key") ?? "";
  if (editing && !/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) return integrationError(400, "idempotency_key_required", "شناسهٔ یکتای درخواست لازم است");
  if (!await visibleTarget(session, path, operation.params.id)) return missing();

  const importFile = path[0] === "admin" && path[1] === "data" && editing;
  const contentType = req.headers.get("content-type") ?? "";
  const raw = editing && req.body ? await integrationBytes(req, (importFile ? 6 : 2) * 1024 * 1024) : Buffer.alloc(0);
  if (raw === null) return integrationError(413, "payload_too_large", "حجم درخواست بیش از حد مجاز است");
  if (raw.length && !(importFile && /^multipart\/form-data;\s*boundary=/i.test(contentType)) && contentType.split(";")[0].trim().toLowerCase() !== "application/json") {
    return integrationError(415, "unsupported_media_type", "بدنهٔ این درخواست باید JSON باشد");
  }
  if (!isOwner(session.role) && req.method === "POST" && path.join("/") === "sales/orders") {
    let input;
    try { input = JSON.parse(raw.toString("utf8")); } catch { return integrationError(400, "invalid_json", "بدنهٔ درخواست نامعتبر است"); }
    const customerId = input?.customer_id;
    if (!(typeof customerId === "number" || typeof customerId === "string") || !isId(String(customerId)) || !await getBusiness(session, Number(customerId))) return missing();
  }

  // The matched handler receives neither client cookies nor forged internal headers.
  const url = new URL(req.url);
  url.pathname = "/api/" + path.map(encodeURIComponent).join("/");
  const request = new NextRequest(url, {
    method: req.method,
    headers: raw.length ? { "Content-Type": contentType } : undefined,
    body: raw.length ? new Uint8Array(raw) : undefined,
  });
  bindWorkflowSession(request, session);
  if (privileged) {
    const trust = await trustCookieFor(session.user.id);
    request.cookies.set(trust.name, trust.value);
  }
  const run = async () => {
    const response = await operation.run(request, { params: Promise.resolve(operation.params) });
    return new NextResponse(response.body, { status: response.status, headers: response.headers });
  };
  if (!editing) return run();
  const key = createHash("sha256").update(`workflow:${keyId}:${requestId}`).digest("hex");
  const fingerprint = createHash("sha256").update(JSON.stringify([req.method, url.pathname, url.search, contentType])).update(raw).digest("hex");
  return onceAtomic(request, run, { key, fingerprint });
}

function dedicatedOperation(method: string, path: string[], session: Session, keyId: string, privileged: boolean): Operation | null {
  const matched = dedicatedWorkflows.find(entry => {
    const pattern = entry.path.split("/");
    return entry.method === method && pattern.length === path.length &&
      pattern.every((segment,index) => segment.startsWith("[") || segment === path[index]);
  });
  if (!matched) return null;
  const pattern = matched.path.split("/");
  const params = Object.fromEntries(pattern.flatMap((part,index) => part.startsWith("[") ? [[part.slice(1,-1),path[index]]] : []));
  const run = (request: NextRequest) => {
    switch (matched.path) {
      case "customers": return createCustomer(request,session);
      case "customers/[id]/archive": return customerArchive(session,params.id,true);
      case "customers/[id]/restore": return customerArchive(session,params.id,false);
      case "sales/orders/[id]/draft": return editDraft(request,session,params.id);
      case "sales/orders/[id]/discard": return discardDraft(session,params.id);
      case "accounting/suppliers": return suppliers(request,session);
      case "sales/stock/movements": return currentStockChange(request,session);
      case "accounting/journals/[id]/reverse": return reverseManualJournal(request,session,params.id);
      case "events": return workflowEvents(request,session);
      case "proposals/contact": return createWorkflowProposal(request,session,keyId,"contact");
      case "proposals/order": return createWorkflowProposal(request,session,keyId,"order");
      case "proposals/purchase": return createWorkflowProposal(request,session,keyId,"purchase");
      case "proposals/correction": return createWorkflowProposal(request,session,keyId,"correction");
      case "proposals/[id]": return workflowProposalStatus(session,params.id,false);
      case "proposals/history/[id]": return workflowProposalStatus(session,params.id,true);
      case "webhooks": return webhookOperations(request,session);
      case "webhooks/[id]": return webhookOperations(request,session,params.id);
      case "webhooks/[id]/signing-secret": return signingSecret(session,params.id,privileged);
      case "keys": return integrationKeys(session.organizationId,session.user.id).then(keys => integrationJson({ keys }));
      case "keys/[id]": return manageWorkflowKey(request,session,params.id);
      default: return permanentDeletion(request,session,keyId,path,privileged);
    }
  };
  return {verb:matched.method,scope:matched.scope,pattern,params,run};
}

async function signingSecret(session: Session, id: string, privileged: boolean) {
  if (!isIntegrationKeyId(id)) return missing();
  if (!privileged) return integrationError(403,"step_up_required","برای دیدن کلید امضای وب‌هوک، تأیید دومرحله‌ای لازم است");
  const secret = await getWebhookSigningSecret(session.organizationId,id);
  return secret ? integrationJson({ secret }) : missing();
}

async function manageWorkflowKey(req: NextRequest, session: Session, id: string) {
  if (!isIntegrationKeyId(id)) return missing();
  if (req.method === "DELETE") return await revokeIntegrationKey(session,id,false) ? integrationJson({ revoked:true }) : missing();
  const body = await integrationInput(req);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 80) return integrationError(400,"invalid_key_name","نام کلید معتبر نیست");
  return await renameIntegrationKey(session,id,name) ? integrationJson({ renamed:true }) : missing();
}

async function visibleTarget(session: Session, path: string[], id: string | undefined) {
  if (isOwner(session.role) || !id) return true;
  if (path[0] === "customers" || path[0] === "crm" && path[1] === "businesses") {
    return isId(id) && !!await getBusiness(session, Number(id));
  }
  if (path[0] === "sales" && path[1] === "orders") {
    return isId(id) && await orderVisible(orderFilter(session), Number(id));
  }
  return true;
}

export const GET = dispatch;
export const POST = dispatch;
export const PATCH = dispatch;
export const PUT = dispatch;
export const DELETE = dispatch;
