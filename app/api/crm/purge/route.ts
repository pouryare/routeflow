import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { withDbActor, withDbScope } from "@/lib/database/scope";
import { isId } from "@/lib/inputChecks";
import { executeCrmPurge, previewCrmPurge } from "@/lib/repo/crm/purge";
import { onceAtomic } from "@/lib/repo/idempotency";
import { OWNER_ROLES, isPlatformOwner } from "@/lib/roles";
import { requireRole } from "@/lib/session";

const reply = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });
const changed = () => reply("داده‌ها تغییر کرده‌اند یا مهلت تأیید گذشته است؛ دوباره پیش‌نمایش بگیرید.", 409);

export async function POST(req: NextRequest) {
  const guard = await requireRole(req, OWNER_ROLES);
  if (!guard.ok) return guard.response;
  const { session } = guard;
  if (isPlatformOwner(session.role) || session.actorId != null || session.user.organization_id !== session.organizationId) {
    return reply("برای حذف همیشگی با حساب مالک شرکت وارد شوید.", 403);
  }
  const body = await req.json().catch(() => null);
  const target = body?.target === "all" ? "all"
    : typeof body?.target === "number" && isId(String(body.target)) ? body.target : null;
  if (target === null) return reply("پروندهٔ مورد نظر را مشخص کنید.", 400);

  const org = session.organizationId;
  const user = session.user.id;
  return withDbScope(`org:${org}`, () => withDbActor(String(user), async () => {
    if (body.preview === true) {
      const plan = await previewCrmPurge(org, user, target);
      if (!plan) return reply("پرونده‌ای برای حذف پیدا نشد.", 404);
      return NextResponse.json(plan, { headers: { "Cache-Control": "no-store" } });
    }

    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    const phrase = target === "all" ? "حذف همه" : "حذف پرونده";
    if (body.typed !== phrase || typeof body.confirmation !== "string" || !reason || reason.length > 500) {
      return reply("عبارت تأیید و دلیل حذف را وارد کنید.", 400);
    }
    const requestId = req.headers.get("Idempotency-Key") ?? "";
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) return reply("شناسهٔ یکتای درخواست لازم است.", 400);

    const key = createHash("sha256").update(JSON.stringify(["crm-customer-purge", user, requestId])).digest("hex");
    const fingerprint = createHash("sha256").update(JSON.stringify([target, body.confirmation, reason])).digest("hex");
    try {
      return await onceAtomic(req, async () => {
        const deleted = await executeCrmPurge(org, user, target, body.confirmation, reason);
        return deleted === null ? changed() : NextResponse.json({ deleted });
      }, { key, fingerprint });
    } catch (error) {
      if (error instanceof Error && "code" in error && ["23503", "40001", "40P01"].includes(String(error.code))) {
        return reply("رکورد مشترک یا تغییر هم‌زمان اجازهٔ حذف نداد. هیچ پرونده‌ای حذف نشد.", 409);
      }
      throw error;
    }
  }));
}
