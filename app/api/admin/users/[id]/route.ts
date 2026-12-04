import { NextRequest, NextResponse } from "next/server";
import type { UserRow } from "@/lib/database/types";
import { recordUserAccessChange } from "@/lib/repo/auditLog";
import { adminUserTransaction, deactivateUser, findUserInOrg, otherActiveOwners, updateUser } from "@/lib/repo/usersAdmin";
import { roleEndsFor, rolesFor, setRoles } from "@/lib/repo/userRoles";
import { planUserPatch } from "@/lib/userPatchPlan";
import { requireRole } from "@/lib/session";
import { userGroupIds } from "@/lib/userGroups";
import { OWNER_ROLES } from "@/lib/roles";
import { guardStepUp } from "@/lib/repo/stepUp";
import { loanBalanceOf } from "@/lib/repo/staffLoans";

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
    const changeManager = body?.direct_manager_id !== undefined;
    const lockOwners = changeManager || body?.roles !== undefined || body?.role !== undefined || body?.active !== undefined;
    return await adminUserTransaction(guard.session.organizationId, lockOwners, async () => {
      // Serialize edits to the user row and its role assignments together.
      const target = await findUserInOrg(userId, guard.session.organizationId, true);
      if (!target) return NextResponse.json({ ok: false, error: "کاربر پیدا نشد" }, { status: 404 });

      const plan = await planUserPatch(body, target, guard.session.organizationId, guard.session.user.id);
      if (!plan.ok) return NextResponse.json({ ok: false, error: plan.error, field: plan.field }, { status: plan.status });
      const changesAccess = !!plan.roles || body?.group_ids !== undefined || body?.group_id !== undefined;
      const previousRoles = changesAccess ? await rolesFor(userId) : [];
      const previousEnds = plan.roles ? await roleEndsFor(userId) : {};
      await updateUser(userId, guard.session.organizationId, plan.sets, plan.values);
      if (plan.roles) await setRoles(userId, plan.roles, plan.roleEnds);

      if (changesAccess || changeManager) {
        const updated = await findUserInOrg(userId, guard.session.organizationId);
        if (!updated) throw new Error("Edited user no longer exists");
        const oldRoles = (previousRoles.length ? previousRoles : [target.role]).sort();
        const newRoles = [...(plan.roles ?? oldRoles)].sort();
        const oldGroups = userGroupIds(target);
        const newGroups = userGroupIds(updated);
        const changes: Record<string, { old?: unknown; new: unknown }> = {};
        if (changeManager && target.direct_manager_id !== updated.direct_manager_id) {
          changes.direct_manager_id = { old: target.direct_manager_id, new: updated.direct_manager_id };
        }
        if (changesAccess && JSON.stringify(oldRoles) !== JSON.stringify(newRoles)) changes.roles = { old: oldRoles, new: newRoles };
        if (JSON.stringify(oldGroups) !== JSON.stringify(newGroups)) changes.group_ids = { old: oldGroups, new: newGroups };
        if (plan.roles && JSON.stringify(Object.entries(previousEnds).sort()) !== JSON.stringify(Object.entries(plan.roleEnds ?? {}).sort())) {
          changes.role_ends = { old: previousEnds, new: plan.roleEnds ?? {} };
        }
        if (Object.keys(changes).length) {
          if (typeof body?.reason === "string" && body.reason.trim()) changes.access_reason = { new: body.reason.trim().slice(0, 300) };
          await recordUserAccessChange({ organizationId: guard.session.organizationId, userId,
            actorId: guard.session.user.id, impersonatorId: guard.session.actorId, changes });
        }
      }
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

  return adminUserTransaction(guard.session.organizationId, true, async () => {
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
