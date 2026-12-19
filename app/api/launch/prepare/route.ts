import { NextRequest,NextResponse } from "next/server";
import { launchIntegrationPrepare,launchIntegrationRead } from "@/lib/repo/launchIntegration";
import { LaunchError } from "@/lib/repo/launchSetup";
import { requireRole } from "@/lib/session";

export async function GET(req:NextRequest) {
  const guard = await requireRole(req,["owner"]);
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json({ ok:true,...await launchIntegrationRead(guard.session,req.nextUrl.searchParams.get("day") ?? undefined) });
  } catch (error) {
    if (error instanceof LaunchError) return NextResponse.json({ ok:false,error:error.message },{ status:409 });
    throw error;
  }
}

export async function POST(req:NextRequest) {
  const guard = await requireRole(req,["owner"]);
  if (!guard.ok) return guard.response;
  const body = await req.json().catch(() => null) as Record<string,unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ ok:false },{ status:400 });
  try {
    return NextResponse.json({ ok:true,result:await launchIntegrationPrepare(guard.session,body) });
  } catch (error) {
    if (error instanceof LaunchError) return NextResponse.json({ ok:false,error:error.message },{ status:409 });
    throw error;
  }
}
