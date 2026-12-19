import { NextRequest, NextResponse } from "next/server";
import { validUuid } from "@/lib/launch/inputs";
import { DataIOError, MAX_UPLOAD_BYTES } from "@/lib/repo/dataIO";
import { LaunchError } from "@/lib/repo/launchSetup";
import { launchWorkbook, previewLaunchWorkbook, stageLaunchWorkbook } from "@/lib/repo/launchWorkbook";
import { requireRole } from "@/lib/session";
import { receiveUpload } from "@/lib/uploads/receive";

export async function GET(req: NextRequest) {
  const guard = await requireRole(req,["owner"]);
  if (!guard.ok) return guard.response;
  const setup = req.nextUrl.searchParams.get("setupId");
  if (guard.session.actorId !== undefined || !validUuid(setup)) return NextResponse.json({ ok:false },{ status:403 });
  try {
    const bytes = await launchWorkbook(guard.session.organizationId,guard.session.user.id,setup);
    return new NextResponse(new Uint8Array(bytes),{ headers:{
      "Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition":'attachment; filename="routeflow-opening.xlsx"',
    } });
  } catch (error) {
    if (error instanceof LaunchError) return NextResponse.json({ ok:false,error:error.message },{ status:409 });
    throw error;
  }
}

export async function POST(req: NextRequest) {
  const guard = await requireRole(req,["owner"]);
  if (!guard.ok) return guard.response;
  if (guard.session.actorId !== undefined) return NextResponse.json({ ok:false },{ status:403 });
  return receiveUpload(req,guard.session,MAX_UPLOAD_BYTES,async request => {
    const body = await request.formData().catch(() => null);
    const file = body?.get("file");
    const setup = body?.get("setupId");
    if (!(file instanceof File) || file.size > MAX_UPLOAD_BYTES || !validUuid(setup)) return NextResponse.json({ ok:false },{ status:400 });
    try {
      const { organizationId: org,user } = guard.session;
      const preview = await previewLaunchWorkbook(org,user.id,setup,Buffer.from(await file.arrayBuffer()),file.name);
      if (body?.get("action") === "stage") {
        if (body.get("fingerprint") !== preview.fingerprint || body.get("revision") !== String(preview.revision)) {
          throw new LaunchError("فایل یا پیش‌نویس تغییر کرده است؛ دوباره پیش‌نمایش بگیرید");
        }
        return NextResponse.json({ ok:true, count:await stageLaunchWorkbook(org,user.id,setup,preview) });
      }
      return NextResponse.json({ ok:true, fingerprint:preview.fingerprint,revision:preview.revision,issues:preview.issues,
        count:preview.entries.length, rows:preview.entries.slice(0,40) });
    } catch (error) {
      if (error instanceof LaunchError || error instanceof DataIOError) {
        return NextResponse.json({ ok:false,error:error.message },{ status:error instanceof DataIOError ? error.status : 409 });
      }
      throw error;
    }
  });
}
