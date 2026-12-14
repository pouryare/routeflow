import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { deriveKey } from "@/lib/auth";
import { INTEGRATION_SCOPES, integrationScopesFor, type IntegrationScope } from "@/lib/integrationScopes";
import type { Session } from "@/lib/session";

export const MCP_ACCESS_SECONDS = 3600;
export const pkceChallenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

function validHttpUrl(value: string) {
  try {
    const url = new URL(value);
    const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    return !url.hash && !url.username && !url.password && (url.protocol === "https:" || (url.protocol === "http:" && local)) ? url : null;
  } catch { return null; }
}

export function mcpOAuthOrigin() {
  const value = process.env.ROUTEFLOW_MCP_ORIGIN;
  const url = value ? validHttpUrl(value) : null;
  return url && url.pathname === "/" && !url.search ? url.origin : null;
}

export function mcpResource() {
  const origin = mcpOAuthOrigin();
  return origin ? `${origin}/api/mcp` : null;
}

function clientFor(clientId: string) {
  try {
    const list: unknown = JSON.parse(process.env.ROUTEFLOW_MCP_CLIENTS ?? "[]");
    if (!Array.isArray(list) || !/^[A-Za-z0-9_-]{1,80}$/.test(clientId)) return null;
    const row = list.find(client => client?.id === clientId);
    if (!row || typeof row.name !== "string" || !row.name.trim() || row.name.length > 80 || !Array.isArray(row.redirectUris)) return null;
    const redirectUris = row.redirectUris.filter((uri: unknown): uri is string => typeof uri === "string" && !!validHttpUrl(uri));
    const defaultScopes = row.defaultScopes ?? ["customers:read","orders:read"];
    if (!Array.isArray(defaultScopes) || !defaultScopes.length ||
      !defaultScopes.every(scope => typeof scope === "string" && Object.hasOwn(INTEGRATION_SCOPES,scope))) return null;
    return { id:clientId, name:row.name as string, redirectUris, defaultScopes:defaultScopes as IntegrationScope[] };
  } catch { return null; }
}

export type AuthorizationRequest = {
  clientId: string; clientName: string; redirectUri: string; resource: string; challenge: string;
  scopes: IntegrationScope[]; state: string;
};

export function mcpAuthorizationParameters(params: URLSearchParams): AuthorizationRequest | null {
  const client = clientFor(params.get("client_id") ?? "");
  const callback = params.get("redirect_uri") ?? "";
  const resource = mcpResource();
  const state = params.get("state") ?? "";
  const challenge = params.get("code_challenge") ?? "";
  if (!client || !client.redirectUris.includes(callback) || !resource || params.get("resource") !== resource ||
      params.get("response_type") !== "code" || params.get("code_challenge_method") !== "S256" ||
      !/^[A-Za-z0-9_-]{43}$/.test(challenge) || !state || state.length > 200) return null;
  const supplied = params.get("scope");
  const requested = [...new Set(supplied ? supplied.split(/\s+/).filter(Boolean) : client.defaultScopes)];
  if (!requested.length || !requested.every(scope => Object.hasOwn(INTEGRATION_SCOPES,scope))) return null;
  return { clientId: client.id, clientName: client.name, redirectUri: callback, resource, challenge,
    scopes: requested as IntegrationScope[], state };
}

export function authorizationRequest(params: URLSearchParams, session: Session): AuthorizationRequest | null {
  const request = mcpAuthorizationParameters(params);
  const allowed = integrationScopesFor(session.role);
  return request && request.scopes.every(scope => allowed.includes(scope)) ? request : null;
}

export const MCP_AUTHORIZATION_FIELDS = ["client_id","redirect_uri","resource","response_type","code_challenge_method","code_challenge","scope","state"];

export function tokenRequest(params: URLSearchParams) {
  const client = clientFor(params.get("client_id") ?? "");
  const redirectUri = params.get("redirect_uri") ?? "", resource = mcpResource();
  const code = params.get("code") ?? "", verifier = params.get("code_verifier") ?? "";
  if (!client || !client.redirectUris.includes(redirectUri) || !resource || params.get("resource") !== resource ||
      params.get("grant_type") !== "authorization_code" || !/^[A-Za-z0-9_-]{43}$/.test(code) ||
      !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return null;
  return { clientId: client.id, clientName: client.name, redirectUri, resource, code, verifier };
}

export function refreshRequest(params: URLSearchParams) {
  const client = clientFor(params.get("client_id") ?? "");
  const resource = mcpResource();
  const token = /^rfr_([0-9a-f-]{36})\.[A-Za-z0-9_-]{43}$/.exec(params.get("refresh_token") ?? "");
  if (!client || !resource || (params.has("resource") && params.get("resource") !== resource) ||
      params.has("scope") || !token || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(token[1])) return null;
  return { clientId:client.id, resource, keyId:token[1], refreshToken:token[0] };
}

const consentSignature = (session: Session, request: AuthorizationRequest, expires: string) =>
  createHmac("sha256",deriveKey("mcp-consent")).update(JSON.stringify([session.user.id,session.user.token_version,
    session.organizationId,session.role,request,expires])).digest("hex");

export function signMcpConsent(session: Session, request: AuthorizationRequest) {
  const expires = String(Date.now() + 300_000);
  return `${expires}.${consentSignature(session,request,expires)}`;
}

export function checkMcpConsent(session: Session, request: AuthorizationRequest, proof: string) {
  const parsed = /^(\d{13})\.([0-9a-f]{64})$/.exec(proof);
  if (!parsed || Number(parsed[1]) <= Date.now()) return false;
  return timingSafeEqual(Buffer.from(parsed[2],"hex"), Buffer.from(consentSignature(session,request,parsed[1]),"hex"));
}
