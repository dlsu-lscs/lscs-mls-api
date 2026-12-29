import jwt from 'jsonwebtoken';
import {
  AuthForbiddenError,
  AuthUnavailableError,
  isAllowedDlsuAccount,
  isValidGoogleTokenInfo,
  type GoogleTokenInfoPayload,
  type GoogleUserInfoPayload,
} from '../config/auth.js';
import type { User } from '../dtos/user.dto.js';
import { getJwtSecret } from '../middlewares/auth.middleware.js';
import { getUserByUserId, createUser, updateUser } from './user.service.js';

interface VerifiedGoogleIdentity {
  email: string;
  userId: string;
  givenName?: string;
  familyName?: string;
  pictureUrl?: string;
}

function getGoogleClientId(): string {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) {
    throw new AuthUnavailableError('Google OAuth is not configured.');
  }
  return clientId;
}

async function fetchGoogleTokenInfo(
  paramName: 'access_token' | 'id_token',
  token: string,
): Promise<GoogleTokenInfoPayload> {
  // POST form body so tokens are not leaked in request URLs or proxy query logs.
  const response = await fetch('https://oauth2.googleapis.com/tokeninfo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ [paramName]: token }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new AuthForbiddenError('Error on authentication.');
  }

  return (await response.json()) as GoogleTokenInfoPayload;
}

async function upsertUserAndSignJwt(
  userInfo: VerifiedGoogleIdentity,
): Promise<{ jwtString: string; user: User }> {
  let user = await getUserByUserId(userInfo.userId);

  if (user) {
    user = (await updateUser(user.id, userInfo)) as User;
  } else {
    user = (await createUser(userInfo)) as User;
  }

  if (!user) {
    throw new Error('Failed to persist authenticated user.');
  }

  const jwtString = jwt.sign(
    {
      ...userInfo,
      uid: user.id,
    },
    getJwtSecret(),
    {
      algorithm: 'HS256',
      expiresIn: '14d',
    },
  );

  return { jwtString, user };
}

/**
 * Authenticates via a Google OAuth `access_token` (frontend GIS token client).
 * Validates audience (`aud`), expiry, verified email, `@dlsu.edu.ph` domain,
 * hosted-domain (`hd`), and subject (`sub`) via `tokeninfo` + `userinfo` before
 * any database mutation.
 */
export async function googleAuth2(accessToken: string): Promise<{ jwtString: string; user: User }> {
  const expectedClientId = getGoogleClientId();

  const tokenInfo = await fetchGoogleTokenInfo('access_token', accessToken);
  if (!isValidGoogleTokenInfo(tokenInfo, expectedClientId, { requireIssuer: false })) {
    throw new AuthForbiddenError('Only verified @dlsu.edu.ph accounts are allowed.');
  }

  const response = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new AuthForbiddenError('Error on authentication.');
  }

  const payload = (await response.json()) as GoogleUserInfoPayload;

  if (!isAllowedDlsuAccount(payload, { requireHostedDomain: true })) {
    throw new AuthForbiddenError('Only verified @dlsu.edu.ph accounts are allowed.');
  }

  if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0) {
    throw new AuthForbiddenError('Error on authentication.');
  }

  const tokenEmail = (tokenInfo.email as string).trim().toLowerCase();
  const profileEmail = (payload.email as string).trim().toLowerCase();
  if (tokenInfo.sub !== payload.sub || tokenEmail !== profileEmail) {
    throw new AuthForbiddenError('Error on authentication.');
  }

  return upsertUserAndSignJwt({
    email: profileEmail,
    givenName: typeof payload.given_name === 'string' ? payload.given_name : undefined,
    familyName: typeof payload.family_name === 'string' ? payload.family_name : undefined,
    userId: payload.sub,
    pictureUrl: typeof payload.picture === 'string' ? payload.picture : undefined,
  });
}

/**
 * Authenticates via a Google OAuth `id_token` (authorization-code callback flow).
 * Validates issuer (`iss`), audience (`aud`), expiry (`exp`), verified email,
 * `@dlsu.edu.ph` domain, hosted-domain (`hd`), and subject (`sub`) before any
 * database mutation.
 */
export async function googleAuthFromIdToken(
  idToken: string,
): Promise<{ jwtString: string; user: User }> {
  const expectedClientId = getGoogleClientId();

  const tokenInfo = await fetchGoogleTokenInfo('id_token', idToken);
  if (!isValidGoogleTokenInfo(tokenInfo, expectedClientId, { requireIssuer: true })) {
    throw new AuthForbiddenError('Only verified @dlsu.edu.ph accounts are allowed.');
  }

  return upsertUserAndSignJwt({
    email: (tokenInfo.email as string).trim().toLowerCase(),
    givenName: typeof tokenInfo.given_name === 'string' ? tokenInfo.given_name : undefined,
    familyName: typeof tokenInfo.family_name === 'string' ? tokenInfo.family_name : undefined,
    userId: tokenInfo.sub as string,
    pictureUrl: typeof tokenInfo.picture === 'string' ? tokenInfo.picture : undefined,
  });
}
