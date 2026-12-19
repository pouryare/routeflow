import { onceDraft } from "@/lib/repo/idempotency";
import { historicalDateRefusal } from "@/lib/historicalEntryHttp";
import { compressedJson } from "@/lib/httpCache";
import { cleanReason } from "@/lib/minOrder";
import { NextRequest, NextResponse } from "next/server";
import { isId } from "@/lib/inputChecks";
import { requireRole, orderFilter, canReachGroup, orgScopeId } from "@/lib/session";
import { activeUserWithRoleInOrg, findCustomerInOrg } from "@/lib/repo/orgRefs";
import { productInOrg } from "@/lib/repo/catalogueAdmin";
import { OrderError } from "@/lib/orders";
import { orderMixIn, ordersIn, placeOrder } from "@/lib/repo/routeAdapters";
import { thresholdsFor } from "@/lib/repo/thresholds";
import { parseOrderRequest } from "@/lib/orderRequest";
import { isOrderChannel } from "@/lib/orderChannel";
import { parseDiscountBody } from "@/lib/discounts";
import { DiscountError } from "@/lib/repo/discounts";
import { customerPriceHistory } from "@/lib/repo/customerPrices";
import { SELL_ROLES, MANAGE_ROLES, isVanRole } from "@/lib/roles";
import { customerUsualBasket } from "@/lib/repo/usualBasket";
import { recentOpenOrders } from "@/lib/repo/recentOpenOrders";
import { onboardingFor } from "@/lib/repo/onboarding";
import {
  LeadPromotionError,
  promoteLeadToCustomer,
  unpromoteLead,
  type Promotion,
} from "@/lib/repo/crm/conversion";
import { everySeq } from "@/lib/seq";
import { isFirstOrderToday } from "@/lib/repo/orderMilestones";

/** Who may read and place an order.
 *
 *  A راننده is here because in this app the driver is also the field sales rep, and the
 *  whole point of the lead work is that a sale can be written down at the door rather than
 *  reconstructed from memory later. Reading is safe to open up: `orderFilter` already
 *  scopes a driver to the orders on runs assigned to them, so listing costs them nothing
 *  they should not see.
 *
 *  Worth knowing for the next phase: that scope is runs, not authorship, so an order a
 *  driver places from a lead will not appear in this list until it is on a delivery run.
 *  A van order needs either its own scope rule or a "my orders" read that follows
 *  salesperson_user_id -- deliberately not changed here. */
const CAN_SELL = SELL_ROLES;

export async function GET(req: NextRequest) {
  const guard = await requireRole(req, [...CAN_SELL]);
  if (!guard.ok) return guard.response;

  const url = new URL(req.url);
  const customerId = url.searchParams.get("customer");
  const status = url.searchParams.get("status");

  const limit = Number(url.searchParams.get("limit") ?? 200);
  if ((customerId && !isId(customerId)) || !Number.isInteger(limit) || limit < 1 || limit > 1000) {
    return NextResponse.json({ ok: false, error: "پارامتر نامعتبر است" }, { status: 400 });
  }

  const scope = orderFilter(guard.session);
  const orders = await ordersIn(scope, {
    customerId: customerId ? Number(customerId) : undefined,
    status: status ?? undefined,
    limit,
  });

  // Additive, and only when a customer is named: what that shop habitually buys is the
  // question the map's customer panel asks, and it is meaningless across all customers.
  const products = customerId
    ? await orderMixIn(scope, Number(customerId))
    : [];

  // F89: the last prices this shop paid per product and pack, beside the list price then.
  const prices = customerId ? await customerPriceHistory(scope, Number(customerId)) : [];

  // F58: the lines this shop orders most of the time, for the repeat-order flow.
  const usual = customerId ? await customerUsualBasket(scope, Number(customerId)) : [];

  // F72: open orders from the last 24 hours, so order entry can ask before a double entry.
  const recent_open = customerId ? await recentOpenOrders(scope, Number(customerId), (await thresholdsFor(guard.session.organizationId)).duplicate_order_hours) : [];

  // F40: what a new customer is still missing before the first delivery (a warning only).
  const org = orgScopeId(guard.session);
  const onboarding = customerId && org !== null ? await onboardingFor(org, Number(customerId)) : null;

  return compressedJson(req, { ok: true, orders, products, prices, usual, recent_open, onboarding });
}

