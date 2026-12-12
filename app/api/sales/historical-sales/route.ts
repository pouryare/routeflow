import { NextRequest, NextResponse } from "next/server";
import { parseHistoricalSale } from "@/lib/historicalSale";
import { OWNER_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { HistoricalSaleError, processHistoricalSale, processHistoricalSalesBatch } from "@/lib/repo/historicalSales";
import { LedgerError } from "@/lib/repo/ledgerCore";
import { PaymentError } from "@/lib/repo/payments";
import { StockError } from "@/lib/repo/stock";
import { onceAtomic } from "@/lib/repo/idempotency";

async function post(req: NextRequest) {
  const guard = await requireRole(req, OWNER_ROLES);
  if (!guard.ok) return guard.response;
  const body = await req.json().catch(() => null) as { sale?: unknown; sales?: unknown; preview?: unknown } | null;
  const entries: unknown[] = Array.isArray(body?.sales) ? body.sales : [];
  const batch = entries.length <= 25 ? entries.map(value => parseHistoricalSale(value)).filter(value => value !== null) : [];
  const sale = parseHistoricalSale(body?.sale);
  if (typeof body?.preview !== "boolean" || (sale && body.sales !== undefined) ||
      (!sale && (body.sale !== undefined || batch.length === 0 || batch.length !== entries.length))) {
    return NextResponse.json({ ok: false, error: "اطلاعات فروش تاریخی نامعتبر است" }, { status: 400 });
  }
  try {
    const result = sale
      ? await processHistoricalSale(guard.session, sale, body.preview)
      : await processHistoricalSalesBatch(guard.session, batch, body.preview);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof HistoricalSaleError || error instanceof LedgerError || error instanceof PaymentError || error instanceof StockError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
    }
    throw error;
  }
}

export const POST = (req: NextRequest) => onceAtomic(req, () => post(req));
