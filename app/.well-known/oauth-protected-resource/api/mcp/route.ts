import { integrationJson } from "@/lib/integrationHttp";
import { INTEGRATION_SCOPES } from "@/lib/integrationScopes";
import { mcpOAuthOrigin, mcpResource } from "@/lib/mcp/oauth";

export function GET() {
  const origin = mcpOAuthOrigin();
  return origin ? integrationJson({ resource: mcpResource(), authorization_servers: [origin],
    bearer_methods_supported: ["header"], scopes_supported: Object.keys(INTEGRATION_SCOPES) })
    : integrationJson({ error: "oauth_unavailable" },404);
}
