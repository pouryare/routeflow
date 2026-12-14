import { integrationJson } from "@/lib/integrationHttp";
import { INTEGRATION_SCOPES } from "@/lib/integrationScopes";
import { mcpOAuthOrigin } from "@/lib/mcp/oauth";

export function GET() {
  const issuer = mcpOAuthOrigin();
  return issuer ? integrationJson({ issuer, authorization_endpoint: `${issuer}/mcp/authorize`,
    token_endpoint: `${issuer}/api/mcp/oauth/token`, response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"], token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"], scopes_supported: Object.keys(INTEGRATION_SCOPES) })
    : integrationJson({ error: "oauth_unavailable" },404);
}
