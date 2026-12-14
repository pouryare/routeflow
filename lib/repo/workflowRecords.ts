import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { subscribeWorkflowWebhook, listWorkflowWebhooks, revokeWorkflowWebhook, webhookDeliveryStatus, WEBHOOK_EVENT } from "@/lib/repo/workflowWebhooks";
import { integrationError, integrationInput, integrationJson, isIntegrationKeyId } from "@/lib/integrationHttp";
import { getBusiness } from "@/lib/repo/crm/businesses";
import { CrmError } from "@/lib/repo/crm/write";
import { isOwner } from "@/lib/roles";
import type { Session } from "@/lib/session";
import { createContactFromEvidence, quoteMcpOrderLine } from "@/lib/repo/approvedMcpDrafts";
import { createSupplier, listSuppliers } from "@/lib/repo/suppliers";
import { editOrderDraft, OrderError } from "@/lib/orders";
import { LedgerError, postJournal, type LedgerLeg } from "@/lib/repo/ledgerCore";
import { recordCurrentStockMovement } from "@/lib/repo/historicalStock";
import { StockError } from "@/lib/repo/stock";
import { tehranTodayIso } from "@/lib/jalali";
import { ToolInputError } from "@/lib/mcp/inputs";
import { canSell } from "@/lib/roles";
import type { OrderRole } from "@/lib/orderStateMachine";
import { acceptsDeletion, deletionConfirmation, purgeRecord, purgeTarget, recordState } from "@/lib/repo/permanentRecordDeletion";
import { isId } from "@/lib/inputChecks";
import { advanceOrder } from "@/lib/repo/orders";

const missing = () => integrationError(404, "not_found", "رکورد پیدا نشد");

