import crypto from "node:crypto";
import type { Role } from "./db";

// Bumped from "coverage_session". The v1 token carried an expiry and an optional display
// name and nothing else -- there is no uid, role or group to recover from one, so every
// v1 cookie has to be treated as invalid. Renaming makes that automatic instead of
// requiring backward-compatible parsing for a shape that can never satisfy the new
// authorisation checks. The cost is one forced re-login for everyone.
const COOKIE_NAME = "coverage_session_v2";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days
const MAX_NAME_LEN = 60;

/** The shortest SESSION_SECRET worth signing sessions with (32 characters is 128+ bits of
 *  entropy when generated, e.g. `openssl rand -hex 32` gives 64). */
export const MIN_SECRET_LENGTH = 32;

/** Why the configured secret is too weak to run production on, or null when it is fine. */
export function weakSecretReason(value: string | undefined): string | null {
  if (!value) return "SESSION_SECRET is not set";
  if (value.length < MIN_SECRET_LENGTH) return `SESSION_SECRET is ${value.length} characters; use at least ${MIN_SECRET_LENGTH} (openssl rand -hex 32)`;
  return null;
}

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET env var is not set");
  return s;
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", secret()).update(payload).digest("hex");
}

export interface SessionClaims {
  uid: number;
  role: Role;
  /** Signed active-role expiry and the permanent role to use afterwards. */
  roleUntil?: number;
  permanentRole?: Role;
  /** null for an owner, who is not scoped to a group. */
  gid: number | null;
  /** The tenant. A hint for proxy.ts, which has no safe route to the database -- the
   *  authoritative value is always re-read from the row in lib/session.ts. */
  oid: number;
  /** Snapshot of users.token_version. Bumping that column invalidates every token
   *  already issued to the user -- how a password reset or a deactivation takes effect
   *  immediately rather than in up to 30 days. */
  tv: number;
  exp: number;
  name: string;
  /** Set only while an owner is acting as this user (Login-As, lib/impersonation.ts): the
   *  owner's user id. lib/session.ts re-validates it on every request. */
  act?: number;
  /** Acting company: set only on a platform_owner's token, by /api/admin/acting-org. A positive id
   *  makes the session behave as that company's owner (lib/session.ts re-validates it on every
   *  request); absent means "all companies", the platform_owner's default. */
  ao?: number;
  /** Set while the password is one an owner chose (F35). proxy.ts sends every page to /password
   *  until it is replaced; /api/me/password re-issues the cookie without it. */
  pw?: 1;
}

/** Token shape: "<base64url(JSON claims)>.<hmac-sha256 of that same base64url string>".
 *
 *  The claims are signed, not encrypted: anyone holding the cookie can read their own
 *  role out of it, which is fine. What matters is that they cannot change it -- editing
 *  any claim invalidates the MAC, and the MAC is verified before the JSON is ever
 *  parsed. */
export function createSessionToken(claims: Omit<SessionClaims, "exp">): string {
  const full: SessionClaims = {
    ...claims,
    name: (claims.name ?? "").trim().slice(0, MAX_NAME_LEN),
    exp: Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS,
  };
  const payload = Buffer.from(JSON.stringify(full)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function parseSessionToken(token: string | undefined | null): SessionClaims | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot === -1) return null;
  const payload = token.slice(0, dot);
  const mac = token.slice(dot + 1);

  // Verify before parsing: never hand attacker-controlled bytes to JSON.parse on the
  // strength of a signature you have not checked yet.
  const expected = sign(payload);
  const macBuf = Buffer.from(mac, "hex");
  const expectedBuf = Buffer.from(expected, "hex");
  if (macBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(macBuf, expectedBuf)) return null;

  let claims: SessionClaims;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SessionClaims;
  } catch {
    return null;
  }

  if (typeof claims.uid !== "number" || typeof claims.exp !== "number") return null;
  if (claims.exp <= Math.floor(Date.now() / 1000)) return null;
  if (claims.roleUntil !== undefined && claims.permanentRole && Date.now() >= claims.roleUntil) {
    return { ...claims, role: claims.permanentRole, roleUntil: undefined, permanentRole: undefined };
  }
  return claims;
}

/** The short-lived proof that the PASSWORD step passed, handed to the second-factor step. It is not a
 *  session: it carries a different purpose, so no route that reads a session cookie accepts it, and it
 *  expires in five minutes. */
const CHALLENGE_SECONDS = 5 * 60;

export function createChallengeToken(uid: number): string {
  const payload = Buffer.from(JSON.stringify({ purpose: "second-factor", uid, exp: Math.floor(Date.now() / 1000) + CHALLENGE_SECONDS })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function parseChallengeToken(token: unknown): number | null {
  if (typeof token !== "string") return null;
  const dot = token.lastIndexOf(".");
  if (dot === -1) return null;
  const payload = token.slice(0, dot);
  const mac = Buffer.from(token.slice(dot + 1), "hex");
  const expected = Buffer.from(sign(payload), "hex");
  if (mac.length !== expected.length || !crypto.timingSafeEqual(mac, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { purpose?: string; uid?: number; exp?: number };
    if (claims.purpose !== "second-factor" || typeof claims.uid !== "number" || typeof claims.exp !== "number") return null;
    return claims.exp > Math.floor(Date.now() / 1000) ? claims.uid : null;
  } catch {
    return null;
  }
}

/** A 32-byte key for encrypting a secret at rest, derived from SESSION_SECRET and a purpose label. */
export function deriveKey(purpose: string): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", secret(), "routeflow", purpose, 32));
}

/** Encrypt a short secret for storage (AES-256-GCM under deriveKey(purpose)): TOTP secrets, storage keys. */
export function sealSecret(purpose: string, plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveKey(purpose), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
}

/** The secret sealSecret stored, or null when SESSION_SECRET changed or the value is damaged. */
export function openSecret(purpose: string, sealed: string): string | null {
  try {
    const [iv, tag, body] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
    const decipher = crypto.createDecipheriv("aes-256-gcm", deriveKey(purpose), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function verifySessionToken(token: string | undefined | null): boolean {
  return parseSessionToken(token) !== null;
}

// scrypt is Node's own built-in KDF, so this needs no new dependency.
// Stored as "salt:hash", both hex.
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");
  const candidate = crypto.scryptSync(password, salt, expected.length);
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

export { COOKIE_NAME, MAX_AGE_SECONDS };