async function post(req: NextRequest) {
  const guard = await requireRole(req, [...CAN_SELL]);
  if (!guard.ok) return guard.response;
  const session = guard.session;

  const body = (await req.json().catch(() => null)) as {
    customer_id?: unknown;
    lead_location_id?: unknown;
    order_date?: unknown;
    requested_day?: unknown;
    requested_kind?: unknown;
    salesperson_user_id?: unknown;
    notes?: unknown;
    channel?: unknown;
    credit_override?: unknown;
    below_min_reason?: unknown;
    waive_uplift_reason?: unknown;
    discount?: unknown;
    lines?: unknown;
  } | null;

  const parsed = parseOrderRequest(body);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const discountBody = parseDiscountBody(body?.discount);
  if (!discountBody.ok) return NextResponse.json({ ok: false, error: discountBody.error }, { status: 400 });
  const { orderDate, requestedDay, kind, lines } = parsed;
  const historicalRefusal = await historicalDateRefusal(session, orderDate);
  if (historicalRefusal) return historicalRefusal;
  if (body?.channel != null && !isOrderChannel(body.channel)) return NextResponse.json({ ok: false, error: "راه ثبت سفارش نامعتبر است" }, { status: 400 });
  // F85: a driver's order is raised at the door; for everyone else the form asks (empty when skipped).
  const channel = isOrderChannel(body?.channel) ? body.channel : isVanRole(session.role) ? "driver" : null;

  // Rule 1: a lead becomes a customer when it buys. Until this existed, a pin could not
  // receive an order at all -- the route required a customers.id and a lead lives in
  // saved_locations -- so a driver who closed a sale at the door had nowhere to put it.
  //
  // The promotion runs before createOrder, not inside it. createOrder reads the customer for
  // its credit check and then opens its own BEGIN IMMEDIATE, so a customer has to exist
  // first; moving that read inside the transaction would mean restructuring the order core,
  // which also carries commission. So the promotion is its own small step and, if the order
  // then fails, unpromoteLead puts the customer back. That keeps "no customer without a
  // purchase behind it" true without touching how orders are written.
  const leadLocationId = body?.lead_location_id == null ? null : Number(body.lead_location_id);
  let promotion: Promotion | null = null;
  if (leadLocationId !== null) {
    if (!Number.isInteger(leadLocationId)) {
      return NextResponse.json({ ok: false, error: "شناسه مکان نامعتبر است" }, { status: 400 });
    }
    try {
      promotion = await promoteLeadToCustomer(session.organizationId, leadLocationId, session);
    } catch (e) {
      if (e instanceof LeadPromotionError) {
        return NextResponse.json({ ok: false, error: e.message }, { status: e.status });
      }
      throw e;
    }
  }

  // The customer must be this company's: a customer with no group is reachable by group alone.
  const customer = await findCustomerInOrg(promotion ? promotion.customerId : Number(body?.customer_id), orgScopeId(session));

  // 404 rather than 403 for a customer in another group -- a 403 would confirm the row
  // exists, which is the thing being withheld. Same rule as everywhere else here.
  if (!customer || !await canReachGroup(session, customer.group_id)) {
    if (promotion) await unpromoteLead(session.organizationId, promotion);
    return NextResponse.json({ ok: false, error: "مشتری پیدا نشد" }, { status: 404 });
  }

  // A فروشنده's order is always credited to them. Commission is paid off this column,
  // so letting the request name someone else would be a way to move money.
  const salespersonId =
    session.role === "phone_sales"
      ? session.user.id
      : body?.salesperson_user_id === undefined || body?.salesperson_user_id === null
        ? null
        : Number(body.salesperson_user_id);

  // The commission for this order is paid to this person, so they must be someone in THIS
  // organisation who can actually sell. Before, any user id was accepted -- including one from
  // another tenant -- which attached the order's commission to a stranger.
  if (salespersonId !== null) {
    const seller = await activeUserWithRoleInOrg(salespersonId, CAN_SELL, session.organizationId);
    if (!seller) {
      if (promotion) await unpromoteLead(session.organizationId, promotion);
      return NextResponse.json({ ok: false, error: "فروشندهٔ انتخاب‌شده معتبر نیست" }, { status: 400 });
    }
  }

  // And every product on it, for the same reason.
  if (!await everySeq(lines, async (line) => await productInOrg(Number(line.product_id), orgScopeId(session)))) {
    if (promotion) await unpromoteLead(session.organizationId, promotion);
    return NextResponse.json({ ok: false, error: "کالا پیدا نشد" }, { status: 400 });
  }

  try {
    const order = await placeOrder({
      customer_id: customer.id,
      order_date: orderDate,
      requested_day: requestedDay,
      requested_kind: kind,
      created_by: session.user.id,
      organization_id: session.user.organization_id,
      salesperson_user_id: salespersonId,
      credit_override_by: body?.credit_override ? session.user.id : null,
      min_order_toman: (await thresholdsFor(session.organizationId)).min_order_toman,
      day_order_limit: (await thresholdsFor(session.organizationId)).day_order_limit,
      over_day_limit_ok: MANAGE_ROLES.includes(session.role),
      below_min_reason: cleanReason(body?.below_min_reason),
      // F65: only a manager or owner may waive the small-quantity uplift, and the reason is kept on the order.
      waive_uplift: MANAGE_ROLES.includes(session.role) && cleanReason(body?.waive_uplift_reason) ? { reason: cleanReason(body?.waive_uplift_reason)!, by: session.user.id } : null,
      notes: typeof body?.notes === "string" ? body.notes : null,
      channel,
      // Asked for with the order; it waits for the manager or owner unless the rules let it through.
      discount: discountBody.discount
        ? { request: discountBody.discount, asker: { id: session.user.id, role: session.role } }
        : undefined,
      lines: lines.map((line) => ({
        product_id: Number(line.product_id),
        packaging_id: Number(line.packaging_id),
        packs: Number(line.packs),
        preorder: (line as { preorder?: unknown }).preorder === true,
      })),
    });
    return NextResponse.json({
      ok: true,
      ...order,
      // The order form fires its confetti on this.
      first_today: await isFirstOrderToday(session.user.id, session.user.organization_id),
      // Echoed back so the caller can tell a fresh promotion from one that already existed,
      // and can refresh the pin instead of adding a second copy of it to the pool.
      ...(promotion ? { customerId: promotion.customerId, promotedFromLead: true, leadCreated: promotion.created } : {}),
    }, { status: 201 });
  } catch (e) {
    // The promotion outlived the order, which would leave a customer who never bought --
    // exactly what rule 1 forbids. Put it back before reporting the failure.
    if (promotion) await unpromoteLead(session.organizationId, promotion);
    if (e instanceof OrderError || e instanceof DiscountError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: 400 });
    }
    throw e;
  }
}

export const POST = (req: NextRequest) => onceDraft(req, () => post(req));
