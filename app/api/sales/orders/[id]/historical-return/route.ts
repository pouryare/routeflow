import { NextRequest, NextResponse } from "next/server";
import { validHistoricalDay } from "@/lib/historicalEntry";
import { OWNER_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { onceAtomic } from "@/lib/repo/idempotency";
import { recordHistoricalReturn, type ReturnSelection } from "@/lib/repo/historicalReturns";
import { LedgerError } from "@/lib/repo/ledgerCore";
import { StockError } from "@/lib/repo/stock";

function parseSelection(value: unknown): ReturnSelection | undefined | null {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return null;
  const input = value as ReturnSelection;
  if (!Array.isArray(input.lines) || input.lines.length === 0 || input.lines.length > 50 ||
      !Number.isSafeInteger(input.creditToman) || input.creditToman < 0 ||
      !Number.isSafeInteger(input.taxToman) || input.taxToman < 0) return null;
  const ids = new Set<number>();
  for (const line of input.lines) {
    if (!line || !Number.isSafeInteger(line.lineId) || line.lineId <= 0 || ids.has(line.lineId) ||
        !Number.isFinite(line.packs) || line.packs <= 0) return null;
    ids.add(line.lineId);
  }
  return input;
}

export async function POST(req: NextRequest, ctx: RouteContext<"/api/sales/orders/[id]/historical-return">) {
  return onceAtomic(req, async () => {
    const guard = await requireRole(req, OWNER_ROLES);
    if (!guard.ok) return guard.response;
    const { id } = await ctx.params;
    const body = await req.json().catch(() => null);
    const source = typeof body?.source === "string" ? body.source.trim() : "";
    const selection = parseSelection(body?.selection);
    if (selection === null || !/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0 ||
        !validHistoricalDay(body?.date) || !source || source.length > 500) {
      return NextResponse.json({ ok: false, error: "تاریخ و منبع برگشت تاریخی را وارد کنید" }, { status: 400 });
    }
    try {
      const deliveryId = await recordHistoricalReturn(guard.session, Number(id), body.date, source, selection);
      return deliveryId === null
        ? NextResponse.json({ ok: false, error: "ثبت تاریخی در این تاریخ مجاز نیست" }, { status: 403 })
        : NextResponse.json({ ok: true, deliveryId });
    } catch (error) {
      if (error instanceof StockError || error instanceof LedgerError) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
      }
      throw error;
    }
  });
}