export async function permanentDeletion(
  req: NextRequest, session: Session, keyId: string, path: string[], steppedUp: boolean,
): Promise<NextResponse> {
  const [, target, rawId, action] = path;
  if (!purgeTarget(target) || !isId(rawId)) return missing();
  if (!isOwner(session.role)) return integrationError(403, "owner_required", "فقط مالک می‌تواند رکورد را همیشگی حذف کند");
  const previewing = action === "purge-preview";
  if (!previewing && !steppedUp) {
    return integrationError(403, "step_up_required", "برای حذف همیشگی، تأیید دومرحله‌ای لازم است");
  }
  const data = previewing ? null : await integrationInput(req);
  const proof = typeof data?.confirmation === "string" ? data.confirmation : "";
  const reason = typeof data?.reason === "string" ? data.reason.trim() : "";
  if (!previewing && (!proof || !reason || reason.length > 500)) {
    return integrationError(400, "deletion_confirmation_required", "تأیید پیش‌نمایش و دلیل حذف را وارد کنید");
  }
  const { organizationId: org } = session;
  const user = session.user.id;
  const id = Number(rawId);
  try {
    return await getDb().tx(async () => {
      const record = await recordState(org,target,id,!previewing);
      if (!record) return missing();
      if (previewing) {
        return integrationJson({ target,id,blockers:record.blockers,creationActivities:record.removable.length,
          confirmation:record.blockers.length ? null : deletionConfirmation(org,user,keyId,target,id,record.state) });
      }
      if (record.blockers.length || !acceptsDeletion(proof,org,user,keyId,target,id,record.state)) {
        return integrationJson({ ok:false,code:"deletion_conflict",blockers:record.blockers,error:"پیش‌نمایش تازه لازم است" },409);
      }
      await purgeRecord(org,user,target,id,reason,record.removable);
      return integrationJson({ deleted:true,target,id });
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "23503") {
      return integrationError(409, "record_in_use", "داده‌های دیگری به این رکورد وابسته هستند");
    }
    throw error;
  }
}

export async function customerArchive(session: Session, rawId: string, archive: boolean) {
  const id = Number(rawId);
  if (!isId(rawId) || !await getBusiness(session,id)) return missing();
  const org = session.organizationId;
  const at = new Date().toISOString();
  await getDb().prepare(`UPDATE customers SET closed_at=${archive ? "COALESCE(closed_at,?)" : "NULL"},synced_at=?
    WHERE organization_id=? AND id=? AND merged_into_id IS NULL`).run(...(archive ? [at,at,org,id] : [at,org,id]));
  return integrationJson({ id, archived:archive });
}

export async function discardDraft(session: Session, rawId: string) {
  if (!isId(rawId) || !canSell(session.role)) return missing();
  const id = Number(rawId);
  const current = await getDb().prepare(`SELECT status FROM orders WHERE organization_id=? AND id=? FOR UPDATE`).get(session.organizationId,id);
  if (!current) return missing();
  if (current.status !== "DRAFT") return integrationError(409,"not_a_draft","فقط پیش‌نویس را می‌توان کنار گذاشت");
  const status = await advanceOrder(session.organizationId,id,"cancel",{id:session.user.id,role:session.role as OrderRole});
  return integrationJson({ id,status });
}

function recordWriteError(error: unknown) {
  if (error instanceof CrmError) return integrationError(error.status,"record_write_failed",error.message);
  throw error;
}


export async function createCustomer(req: NextRequest, session: Session) {
  const input = await integrationInput(req);
  if (!input || (input.kind !== undefined && input.kind !== "lead" && input.kind !== "customer")) {
    return integrationError(400,"invalid_customer","مشخصات مشتری معتبر نیست");
  }
  try {
    const result = await createContactFromEvidence(session,input,"API",undefined,input.kind === "customer");
    return integrationJson({ id:result.id },201);
  } catch (error) {
    return error instanceof ToolInputError ? integrationError(400,"invalid_customer",error.message) : recordWriteError(error);
  }
}

export async function editDraft(req: NextRequest, session: Session, rawId: string) {
  if (!isId(rawId)) return missing();
  const id = Number(rawId);
  const payload = await integrationInput(req);
  if (!payload || (payload.notes === undefined && payload.lines === undefined) ||
      (payload.notes != null && typeof payload.notes !== "string") ||
      (payload.lines !== undefined && (!Array.isArray(payload.lines) || payload.lines.length > 50))) {
    return integrationError(400,"invalid_draft","محتوای پیش‌نویس معتبر نیست");
  }
  const db = getDb();
  const current = await db.prepare("SELECT status,order_date FROM orders WHERE organization_id=? AND id=? FOR UPDATE")
    .get(session.organizationId,id);
  if (!current) return missing();
  if (current.status !== "DRAFT") return integrationError(409,"not_a_draft","سفارش دیگر پیش‌نویس نیست");
  try {
    const lines = Array.isArray(payload.lines) ? await Promise.all(payload.lines.map(async line => {
      if (!line || !Number.isSafeInteger(line.productId) || line.productId <= 0 || !Number.isSafeInteger(line.packagingId) || line.packagingId <= 0 || typeof line.packs !== "number") {
        throw new ToolInputError("قلم سفارش معتبر نیست");
      }
      const quote = await quoteMcpOrderLine(session.organizationId,String(current.order_date),{
        productId:Number(line.productId),packagingId:Number(line.packagingId),packs:line.packs,
      });
      return {product_id:quote.productId,packaging_id:quote.packagingId,packs:quote.packs};
    })) : undefined;
    const result = await editOrderDraft(db,session.organizationId,id,{notes:payload.notes as string | null | undefined,lines});
    if (result !== "saved") return integrationError(409,"draft_changed","پیش‌نویس تغییر کرده است");
    return integrationJson({ id,status:"DRAFT" });
  } catch (error) {
    if (error instanceof ToolInputError || error instanceof OrderError) return integrationError(400,"invalid_draft",error.message);
    throw error;
  }
}

export async function suppliers(req: NextRequest, session: Session) {
  const org = session.organizationId;
  if (req.method === "GET") return integrationJson({ suppliers:await listSuppliers(org) });
  const data = await integrationInput(req);
  const name = typeof data?.name === "string" ? data.name.trim() : "";
  if (!name || name.length > 200) return integrationError(400,"invalid_supplier","نام تأمین‌کننده معتبر نیست");
  const id = await createSupplier(org, {
    name, createdBy:session.user.id,
    phone:typeof data?.phone === "string" ? data.phone.slice(0,50) : undefined,
    notes:typeof data?.notes === "string" ? data.notes.slice(0,1000) : undefined,
  });
  return integrationJson({ id },201);
}

export async function workflowEvents(req: NextRequest, session: Session) {
  const cursor = req.nextUrl.searchParams.get("after") ?? "0";
  if (!/^\d{1,15}$/.test(cursor)) return integrationError(400,"invalid_cursor","شناسهٔ رویداد معتبر نیست");
  const events = await getDb().prepare(`SELECT id,kind,entity_type,entity_id,occurred_at
    FROM events WHERE organization_id=? AND id>? ORDER BY id LIMIT 100`).all(session.organizationId,Number(cursor));
  return integrationJson({ events, next:events.at(-1)?.id ?? Number(cursor) });
}


export async function webhookOperations(req: NextRequest, session: Session, id?: string) {
  const org = session.organizationId;
  if (id && !isIntegrationKeyId(id)) return missing();
  if (req.method === "GET") {
    return id ? integrationJson({ deliveries:await webhookDeliveryStatus(org,id) })
      : integrationJson({ webhooks:await listWorkflowWebhooks(org) });
  }
  if (req.method === "DELETE" && id) {
    return await revokeWorkflowWebhook(org,id) ? integrationJson({ revoked:true }) : missing();
  }
  const body = await integrationInput(req);
  const kinds = body?.kinds;
  if (typeof body?.destination !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(body.destination) ||
      !Array.isArray(kinds) || !kinds.length || kinds.length > 30 || !kinds.every(kind => typeof kind === "string" && WEBHOOK_EVENT.test(kind))) {
    return integrationError(400,"invalid_webhook","مقصد و رویدادهای وب‌هوک معتبر نیستند");
  }
  const created = await subscribeWorkflowWebhook(org,body.destination,[...new Set(kinds)]);
  return created ? integrationJson(created,201) : integrationError(400,"unknown_webhook_destination","مقصد وب‌هوک برای این شرکت تنظیم نشده است");
}


function positiveId(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

export async function currentStockChange(req: NextRequest, session: Session) {
  const body = await integrationInput(req);
  const kind = body?.kind;
  const facilityId = positiveId(body?.facilityId), productId = positiveId(body?.productId);
  const batchId = positiveId(body?.batchId), destinationId = positiveId(body?.destinationId);
  const quantity = body?.quantity, source = typeof body?.reason === "string" ? body.reason.trim() : "";
  if ((kind !== "adjustment" && kind !== "count" && kind !== "sample" && kind !== "writeoff" && kind !== "transfer") ||
    !facilityId || !productId || typeof quantity !== "number" || !Number.isFinite(quantity) || Math.abs(quantity) > 1000000 ||
    (kind !== "adjustment" && quantity < 0) || (kind !== "count" && quantity === 0) ||
    (body?.batchId != null && !batchId) || (kind === "transfer" ? !destinationId || facilityId === destinationId : body?.destinationId != null) ||
    !source || source.length > 500) return integrationError(400,"invalid_stock_change","جزئیات تغییر موجودی معتبر نیست");
  try {
    const ids = await recordCurrentStockMovement(session,{ kind,facilityId,productId,batchId,destinationId,quantity,source });
    return integrationJson({ ids },201);
  } catch (error) {
    if (error instanceof StockError || error instanceof LedgerError) return integrationError(409,"stock_conflict",error.message);
    throw error;
  }
}

export async function reverseManualJournal(req: NextRequest, session: Session, rawId: string) {
  if (!isId(rawId)) return missing();
  const id = Number(rawId), org = session.organizationId;
  const data = await integrationInput(req);
  const reason = typeof data?.reason === "string" ? data.reason.trim() : "";
  if (!reason || reason.length > 500) return integrationError(400,"journal_reason_required","دلیل ابطال سند لازم است");
  const db = getDb();
  const journal = await db.prepare("SELECT source_type,bank_account_id FROM journals WHERE organization_id=? AND id=? FOR UPDATE").get(org,id);
  if (!journal) return missing();
  if (journal.source_type !== "MANUAL") return integrationError(409,"reverse_source_record","سند را از مسیر برگشت رکورد مبدأ اصلاح کنید");
  if (await db.prepare("SELECT id FROM journals WHERE organization_id=? AND reverses_journal_id=?").get(org,id)) {
    return integrationError(409,"already_reversed","سند قبلاً باطل شده است");
  }
  const legs = await db.prepare(`SELECT account_id AS "accountId", CASE side WHEN 'D' THEN 'C' ELSE 'D' END AS side,
       amount_toman AS "amountToman",customer_id AS "customerId",supplier_id AS "supplierId",party_id AS "partyId",group_id AS "groupId"
    FROM ledger_entries WHERE organization_id=? AND journal_id=? ORDER BY id`).all(org,id) as unknown as LedgerLeg[];
  try {
    const reversalId = await postJournal(db,{ organizationId:org,postedAt:tehranTodayIso(),sourceType:"REVERSAL",
      sourceId:id,reversesJournalId:id,createdBy:session.user.id,legs,memo:reason,
      bankAccountId:journal.bank_account_id === null ? null : Number(journal.bank_account_id) });
    return integrationJson({ reversalId },201);
  } catch (error) {
    if (error instanceof LedgerError) return integrationError(409,"journal_conflict",error.message);
    throw error;
  }
}
