import { createHash, randomBytes, randomUUID } from "node:crypto";
import { getDb, type UserRow } from "@/lib/db";
import { withDbScope } from "@/lib/database/scope";
import { integrationScopesFor, mcpScopesFor, type IntegrationScope } from "@/lib/integrationScopes";
import { scopedUserSession, type Session } from "@/lib/session";
import type { Role } from "@/lib/roles";

const digest = (key: string) => createHash("sha256").update(key).digest("hex");
const KEY_PATTERN = /^rfk_[A-Za-z0-9_-]{43}$/;

export type IntegrationKeySummary = {
  id: string; name: string; role: Role; scopes: IntegrationScope[];
  created_at: string; expires_at: string; last_used_at: string | null;
  revoked_at: string | null; user_id: number; username: string;
};

export async function integrationsEnabled(org: number) {
  const row = await getDb().prepare("SELECT integrations_enabled FROM organizations WHERE id=? AND active=1").get(org) as
    { integrations_enabled: number } | undefined;
  return Boolean(row?.integrations_enabled);
}

export async function setIntegrationsEnabled(org: number, enabled: boolean) {
  await getDb().prepare("UPDATE organizations SET integrations_enabled=? WHERE id=?").run(enabled, org);
}

export async function integrationKeys(org: number, userId: number | null) {
  return await getDb().prepare(`SELECT k.id,k.name,k.role,k.scopes,k.created_at,k.expires_at,k.last_used_at,k.revoked_at,
    k.user_id,u.username FROM integration_keys k JOIN users u ON u.id=k.user_id
    WHERE k.organization_id=? AND k.revoked_at IS NULL ${userId === null ? "" : "AND k.user_id=?"}
    ORDER BY k.created_at DESC`).all(...(userId === null ? [org] : [org, userId])) as unknown as IntegrationKeySummary[];
}

export async function issueIntegrationKey(session: Session, name: string, scopes: IntegrationScope[], expiresInDays: number, mcpResource: string | null = null) {
  const admitted = mcpResource ? mcpScopesFor(session.role) : integrationScopesFor(session.role);
  if (!scopes.length || !scopes.every(scope => admitted.includes(scope))) return null;
  const db = getDb();
  return db.tx(async () => {
    const org = session.organizationId;
    const company = await db.prepare("SELECT integrations_enabled FROM organizations WHERE id=? AND active=1 FOR SHARE")
      .get(org) as { integrations_enabled: number } | undefined;
    if (!company?.integrations_enabled) return null;
    const key = `rfk_${randomBytes(32).toString("base64url")}`;
    const id = randomUUID();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + expiresInDays * 86_400_000).toISOString();
    await db.prepare(`INSERT INTO integration_keys
      (id,organization_id,user_id,name,token_hash,role,scopes,token_version,created_at,expires_at,mcp_resource)
      VALUES (?::uuid,?,?,?,?,?,ARRAY(SELECT jsonb_array_elements_text(?::jsonb)),?,?,?,?)`)
      .run(id, org, session.user.id, name, digest(key), session.role, JSON.stringify(scopes), session.user.token_version, now, expiresAt, mcpResource);
    return { id, key, expiresAt };
  });
}

export async function revokeIntegrationKey(session: Session, id: string, companyWide: boolean) {
  const values = [new Date().toISOString(), session.user.id, session.organizationId, id];
  const result = await getDb().prepare(`UPDATE integration_keys SET revoked_at=?,revoked_by=?
    WHERE organization_id=? AND id=?::uuid AND revoked_at IS NULL ${companyWide ? "" : "AND user_id=?"}`)
    .run(...(companyWide ? values : [...values, session.user.id]));
  return result.changes === 1;
}

export async function renameIntegrationKey(session: Session, id: string, name: string) {
  const result = await getDb().prepare(`UPDATE integration_keys SET name=? WHERE organization_id=? AND user_id=?
    AND id=?::uuid AND revoked_at IS NULL AND mcp_resource IS NULL`).run(name,session.organizationId,session.user.id,id);
  return result.changes === 1;
}

export async function rotateIntegrationKey(session: Session, id: string) {
  const db = getDb();
  return db.tx(async () => {
    const existing = await db.prepare(`SELECT name,role,scopes,expires_at FROM integration_keys
      WHERE organization_id=? AND user_id=? AND id=?::uuid AND revoked_at IS NULL AND mcp_resource IS NULL
        AND expires_at>? AND token_version=? FOR UPDATE`)
      .get(session.organizationId,session.user.id,id,new Date().toISOString(),session.user.token_version) as
      { name:string; role:Role; scopes:IntegrationScope[]; expires_at:string } | undefined;
    if (!existing || existing.role !== session.role) return null;
    const remainingDays = (Date.parse(existing.expires_at) - Date.now()) / 86_400_000;
    if (remainingDays <= 0) return null;
    const replacement = await issueIntegrationKey(session,existing.name,existing.scopes,remainingDays);
    if (!replacement) return null;
    await db.prepare("UPDATE integration_keys SET expires_at=? WHERE id=?::uuid AND organization_id=?")
      .run(existing.expires_at,replacement.id,session.organizationId);
    await revokeIntegrationKey(session,id,false);
    return { ...replacement,expiresAt:existing.expires_at };
  });
}

export async function authenticateIntegrationKey(key: string) {
  if (!KEY_PATTERN.test(key)) return null;
  const db = getDb();
  // Only the credential lookup is system scoped. Its joined user and company are fixed by the key.
  const row = await withDbScope("system", async () => await db.prepare(`SELECT u.*, k.id AS key_id, k.role AS key_role,
        k.scopes AS key_scopes,k.mcp_resource AS key_resource, ARRAY(SELECT role FROM active_user_roles WHERE user_id=u.id) AS held_roles
      FROM integration_keys k JOIN users u ON u.id=k.user_id AND u.organization_id=k.organization_id
      JOIN organizations o ON o.id=k.organization_id
      WHERE k.token_hash=? AND k.revoked_at IS NULL AND k.expires_at>? AND k.token_version=u.token_version
        AND u.active=1 AND u.must_change_password=0 AND o.active=1 AND o.integrations_enabled`)
    .get(digest(key), new Date().toISOString()) as (UserRow & {
      key_id: string; key_role: Role; key_scopes: IntegrationScope[]; key_resource: string | null; held_roles: Role[];
    }) | undefined);
  if (!row) return null;
  const { key_id, key_role, key_scopes, key_resource, held_roles, ...user } = row;
  const roles = held_roles.length ? held_roles : [user.role as Role];
  const allowed = integrationScopesFor(key_role);
  if (!roles.includes(key_role) || !allowed.length || !Number.isSafeInteger(user.organization_id) || user.organization_id <= 0) return null;
  const session = await withDbScope(`org:${user.organization_id}`, () => scopedUserSession(user, key_role, roles));
  return { id: key_id, session, resource: key_resource, scopes: key_scopes.filter(scope => allowed.includes(scope)) };
}

export async function markIntegrationKeyUsed(id: string) {
  await getDb().prepare(`UPDATE integration_keys SET last_used_at=? WHERE id=?::uuid
    AND (last_used_at IS NULL OR last_used_at<?)`)
    .run(new Date().toISOString(), id, new Date(Date.now() - 60_000).toISOString());
}
