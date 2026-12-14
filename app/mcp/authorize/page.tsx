import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { INTEGRATION_SCOPES } from "@/lib/integrationScopes";
import { authorizationRequest, MCP_AUTHORIZATION_FIELDS, mcpAuthorizationParameters, mcpOAuthOrigin, signMcpConsent } from "@/lib/mcp/oauth";
import { normalizeHostname, requestHostname } from "@/lib/companyHost";
import { withDbScope } from "@/lib/database/scope";
import { isMcpGateway, mcpGatewayHost } from "@/lib/mcp/gateway";
import { activeCompanyName, resolveHost } from "@/lib/repo/companyDomains";
import { integrationsEnabled } from "@/lib/repo/integrationKeys";
import { getSessionFromCookies } from "@/lib/session";
import McpConsentForm from "@/components/McpConsentForm";
import { Icon } from "@/components/meridian/Icon";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connect an AI assistant" };

export default async function McpAuthorize({ searchParams }: { searchParams: Promise<Record<string,string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [key,value] of Object.entries(await searchParams)) if (typeof value === "string") params.set(key,value);
  const incoming = await headers();
  if (!mcpAuthorizationParameters(params)) return <main className="p-4" dir="rtl">درخواست اتصال MCP معتبر نیست.</main>;
  if (isMcpGateway(incoming)) return <CompanySignIn params={params} />;
  const session = await getSessionFromCookies((await cookies()).get(COOKIE_NAME)?.value);
  if (!session) redirect(`/login?next=${encodeURIComponent(`/mcp/authorize?${params}`)}`);
  const request = authorizationRequest(params,session);
  const company = await activeCompanyName(session.organizationId);
  const companyHost = mcpGatewayHost()
    ? await withDbScope("system", () => resolveHost(requestHostname(incoming)))
    : null;
  const wrongHost = companyHost && (companyHost.kind !== "company" || companyHost.organizationId !== session.organizationId);
  if (!request || !company || wrongHost || session.actorId !== undefined || session.user.must_change_password || !await integrationsEnabled(session.organizationId)) {
    return <main className="p-4" dir="rtl">درخواست اتصال MCP معتبر نیست یا دسترسی API شرکت خاموش است.</main>;
  }
  return <main className="mx-auto grid max-w-lg gap-3 p-4" dir="rtl">
    <h1>اتصال {request.clientName} به RouteFlow</h1>
    <p>{session.user.display_name} · {company} · دسترسی یک‌ساعته است و دستیار می‌تواند تا ۳۰ روز آن را تمدید کند.</p>
    <ul>{request.scopes.map(scope => <li key={scope}>{INTEGRATION_SCOPES[scope]}</li>)}</ul>
    <McpConsentForm fields={[
      ...[...params.entries()].filter(([key]) => MCP_AUTHORIZATION_FIELDS.includes(key)),
      ["proof", signMcpConsent(session,request)],
    ]} />
  </main>;
}


async function CompanySignIn({ params }: { params: URLSearchParams }) {
  const submitted = params.has("company");
  const host = normalizeHostname(params.get("company"));
  const fields = [...params.entries()].filter(([key]) => MCP_AUTHORIZATION_FIELDS.includes(key));
  if (host && host !== mcpGatewayHost()) {
    const company = await withDbScope("system", () => resolveHost(host));
    if (company.kind === "company") {
      const redirectTo = new URL("/mcp/authorize", `https://${host}`);
      redirectTo.search = new URLSearchParams(fields).toString();
      return <main className="mx-auto grid max-w-lg gap-3 p-4" dir="rtl">
        <h1>اتصال دستیار به RouteFlow</h1>
        <p>برای ادامه در سایت «{company.name}» وارد شوید.</p>
        <a href={redirectTo.href} referrerPolicy="no-referrer" className="btn primary touch justify-self-start">
          <Icon name="check" /> ادامه به سایت شرکت
        </a>
      </main>;
    }
  }
  return <main className="mx-auto grid max-w-lg gap-3 p-4" dir="rtl">
    <h1>اتصال دستیار به RouteFlow</h1>
    <p>نشانی RouteFlow شرکتتان را وارد کنید تا در همان سایت وارد شوید.</p>
    {submitted && <p role="alert">این نشانی برای شرکتی فعال ثبت نشده است.</p>}
    <form action={`${mcpOAuthOrigin()}/mcp/authorize`} method="get" className="grid gap-2">
      {fields.map(([key,value]) => <input key={key} type="hidden" name={key} value={value} />)}
      <label htmlFor="mcp-company">نشانی سایت شرکت</label>
      <input id="mcp-company" name="company" className="touch w-full" dir="ltr" inputMode="url" maxLength={253} required />
      <button type="submit" className="btn primary touch"><Icon name="check" /> ادامه به ورود شرکت</button>
    </form>
  </main>;
}
