import { normPhone } from "@/lib/crm/phone";
import { getDb } from "@/lib/db";
import { tehranTodayIso } from "@/lib/jalali";
import { day, id, object, text, toman, ToolInputError } from "@/lib/mcp/inputs";
import type { Session } from "@/lib/session";
import { getBusiness } from "./crm/businesses";
import { findDuplicates } from "./crm/dedupe";
import { stageCorrection } from "./integrationCorrections";
import { mcpPriceOnDay } from "./mcpReads";

function linesOf(raw: unknown) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 25) throw new ToolInputError("Provide one to 25 lines.");
  return raw.map(object);
}

function quantity(raw: unknown) {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0 || raw > 1_000_000) throw new ToolInputError("Invalid quantity.");
  return raw;
}

export async function draftContact(session: Session, key: string, args: Record<string, unknown>) {
  const name = text(args.name,"business name",200);
  const phone = args.phone === undefined ? null : normPhone(text(args.phone,"phone",60));
  if (args.phone !== undefined && !phone) throw new ToolInputError("Invalid phone.");
  const address = args.address === undefined ? null : text(args.address,"address",400);
  const lat = typeof args.lat === "number" && Number.isFinite(args.lat) && Math.abs(args.lat) <= 90 ? args.lat : null;
  const lng = typeof args.lng === "number" && Number.isFinite(args.lng) && Math.abs(args.lng) <= 180 ? args.lng : null;
  if ((args.lat !== undefined || args.lng !== undefined) && (lat === null || lng === null)) throw new ToolInputError("Invalid coordinates.");
  const duplicates = (await findDuplicates(session,{ name,phone,lat,lng })).slice(0,25);
  return stageCorrection(session,key,{ kind:"review_question",subject:"new_contact",date:tehranTodayIso(),
    source:text(args.source,"contact evidence",500),question:"Review the matching candidates before creating or linking this contact.",
    draft:{ name,phone,address,lat,lng,duplicates } });
}

export async function draftOrder(session: Session, key: string, args: Record<string, unknown>) {
  const customerId = id(args.customerId,"customer ID");
  const customer = await getBusiness(session,customerId);
  if (!customer) throw new ToolInputError("Customer not found.");
  const on = day(args.on);
  const lines = await Promise.all(linesOf(args.lines).map(async line => {
    const productId = id(line.productId,"product ID"), packagingId = id(line.packagingId,"packaging ID");
    const packs = quantity(line.packs);
    return { ...await mcpPriceOnDay(session,productId,packagingId,on),packs };
  }));
  return stageCorrection(session,key,{ kind:"review_question",subject:"order_draft",date:on,source:text(args.source,"order evidence",500),
    question:"Review quantities and prices. Create the order in RouteFlow after confirming the draft.",
    draft:{ customerId,customerName:customer.business_name,lines } });
}

export async function draftPurchase(session: Session, key: string, args: Record<string, unknown>) {
  const supplierId = id(args.supplierId,"supplier ID");
  const db = getDb();
  const supplier = await db.prepare("SELECT name FROM suppliers WHERE organization_id=? AND id=?").get(session.organizationId,supplierId);
  if (!supplier) throw new ToolInputError("Supplier not found.");
  const lines = await Promise.all(linesOf(args.lines).map(async line => {
    const productId = id(line.productId,"product ID");
    const product = await db.prepare("SELECT name FROM products WHERE organization_id=? AND id=?").get(session.organizationId,productId);
    if (!product) throw new ToolInputError("Product not found.");
    const baseQuantity = quantity(line.quantity);
    const unitCost = toman(line.unitCost,"unit cost");
    const totalToman = Math.round(baseQuantity * unitCost.toman);
    if (unitCost.toman < 0 || !Number.isSafeInteger(totalToman)) throw new ToolInputError("Invalid purchase cost.");
    return { productId,productName:product.name,baseQuantity,unitCost,totalToman };
  }));
  return stageCorrection(session,key,{ kind:"review_question",subject:"purchase_draft",date:day(args.on),source:text(args.source,"purchase evidence",500),
    question:"Review supplier, quantities and costs. Record the purchase in RouteFlow after confirming the draft.",
    draft:{ supplierId,supplierName:supplier.name,lines,totalToman:lines.reduce((sum,line)=>sum+line.totalToman,0) } });
}
