import { NextRequest, NextResponse } from "next/server";
import { validHistoricalDay } from "@/lib/historicalEntry";
import { isToman } from "@/lib/money";
import { OWNER_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { onceAtomic } from "@/lib/repo/idempotency";
import { recordHistoricalRefund } from "@/lib/repo/historicalRefunds";
import { LedgerError } from "@/lib/repo/ledgerCore";
import { PaymentError } from "@/lib/repo/payments";

export async function POST(req: NextRequest, ctx: RouteContext<"/api/sales/orders/[id]/historical-refund">) {
  return onceAtomic(req, async () => {
    const guard = await requireRole(req, OWNER_ROLES);
    if (!guard.ok) return guard.response;
    const rawId = (await ctx.params).id;
    const orderId = Number(rawId);
    const body = await req.json().catch(() => null);
    const source = typeof body?.source === "string" ? body.source.trim() : "";
    if (!/^\d+$/.test(rawId) || !Number.isSafeInteger(orderId) || orderId <= 0 ||
      !Number.isSafeInteger(body?.paymentId) || body.paymentId <= 0 || !isToman(body?.amount) || body.amount <= 0 ||
      !validHistoricalDay(body?.date) || !source || source.length > 500) {
      return NextResponse.json({ ok: false, error: "اطلاعات استرداد تاریخی نامعتبر است" }, { status: 400 });
    }
    try {
      const id = await recordHistoricalRefund(guard.session, {
        orderId, paymentId: body.paymentId, amount: body.amount, date: body.date, source,
      });
      return id === null
        ? NextResponse.json({ ok: false, error: "ثبت تاریخی در این تاریخ مجاز نیست" }, { status: 403 })
        : NextResponse.json({ ok: true, id }, { status: 201 });
    } catch (error) {
      if (error instanceof LedgerError || error instanceof PaymentError) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
      }
      throw error;
    }
  });
}
