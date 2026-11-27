import { NextRequest, NextResponse } from "next/server";
import { getDb, type UserRow } from "@/lib/db";
import { deactivateUser, findUserInOrg, otherActiveOwners, updateUser } from "@/lib/repo/usersAdmin";
import { setRoles } from "@/lib/repo/userRoles";
import { planUserPatch } from "@/lib/userPatchPlan";
import { requireRole } from "@/lib/session";
import { OWNER_ROLES } from "@/lib/roles";
import { guardStepUp } from "@/lib/repo/stepUp";
import { loanBalanceOf } from "@/lib/repo/staffLoans";

/** Two concurrent edits to different owners must agree on who is still active. */
async function lockOwnerChanges(organizationId: number) {
  await getDb().prepare("SELECT pg_advisory_xact_lock(hashtext('admin_users_owner'), hashtext(?))").get(String(organizationId));
}

/** Would this change leave this organisation with no active owner? (Another company's owners do not count.)
 *
 *  The only way back from that is scripts/create-user.mjs over SSH, so it is worth one
 *  extra query on every account edit. */
async function wouldStrandTheApp(target: UserRow, becomingNonOwner: boolean): Promise<boolean> {
  if (target.role !== "owner" || !target.active || !becomingNonOwner) return false;
  return await otherActiveOwners(target.id, target.organization_id) === 0;
}

export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/admin/users/[id]">) {
  const guard = await requireRole(req, OWNER_ROLES);
  if (!guard.ok) return guard.response;
  const stepUp = await guardStepUp(req, guard.session, "user_change");
  if (stepUp) return stepUp;

  const { id } = await ctx.params;
  const userId = Number(id);
  if (!Number.isInteger(userId)) {
    return NextResponse.json({ ok: false, error: "شناسه نامعتبر است" }, { status: 400 });
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  try {
    return await getDb().tx(async () => {
      if (body?.roles !== undefined || body?.role !== undefined || body?.active !== undefined) {
        await lockOwnerChanges(guard.session.organizationId);
      }
      // Serialize edits to the user row and its role assignments together.
      const target = await findUserInOrg(userId, guard.session.organizationId, true);
      if (!target) return NextResponse.json({ ok: false, error: "کاربر پیدا نشد" }, { status: 404 });

      const plan = await planUserPatch(body, target, guard.session.organizationId, guard.session.user.id);
      if (!plan.ok) return NextResponse.json({ ok: false, error: plan.error }, { status: plan.status });
      await updateUser(userId, guard.session.organizationId, plan.sets, plan.values);
      if (plan.roles) await setRoles(userId, plan.roles);
      return NextResponse.json({ ok: true });
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "خطا";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/admin/users/[id]">) {
  const guard = await requireRole(req, OWNER_ROLES);
  if (!guard.ok) return guard.response;
  const stepUp = await guardStepUp(req, guard.session, "user_change");
  if (stepUp) return stepUp;

  const { id } = await ctx.params;
  const userId = Number(id);
  if (!Number.isInteger(userId)) {
    return NextResponse.json({ ok: false, error: "شناسه نامعتبر است" }, { status: 400 });
  }

  return getDb().tx(async () => {
    await lockOwnerChanges(guard.session.organizationId);
    const target = await findUserInOrg(userId, guard.session.organizationId, true);
    if (!target) return NextResponse.json({ ok: false, error: "کاربر پیدا نشد" }, { status: 404 });

    if (await wouldStrandTheApp(target, true)) {
      return NextResponse.json(
        { ok: false, error: "این تنها مالک فعال است. اول یک مالک دیگر بسازید." },
        { status: 409 }
      );
    }

    const owes = await loanBalanceOf(guard.session.organizationId, userId);
    if (owes > 0) return NextResponse.json({ ok: false, error: "این نفر به شرکت بدهکار است؛ اول وام را تسویه یا ببخشید" }, { status: 409 });
    await deactivateUser(userId, guard.session.organizationId);
    return NextResponse.json({ ok: true, deactivated: true });
  });
}
