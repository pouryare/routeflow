import { LedgerError } from "@/lib/repo/ledgerCore";
import { NextRequest, NextResponse } from "next/server";
import { validHistoricalDay } from "@/lib/historicalEntry";
import { isQuantity } from "@/lib/inputChecks";
import { OWNER_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { onceAtomic } from "@/lib/repo/idempotency";
import { recordHistoricalStockMovement, type HistoricalStockKind } from "@/lib/repo/historicalStock";
import { StockError } from "@/lib/repo/stock";

const kinds = new Set(["adjustment", "count", "sample", "writeoff", "transfer"]);

export async function POST(req: NextRequest) {
  return onceAtomic(req, async () => {
    const guard = await requireRole(req, OWNER_ROLES);
    if (!guard.ok) return guard.response;
    const body = await req.json().catch(() => null);
    const { date, quantity, facilityId, productId, kind, batchId = null, destinationId = null } = body ?? {};
    const source = typeof body?.source === "string" ? body.source.trim() : "";
    const id = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
    if (!validHistoricalDay(date) || !isQuantity(quantity, 1_000_000_000) || !id(facilityId) || !id(productId) ||
      !kinds.has(kind) || (kind !== "adjustment" && quantity < 0) ||
      (kind !== "count" && quantity === 0) || (kind === "transfer" ? !id(destinationId) || destinationId === facilityId : destinationId !== null) ||
      (batchId !== null && !id(batchId)) || !source || source.length > 500) {
      return NextResponse.json({ ok: false, error: "اطلاعات حرکت تاریخی انبار معتبر نیست" }, { status: 400 });
    }
    try {
      const ids = await recordHistoricalStockMovement(guard.session, {
        date, quantity, facilityId, productId, kind: kind as HistoricalStockKind, batchId, destinationId, source,
      });
      return ids === null
        ? NextResponse.json({ ok: false, error: "ثبت تاریخی در این تاریخ مجاز نیست" }, { status: 403 })
        : NextResponse.json({ ok: true, ids }, { status: 201 });
    } catch (error) {
      if (error instanceof StockError || error instanceof LedgerError) return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
      throw error;
    }
  });
}
