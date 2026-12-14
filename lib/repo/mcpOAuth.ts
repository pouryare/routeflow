import { createHash, randomBytes } from "node:crypto";
import { withDbScope } from "@/lib/database/scope";
import { getDb, type UserRow } from "@/lib/db";
import { integrationScopesFor, type IntegrationScope } from "@/lib/integrationScopes";
import { MCP_ACCESS_SECONDS, pkceChallenge, type AuthorizationRequest, type refreshRequest, type tokenRequest } from "@/lib/mcp/oauth";
import type { Role } from "@/lib/roles";
import { scopedUserSession, type Session } from "@/lib/session";
import { issueIntegrationKey } from "./integrationKeys";

const REFRESH_MILLIS = 30 * 86_400_000;
const randomSecret = () => randomBytes(32).toString("base64url");
const newRefreshToken = (id: string) => `rfr_${id}.${randomSecret()}`;
const digest = (code: string) => createHash("sha256").update(code).digest("hex");

export async function createMcpCode(session: Session, request: AuthorizationRequest) {
  const code = randomSecret();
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
    const refreshToken = newRefreshToken(issued.id);
    await db.prepare(`UPDATE integration_keys SET mcp_client_id=?,mcp_refresh_hash=?,mcp_refresh_until=?
      WHERE id=?::uuid AND organization_id=?`).run(input.clientId,digest(refreshToken),
        new Date(Date.now()+REFRESH_MILLIS).toISOString(),issued.id,session.organizationId);
    return oauthTokens(issued.key,refreshToken,grant_scopes);
  }));
}


function oauthTokens(access: string, refresh: string, scopes: IntegrationScope[]) {
  return { access_token:access, refresh_token:refresh, token_type:"Bearer", expires_in:MCP_ACCESS_SECONDS, scope:scopes.join(" ") };
}

export async function rotateMcpToken(input: NonNullable<ReturnType<typeof refreshRequest>>) {
  const db = getDb();
  return withDbScope("system", () => db.tx(async () => {
    const now = Date.now();
    const grant = await db.prepare(`SELECT k.organization_id,k.role,k.scopes,k.mcp_refresh_until,
        COALESCE((SELECT array_agg(role) FROM active_user_roles WHERE user_id=u.id),ARRAY[u.role]) AS held_roles
      FROM integration_keys k JOIN users u ON u.id=k.user_id AND u.organization_id=k.organization_id
      JOIN organizations o ON o.id=k.organization_id
      WHERE k.id=?::uuid AND k.mcp_client_id=? AND k.mcp_resource=? AND k.mcp_refresh_hash=?
        AND k.mcp_refresh_until>? AND k.revoked_at IS NULL AND k.token_version=u.token_version
        AND u.active=1 AND u.must_change_password=0 AND o.active=1 AND o.integrations_enabled
      FOR UPDATE OF k FOR SHARE OF u,o`).get(input.keyId,input.clientId,input.resource,digest(input.refreshToken),new Date(now).toISOString()) as
      { organization_id:number; role:Role; scopes:IntegrationScope[]; mcp_refresh_until:string; held_roles:Role[] } | undefined;
    if (!grant || !grant.held_roles.includes(grant.role) || !grant.scopes.every(scope => integrationScopesFor(grant.role).includes(scope))) return null;
    const access = `rfk_${randomSecret()}`, refresh = newRefreshToken(input.keyId);
    const expires = new Date(Math.min(Date.parse(grant.mcp_refresh_until),now + MCP_ACCESS_SECONDS*1000));
    await db.prepare(`UPDATE integration_keys SET token_hash=?,expires_at=?,mcp_refresh_hash=?
      WHERE id=?::uuid AND organization_id=?`).run(digest(access),expires.toISOString(),digest(refresh),input.keyId,grant.organization_id);
    return { ...oauthTokens(access,refresh,grant.scopes), expires_in:Math.floor((expires.getTime()-now)/1000) };
  }));
}
