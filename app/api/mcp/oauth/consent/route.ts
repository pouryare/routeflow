import { NextRequest, NextResponse } from "next/server";
import { requestHostname } from "@/lib/companyHost";
import { mcpGatewayHost } from "@/lib/mcp/gateway";
import { resolveHost } from "@/lib/repo/companyDomains";
import { withDbScope } from "@/lib/database/scope";
import { integrationJson, integrationText } from "@/lib/integrationHttp";
import { INTEGRATION_ROLES } from "@/lib/integrationScopes";
import { authorizationRequest, checkMcpConsent, mcpOAuthOrigin } from "@/lib/mcp/oauth";
import { integrationsEnabled } from "@/lib/repo/integrationKeys";
import { createMcpCode } from "@/lib/repo/mcpOAuth";
import { requireRole } from "@/lib/session";

export async function POST(req: NextRequest) {
  const gateway = mcpGatewayHost();
  const host = requestHostname(req.headers);
  const origin = gateway && host && host !== gateway ? `https://${host}` : mcpOAuthOrigin();
  if (!origin || req.headers.get("origin") !== origin || (gateway && (!host || host === gateway))) return integrationJson({ error: "invalid_request" },400);
  const guard = await requireRole(req,INTEGRATION_ROLES);
  if (!guard.ok) return guard.response;
  const { session } = guard;
  if (gateway) {
    const company = await withDbScope("system", () => resolveHost(host));
    if (company.kind !== "company" || company.organizationId !== session.organizationId) {
      return integrationJson({ error: "access_denied" },403);
    }
  }
  if (session.actorId !== undefined || session.user.must_change_password || !session.organizationId) return integrationJson({ error: "access_denied" },403);
  const raw = await integrationText(req,8192);
  if (raw === null) return integrationJson({ error: "invalid_request" },400);
  const form = new URLSearchParams(raw);
  const request = authorizationRequest(form,session);
  if (!request || !checkMcpConsent(session,request,form.get("proof") ?? "")) return integrationJson({ error: "invalid_request" },400);
  return withDbScope(`org:${session.organizationId}`, async () => {
    const callback = new URL(request.redirectUri);
    callback.searchParams.set("state",request.state);
    if (form.get("decision") !== "approve" || !await integrationsEnabled(session.organizationId)) callback.searchParams.set("error","access_denied");
    else callback.searchParams.set("code",await createMcpCode(session,request));
    const response = consentResponse(req,callback);
    response.headers.set("Cache-Control","no-store");
    response.headers.set("Referrer-Policy","no-referrer");
    return response;
  });
}


function consentResponse(req: NextRequest, callback: URL) {
  const accept = req.headers.get("accept") ?? "";
  if (accept === "application/json") return integrationJson({ redirectTo:callback.href });
  if (!accept.includes("text/html")) return NextResponse.redirect(callback,303);
  // A plain HTML form must finish on the same origin under the app's CSP.
  const href = callback.href.replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");
  return new NextResponse(`<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>اتصال MCP</title>
<main><h1>اتصال MCP</h1><a rel="noreferrer" href="${href}">بازگشت به دستیار</a></main></html>`,
    { headers: { "Content-Type":"text/html; charset=utf-8" } });
}
