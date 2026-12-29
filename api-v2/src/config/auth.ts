import crypto from "node:crypto";

export const ALLOWED_EMAIL_DOMAIN = "dlsu.edu.ph";
export const OAUTH_STATE_COOKIE = "mls_oauth_state";

export interface GoogleUserInfoPayload {
  email?: unknown;
  email_verified?: unknown;
  hd?: unknown;
  given_name?: unknown;
  family_name?: unknown;
  sub?: unknown;
  picture?: unknown;
}

/**
 * Verifies that a Google userinfo payload represents a verified @dlsu.edu.ph account.
 * Fails closed when email is missing, malformed, unverified, on another domain,
 * or carries a conflicting Google Workspace hosted-domain (`hd`) claim.
 */
export function isAllowedDlsuAccount(payload: GoogleUserInfoPayload): boolean {
  if (!payload || typeof payload.email !== "string") {
    return false;
  }
  if (payload.email_verified !== true) {
    return false;
  }

  const normalized = payload.email.trim().toLowerCase();
  const parts = normalized.split("@");
  if (parts.length !== 2 || parts[0].length === 0 || parts[1] !== ALLOWED_EMAIL_DOMAIN) {
    return false;
  }

  if (payload.hd !== undefined) {
    if (typeof payload.hd !== "string") {
      return false;
    }
    if (payload.hd.trim().toLowerCase() !== ALLOWED_EMAIL_DOMAIN) {
      return false;
    }
  }

  return true;
}

/** Constant-time string comparison for OAuth CSRF state tokens. */
export function safeEqualState(expected: string, actual: string): boolean {
  if (!expected || !actual) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Parses a named cookie value from an HTTP Cookie header. */
export function readCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function generateOAuthState(): string {
  return crypto.randomBytes(24).toString("hex");
}

export class AuthForbiddenError extends Error {
  readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = "AuthForbiddenError";
  }
}
