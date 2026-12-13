import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { INTEGRATION_SCOPES } from "@/lib/integrationScopes";
import { authorizationRequest, signMcpConsent } from "@/lib/mcp/oauth";
import { integrationsEnabled } from "@/lib/repo/integrationKeys";
import { getSessionFromCookies } from "@/lib/session";
import { Icon } from "@/components/meridian/Icon";

export const dynamic = "force-dynamic";

export default async function McpAuthorize({ searchParams }: { searchParams: Promise<Record<string,string | string[] | undefined>> }) {
  const session = await getSessionFromCookies((await cookies()).get(COOKIE_NAME)?.value);
  const params = new URLSearchParams();
  for (const [key,value] of Object.entries(await searchParams)) if (typeof value === "string") params.set(key,value);
  if (!session) redirect(`/login?next=${encodeURIComponent(`/mcp/authorize?${params}`)}`);
  const request = authorizationRequest(params,session);
  if (!request || session.actorId !== undefined || session.user.must_change_password || !await integrationsEnabled(session.organizationId)) {
    return <main className="p-4" dir="rtl">درخواست اتصال MCP معتبر نیست یا دسترسی API شرکت خاموش است.</main>;
  }
  return <main className="mx-auto grid max-w-lg gap-3 p-4" dir="rtl">
    <h1>اتصال {request.clientName} به RouteFlow</h1>
    <p>{session.user.display_name} · مجوز اتصال تا یک ساعت معتبر است.</p>
    <ul>{request.scopes.map(scope => <li key={scope}>{INTEGRATION_SCOPES[scope]}</li>)}</ul>
    <form method="post" action="/api/mcp/oauth/consent" className="flex flex-wrap gap-2">
      {[...params.entries()].filter(([key]) => ["client_id","redirect_uri","resource","response_type","code_challenge_method","code_challenge","scope","state"].includes(key))
        .map(([key,value]) => <input key={key} type="hidden" name={key} value={value} />)}
      <input type="hidden" name="proof" value={signMcpConsent(session,request)} />
      <button name="decision" value="approve" type="submit" className="btn primary touch"><Icon name="check" /> تأیید اتصال MCP</button>
      <button name="decision" value="deny" type="submit" className="btn touch"><Icon name="x" /> رد اتصال MCP</button>
    </form>
  </main>;
}
