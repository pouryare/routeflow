import { NextRequest, NextResponse } from "next/server";
import { parseHistoricalSale } from "@/lib/historicalSale";
import { OWNER_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { HistoricalSaleError, processHistoricalSale } from "@/lib/repo/historicalSales";
import { LedgerError } from "@/lib/repo/ledgerCore";
import { PaymentError } from "@/lib/repo/payments";
import { StockError } from "@/lib/repo/stock";
import { onceAtomic } from "@/lib/repo/idempotency";

async function post(req: NextRequest) {
  const guard = await requireRole(req, OWNER_ROLES);
  if (!guard.ok) return guard.response;
  const body = await req.json().catch(() => null);
  const sale = parseHistoricalSale(body?.sale);
  if (!sale || typeof body?.preview !== "boolean") {
    return NextResponse.json({ ok: false, error: "اطلاعات فروش تاریخی نامعتبر است" }, { status: 400 });
  }
  try {
    return NextResponse.json({ ok: true, ...await processHistoricalSale(guard.session, sale, body.preview) });
  } catch (error) {
    if (error instanceof HistoricalSaleError || error instanceof LedgerError || error instanceof PaymentError || error instanceof StockError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
    }
    throw error;
  }
}

export const POST = (req: NextRequest) => onceAtomic(req, () => post(req));
