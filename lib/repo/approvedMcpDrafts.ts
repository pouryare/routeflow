import type { FlowAnswer } from "@/lib/crm/flows/types";
import { getDb } from "@/lib/db";
import { tehranTodayIso } from "@/lib/jalali";
import type { Correction } from "@/lib/mcp/corrections";
import { id, object, text, toman, ToolInputError } from "@/lib/mcp/inputs";
import { isToman } from "@/lib/money";
import { OrderError, snapshotLine } from "@/lib/orders";
import { isValidPacks } from "@/lib/orderLimits";
import { INTEGRATION_ROLES } from "@/lib/integrationScopes";
import { isPhoneSales, type Role } from "@/lib/roles";
import { isCrmManager, scopedUserSession, type Session } from "@/lib/session";
import { findUserById } from "@/lib/users";
import { getBusiness } from "./crm/businesses";
import { createLead } from "./crm/write";
import { checkHistoricalPeriod, withHistoricalEntry } from "./historicalEntry";
import { activeUserWithRoleInOrg } from "./orgRefs";
import { placeOrder } from "./routeAdapters";
import { recordPurchaseFor } from "./salesWrites";
import { thresholdsFor } from "./thresholds";

type Review = Extract<Correction, { kind: "review_question" }>;
type DraftResult = { ids: number[]; recordType: "lead" | "order" | "purchase"; status?: "DRAFT"; orderNumber?: string };

function linesOf(value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 25) throw new ToolInputError("یک تا ۲۵ قلم معتبر لازم است.");
  return value.map(object);
}

export async function quoteMcpOrderLine(org: number, on: string, line: { productId: number; packagingId: number; packs: number }) {
  const db = getDb();
  const product = await db.prepare(`SELECT p.name AS product,pk.name AS packaging FROM products p
    JOIN packagings pk ON pk.product_id=p.id
    WHERE p.organization_id=? AND p.id=? AND pk.id=? AND p.active=1 AND pk.active=1`)
    .get(org,line.productId,line.packagingId);
  if (!product || !isValidPacks(line.packs)) throw new ToolInputError("کالا، بسته‌بندی فعال یا تعداد معتبر نیست.");
  try {
    const snapshot = await snapshotLine(db,on,{ product_id:line.productId,packaging_id:line.packagingId,packs:line.packs });
    return { ...line, ...product, unitPriceToman:snapshot.unit_price_toman, unitsPerPack:snapshot.qty_per_pack,
      kgPerBaseUnit:snapshot.kg_per_base_unit, upliftPercent:snapshot.uplift_percent };
  } catch (error) {
    if (error instanceof OrderError) throw new ToolInputError(error.message);
    throw error;
  }
}

export async function createContactFromEvidence(session: Session, data: Record<string, unknown>, source: string, clientId?: string, asCustomer = false) {
  const name = text(data.name,"business name",200);
  const phone = data.phone == null ? null : text(data.phone,"phone",60);
  const address = data.address == null ? null : text(data.address,"address",400);
  const {lat,lng} = data;
  const pinned = typeof lat === "number" && typeof lng === "number" && lat > 24 && lat < 40 && lng > 44 && lng < 64;
  if ((lat != null || lng != null) && !pinned) throw new ToolInputError("موقعیت کسب‌وکار باید در محدودهٔ نقشهٔ ایران باشد.");
  // Reuse the CRM activity, generated customer code and duplicate-phone validation.
  // The approval does not imply the owner already contacted this lead.
  const answers: FlowAnswer[] = [
    { step:"src",option:"OTHER" }, { step:"other",option:"ok",value:source },
    { step:"basics",option:"ok",value:JSON.stringify({ name,phone }) },
    { step:"loc",option:pinned ? "map" : "unknown" },
    ...(pinned ? [{ step:"pin",option:"ok",value:JSON.stringify({lat,lng,address,precision:"approx"}) }] : []),
    { step:"type",option:"OTHER" }, { step:"price",option:"unknown" }, { step:"hours",option:"skip" },
    ...(isCrmManager(session.role) ? [{ step:"assign",option:"me" }] : []),
    { step:"relationship",option:asCustomer ? "customer" : "lead" },
    ...(asCustomer ? [] : [{ step:"first",option:phone ? "call_today" : pinned ? "driver" : "no_followup" }]),
  ];
  return createLead(session,{ answers,clientUuid:clientId,approvedDraft:{address} });
}

async function postContact(session: Session, proposal: Review, draftId: string): Promise<DraftResult> {
  const saved = await createContactFromEvidence(session,object(proposal.draft),proposal.source,draftId);
  return { ids:[saved.id],recordType:"lead" };
}

