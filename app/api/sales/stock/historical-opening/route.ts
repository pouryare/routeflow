import { LedgerError } from "@/lib/repo/ledgerCore";
import { NextRequest, NextResponse } from "next/server";
import { validHistoricalDay } from "@/lib/historicalEntry";
import { isQuantity } from "@/lib/inputChecks";
import { OWNER_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { onceAtomic } from "@/lib/repo/idempotency";
import { recordHistoricalOpeningStock } from "@/lib/repo/historicalStock";
import { StockError } from "@/lib/repo/stock";

async function post(req: NextRequest) {
  const guard = await requireRole(req, OWNER_ROLES);
  if (!guard.ok) return guard.response;
  const body = await req.json().catch(() => null);
  const { date, quantity, facilityId, productId, batchId = null } = body ?? {};
  const source = typeof body?.source === "string" ? body.source.trim() : "";
  if (!validHistoricalDay(date) || !isQuantity(quantity, 1_000_000_000) || quantity <= 0 ||
      !Number.isSafeInteger(facilityId) || facilityId <= 0 || !Number.isSafeInteger(productId) || productId <= 0 ||
      (batchId !== null && (!Number.isSafeInteger(batchId) || batchId <= 0)) ||
      !source || source.length > 500) {
    return NextResponse.json({ ok: false, error: "اطلاعات موجودی آغازین معتبر نیست" }, { status: 400 });
  }
  try {
    const id = await recordHistoricalOpeningStock(guard.session, { date, quantity, facilityId, productId, batchId, source });
    if (id === null) return NextResponse.json({ ok: false, error: "ثبت تاریخی در این تاریخ مجاز نیست" }, { status: 403 });
    return NextResponse.json({ ok: true, id }, { status: 201 });
  } catch (error) {
    if (error instanceof StockError || error instanceof LedgerError) return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
    throw error;
  }
}

export const POST = (req: NextRequest) => onceAtomic(req, () => post(req));
