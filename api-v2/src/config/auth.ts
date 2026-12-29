import crypto from "node:crypto";

export const ALLOWED_EMAIL_DOMAIN = "dlsu.edu.ph";
export const OAUTH_STATE_COOKIE = "mls_oauth_state";
export const GOOGLE_ALLOWED_ISSUERS = new Set([
  "https://accounts.google.com",
  "accounts.google.com",
]);

export interface GoogleUserInfoPayload {
  email?: unknown;
  email_verified?: unknown;
  hd?: unknown;
  given_name?: unknown;
  family_name?: unknown;
  sub?: unknown;
  picture?: unknown;
}

export interface GoogleTokenInfoPayload extends GoogleUserInfoPayload {
  aud?: unknown;
  azp?: unknown;
  iss?: unknown;
  exp?: unknown;
  expires_in?: unknown;
}

/**
 * Normalizes `email_verified` as returned by Google's userinfo (boolean)
 * or tokeninfo (boolean or `"true"` string). Anything else fails closed.
 */
function isEmailVerified(value: unknown): boolean {
  return value === true || value === "true";
}

/**
 * Verifies that a Google userinfo payload represents a verified @dlsu.edu.ph account.
 * Fails closed when email is missing, malformed, unverified, on another domain,
 * or carries a conflicting Google Workspace hosted-domain (`hd`) claim.
 * Pass `requireHostedDomain: true` (default for userinfo and ID tokens) to reject
 * accounts missing the `hd` claim per Google's Workspace restriction guidance.
 */
export function isAllowedDlsuAccount(
  payload: GoogleUserInfoPayload,
  options: { requireHostedDomain?: boolean } = {},
): boolean {
  if (!payload || typeof payload.email !== "string") {
    return false;
  }
  if (!isEmailVerified(payload.email_verified)) {
    return false;
  }

  const normalized = payload.email.trim().toLowerCase();
  const parts = normalized.split("@");
  if (parts.length !== 2 || parts[0].length === 0 || parts[1] !== ALLOWED_EMAIL_DOMAIN) {
    return false;
  }

  if (options.requireHostedDomain && payload.hd === undefined) {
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

/**
 * Verifies a Google tokeninfo response (for either `id_token` or `access_token`).
 * Enforces application audience (`aud`), issuer (`iss`, required for ID tokens),
 * expiry (`exp` or positive `expires_in`), non-empty subject (`sub`), verified email,
 * `@dlsu.edu.ph` domain, and matching `hd` claim when present.
 */
export function isValidGoogleTokenInfo(
  payload: GoogleTokenInfoPayload,
  expectedClientId: string,
  options: { requireIssuer?: boolean; nowSeconds?: number } = {},
): boolean {
  if (!payload || !expectedClientId || expectedClientId.trim().length === 0) {
    return false;
  }

  // Audience must match this application's Google OAuth client ID exactly.
  if (typeof payload.aud !== "string" || payload.aud.trim() !== expectedClientId.trim()) {
    return false;
  }

  // Issuer check: mandatory for ID tokens, validated whenever present for access tokens.
  if (options.requireIssuer || payload.iss !== undefined) {
    if (typeof payload.iss !== "string" || !GOOGLE_ALLOWED_ISSUERS.has(payload.iss.trim())) {
      return false;
    }
  }

  // Expiry check: require valid future `exp`, or positive `expires_in` for access tokens.
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const exp = payload.exp !== undefined ? Number(payload.exp) : NaN;
  const expiresIn = payload.expires_in !== undefined ? Number(payload.expires_in) : NaN;
  const hasValidExp = Number.isFinite(exp) && exp > nowSeconds;
  const hasValidExpiresIn =
    !options.requireIssuer && Number.isFinite(expiresIn) && expiresIn > 0;
  if (!hasValidExp && !hasValidExpiresIn) {
    return false;
  }

  // Non-empty subject identifier.
  if (typeof payload.sub !== "string" || payload.sub.trim().length === 0) {
    return false;
  }

  return isAllowedDlsuAccount(payload, {
    requireHostedDomain: Boolean(options.requireIssuer),
  });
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
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return null;
      }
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

export class AuthUnavailableError extends Error {
  readonly statusCode = 503;
  constructor(message: string) {
    super(message);
    this.name = "AuthUnavailableError";
  }
}