async function postOrder(session: Session, proposal: Review, draftId: string, submitter: Session): Promise<DraftResult> {
  const data = object(proposal.draft);
  const customerId = id(data.customerId,"customer ID");
  if (!await getBusiness(session,customerId) || !await getBusiness(submitter,customerId)) throw new ToolInputError("مشتری پیدا نشد.");
  const lines = await Promise.all(linesOf(data.lines).map(async line => {
    const current = await quoteMcpOrderLine(session.organizationId,proposal.date,{
      productId:id(line.productId,"product ID"),packagingId:id(line.packagingId,"packaging ID"),packs:Number(line.packs),
    });
    const olderPrice = line.price == null ? null : object(line.price).price_toman;
    const olderPacking = line.packing == null ? null : object(line.packing);
    if ((line.unitPriceToman ?? olderPrice) !== current.unitPriceToman ||
        (line.unitsPerPack ?? olderPacking?.qty_per_pack) !== current.unitsPerPack ||
        (line.kgPerBaseUnit ?? olderPacking?.kg_per_base_unit) !== current.kgPerBaseUnit) {
      throw new ToolInputError("قیمت یا بسته‌بندی سفارش تغییر کرده است؛ پیش‌نویس تازه لازم است.");
    }
    return { product_id:current.productId,packaging_id:current.packagingId,packs:current.packs,
      expectedPriceToman:current.unitPriceToman,expectedUnitsPerPack:current.unitsPerPack,expectedKgPerBaseUnit:current.kgPerBaseUnit };
  }));
  const limits = await thresholdsFor(session.organizationId);
  const saved = await placeOrder({ customer_id:customerId,organization_id:session.organizationId,created_by:session.user.id,
    salesperson_user_id:isPhoneSales(submitter.role) ? submitter.user.id : null,
    order_date:proposal.date,historical:proposal.date < tehranTodayIso(),client_uuid:draftId,min_order_toman:limits.min_order_toman,day_order_limit:limits.day_order_limit,
    notes:proposal.source,lines });
  const actual = await getDb().prepare(`SELECT unit_price_toman,qty_per_pack,kg_per_base_unit FROM order_lines
    WHERE order_id=? ORDER BY id`).all(saved.id);
  if (actual.length !== lines.length || actual.some((row,i) => row.unit_price_toman !== lines[i].expectedPriceToman ||
      row.qty_per_pack !== lines[i].expectedUnitsPerPack || row.kg_per_base_unit !== lines[i].expectedKgPerBaseUnit)) {
    throw new ToolInputError("قیمت یا بسته‌بندی هنگام ثبت تغییر کرد؛ پیش‌نویس تازه لازم است.");
  }
  return { ids:[saved.id],recordType:"order",status:"DRAFT",orderNumber:saved.order_no };
}

async function postPurchase(session: Session, proposal: Review, draftId: string): Promise<DraftResult> {
  const db = getDb(), org = session.organizationId;
  const data = object(proposal.draft);
  const supplierId = id(data.supplierId,"supplier ID");
  const invoice = data.invoiceReference == null ? `MCP-${draftId}` : text(data.invoiceReference,"supplier invoice reference",100);
  const supplier = await db.prepare("SELECT name FROM suppliers WHERE id=? AND organization_id=? AND active=1").get(supplierId,org);
  if (!supplier) throw new ToolInputError("تأمین‌کننده پیدا نشد.");
  if (await db.prepare("SELECT id FROM purchases WHERE organization_id=? AND supplier_id=? AND invoice_no=?")
    .get(org,supplierId,invoice)) throw new ToolInputError("شمارهٔ فاکتور برای این تأمین‌کننده قبلاً ثبت شده است.");
  const lines = await Promise.all(linesOf(data.lines).map(async line => {
    const productId = id(line.productId,"product ID");
    const quantity = line.baseQuantity;
    const price = toman(line.unitCost,"unit cost").toman;
    if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000 || !isToman(price) || price < 0 ||
        !Number.isSafeInteger(Math.round(price*quantity))) throw new ToolInputError("مقدار یا بهای خرید معتبر نیست.");
    if (!await db.prepare("SELECT id FROM products WHERE organization_id=? AND id=? AND active=1").get(org,productId)) {
      throw new ToolInputError("کالا پیدا نشد یا دیگر فعال نیست.");
    }
    return { product_id:productId,base_qty:quantity,unit_cost_toman:price };
  }));
  const total = lines.reduce((sum,line) => sum + Math.round(line.base_qty*line.unit_cost_toman),0);
  if (!Number.isSafeInteger(total) || total <= 0) throw new ToolInputError("جمع خرید باید بیشتر از صفر و در بازهٔ معتبر باشد.");
  await checkHistoricalPeriod(db,org,proposal.date);
  const saved = await recordPurchaseFor({ supplier_id:supplierId,supplier:String(supplier.name),invoice_no:invoice,
    purchase_date:proposal.date,created_by:session.user.id,organization_id:org,notes:proposal.source,lines });
  return { ids:[saved],recordType:"purchase" };
}

async function businessDraftSubmitter(session: Session, submitterId: number, keyId: string) {
  const key = await getDb().prepare("SELECT role FROM integration_keys WHERE id=?::uuid AND organization_id=? AND user_id=?")
    .get(keyId,session.organizationId,submitterId) as { role:Role } | undefined;
  const user = await findUserById(submitterId);
  if (!key || !INTEGRATION_ROLES.includes(key.role) || !user || user.must_change_password ||
      !await activeUserWithRoleInOrg(submitterId,[key.role],session.organizationId)) {
    throw new ToolInputError("دسترسی ثبت‌کنندهٔ پیش‌نویس تغییر کرده است؛ پیش‌نویس تازه لازم است.");
  }
  return scopedUserSession(user,key.role,[key.role]);
}

export async function postApprovedBusinessDraft(session: Session, proposal: Review, draftId: string, submitterId: number, keyId: string) {
  const db = getDb();
  // The caller owns the approval transaction and locks the immutable proposal row.
  await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text, 0))").get(`integration-drafts:${session.organizationId}`);
  const submitter = await businessDraftSubmitter(session,submitterId,keyId);
  const today = tehranTodayIso();
  if (proposal.subject === "new_contact") return postContact(session,proposal,draftId);
  if (proposal.date > today) throw new ToolInputError("تاریخ ثبت نمی‌تواند در آینده باشد.");
  const post = () => proposal.subject === "order_draft" ? postOrder(session,proposal,draftId,submitter) : postPurchase(session,proposal,draftId);
  if (proposal.date === today) return post();
  const saved = await withHistoricalEntry(session,proposal.date,post);
  if (!saved) throw new ToolInputError("ثبت تاریخی در تاریخ این پیش‌نویس مجاز نیست.");
  return saved;
}
