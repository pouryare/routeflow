import { NextRequest, NextResponse } from "next/server";
import { isId } from "@/lib/inputChecks";
import { requireRole } from "@/lib/session";
import {
  paymentVisibleTo,
  allocationsOfPayment,
  paymentAllocationEvents,
  replaceAllocations,
  voidPayment,
  selfVoidProblem,
  PaymentError,
} from "@/lib/repo/payments";
import { MANAGE_ROLES } from "@/lib/roles";
import { openOrdersOf } from "@/lib/repo/routeAdapters";
import { guardStepUp } from "@/lib/repo/stepUp";

export async function GET(req: NextRequest, ctx: RouteContext<"/api/payments/[id]">) {
  const guard = await requireRole(req, [...MANAGE_ROLES, "phone_sales"]);
  if (!guard.ok) return guard.response;

  const { id } = await ctx.params;
  if (!isId(id)) return NextResponse.json({ ok: false, error: "شناسه نامعتبر است" }, { status: 400 });
  const payment = await paymentVisibleTo(guard.session, Number(id));
  if (!payment) return NextResponse.json({ ok: false, error: "یافت نشد" }, { status: 404 });

  if (req.nextUrl.searchParams.get("view") === "detail") {
    return NextResponse.json({ ok: true, payment, allocations: await paymentAllocationEvents(payment.id) },
      { headers: { "Cache-Control": "no-store" } });
  }

  return NextResponse.json({
    ok: true,
    payment,
    allocations: await allocationsOfPayment(guard.session.organizationId, Number(id)),
    /* The customer's open orders, so the allocation picker has something to offer. Sent
       with the payment rather than as its own endpoint: the editor always needs both, and
       two round trips that could disagree about the payment's customer are worse than one. */
    openOrders: MANAGE_ROLES.includes(guard.session.role) ? await openOrdersOf(
      guard.session.organizationId,
      payment.customer_id
    ) : [],
  });
}

export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/payments/[id]">) {
  const guard = await requireRole(req, MANAGE_ROLES);
  if (!guard.ok) return guard.response;
  const stepUp = await guardStepUp(req, guard.session, "payment_edit");
  if (stepUp) return stepUp;

  const { id } = await ctx.params;
  if (!isId(id)) return NextResponse.json({ ok: false, error: "شناسه نامعتبر است" }, { status: 400 });
  const paymentId = Number(id);
  if (!await paymentVisibleTo(guard.session, paymentId)) {
    return NextResponse.json({ ok: false, error: "یافت نشد" }, { status: 404 });
  }

  const body = (await req.json().catch(() => null)) as {
    allocations?: { order_id: number | null; amount_toman: number }[];
  } | null;
  if (!body?.allocations) {
    return NextResponse.json({ ok: false, error: "تخصیص‌ها لازم است" }, { status: 400 });
  }

  try {
    // The repo re-reads the payment under its own organization scope, so a hand-crafted id
    // from another tenant still fails there rather than only here.
    await replaceAllocations(guard.session.organizationId, paymentId, body.allocations);
    return NextResponse.json({
      ok: true,
      allocations: await allocationsOfPayment(guard.session.organizationId, paymentId),
    });
  } catch (e) {
    if (e instanceof PaymentError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: 409 });
    }
    throw e;
  }
}

export async function POST(req: NextRequest, ctx: RouteContext<"/api/payments/[id]">) {
  /* E5: a salesperson may void the payment they took themselves, inside the owner's window, with a reason; a manager
     may void any (and is asked for the authenticator code as before). */
  const guard = await requireRole(req, [...MANAGE_ROLES, "phone_sales"]);
  if (!guard.ok) return guard.response;
  const isManager = MANAGE_ROLES.includes(guard.session.role);
  if (isManager) {
    const stepUp = await guardStepUp(req, guard.session, "payment_edit");
    if (stepUp) return stepUp;
  }

  const { id } = await ctx.params;
  if (!isId(id)) return NextResponse.json({ ok: false, error: "شناسه نامعتبر است" }, { status: 400 });
  if (req.nextUrl.searchParams.get("action") !== "void") {
    return NextResponse.json({ ok: false, error: "کنش نامعتبر است" }, { status: 400 });
  }
  const body = (await req.json().catch(() => null)) as { reason?: string } | null;
  if (!body?.reason) {
    return NextResponse.json({ ok: false, error: "دلیل ابطال لازم است" }, { status: 400 });
  }

  // A payment in another org reads as not found -- but we only learn that from the
  // repo, which throws the same PaymentError for "gone" and "already void". Check
  // existence first so a genuine 404 is not reported as 409.
  if (!await paymentVisibleTo(guard.session, Number(id))) {
    return NextResponse.json({ ok: false, error: "یافت نشد" }, { status: 404 });
  }

  if (!isManager) {
    const problem = await selfVoidProblem(guard.session.organizationId, Number(id), guard.session.user.id);
    if (problem) return NextResponse.json({ ok: false, error: problem }, { status: 403 });
  }

  try {
    await voidPayment(guard.session.organizationId, Number(id), guard.session.user.id, body.reason);
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof PaymentError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: 409 });
    }
    throw e;
  }
}
