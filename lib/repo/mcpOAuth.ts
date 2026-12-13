import { createHash, randomBytes } from "node:crypto";
import { withDbScope } from "@/lib/database/scope";
import { getDb, type UserRow } from "@/lib/db";
import { integrationScopesFor, type IntegrationScope } from "@/lib/integrationScopes";
import { MCP_ACCESS_SECONDS, pkceChallenge, type AuthorizationRequest, type tokenRequest } from "@/lib/mcp/oauth";
import type { Role } from "@/lib/roles";
import { scopedUserSession, type Session } from "@/lib/session";
import { issueIntegrationKey } from "./integrationKeys";

const digest = (code: string) => createHash("sha256").update(code).digest("hex");

export async function createMcpCode(session: Session, request: AuthorizationRequest) {
  const code = randomBytes(32).toString("base64url");
  await getDb().prepare(`INSERT INTO mcp_authorization_codes
    (code_hash,organization_id,user_id,role,token_version,client_id,redirect_uri,resource,challenge,scopes,expires_at)
    VALUES (?,?,?,?,?,?,?,?,?,ARRAY(SELECT jsonb_array_elements_text(?::jsonb)),?)`).run(
      digest(code), session.organizationId, session.user.id, session.role, session.user.token_version,
      request.clientId, request.redirectUri, request.resource, request.challenge, JSON.stringify(request.scopes),
      new Date(Date.now() + 120_000).toISOString(),
    );
  return code;
}

export async function redeemMcpCode(input: NonNullable<ReturnType<typeof tokenRequest>>) {
  const db = getDb();
  return withDbScope("system", () => db.tx(async () => {
    const row = await db.prepare(`SELECT u.*,c.role AS grant_role,c.scopes AS grant_scopes,
        ARRAY(SELECT role FROM active_user_roles WHERE user_id=u.id) AS held_roles
      FROM mcp_authorization_codes c JOIN users u ON u.id=c.user_id AND u.organization_id=c.organization_id
      WHERE c.code_hash=? AND c.client_id=? AND c.redirect_uri=? AND c.resource=? AND c.challenge=?
        AND c.consumed_at IS NULL AND c.expires_at>? AND c.token_version=u.token_version
        AND u.active=1 AND u.must_change_password=0 FOR UPDATE OF c`)
      .get(digest(input.code),input.clientId,input.redirectUri,input.resource,pkceChallenge(input.verifier),new Date().toISOString()) as
      (UserRow & { grant_role: Role; grant_scopes: IntegrationScope[]; held_roles: Role[] }) | undefined;
    if (!row) return null;
    const { grant_role,grant_scopes,held_roles,...user } = row;
    const roles = held_roles.length ? held_roles : [user.role as Role];
    const allowed = integrationScopesFor(grant_role);
    if (!roles.includes(grant_role) || !grant_scopes.every(scope => allowed.includes(scope))) return null;
    const session = await scopedUserSession(user,grant_role,roles);
    const issued = await issueIntegrationKey(session,`MCP · ${input.clientName}`,grant_scopes,MCP_ACCESS_SECONDS/86_400,input.resource);
    if (!issued) return null;
    await db.prepare("UPDATE mcp_authorization_codes SET consumed_at=? WHERE code_hash=?")
      .run(new Date().toISOString(),digest(input.code));
    return { access_token: issued.key, token_type: "Bearer", expires_in: MCP_ACCESS_SECONDS, scope: grant_scopes.join(" ") };
  }));
}
