import type { FastifyReply, FastifyRequest } from "fastify";
import {
  ALLOWED_EMAIL_DOMAIN,
  AuthForbiddenError,
  AuthUnavailableError,
  OAUTH_STATE_COOKIE,
  generateOAuthState,
  readCookie,
  safeEqualState,
} from "../config/auth.js";
import * as AuthService from "../services/auth.service.js";

function buildStateCookie(value: string, maxAgeSeconds: number): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${OAUTH_STATE_COOKIE}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=/auth/google/callback; Max-Age=${maxAgeSeconds}${secure}`;
}

export async function startGoogleOAuth(
  _req: FastifyRequest,
  reply: FastifyReply,
) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;
  if (!clientId || !redirectUri) {
    return reply.code(503).send({ message: "Google OAuth is not configured." });
  }

  const state = generateOAuthState();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    hd: ALLOWED_EMAIL_DOMAIN,
    state,
    prompt: "select_account",
  });

  reply.header("Set-Cookie", buildStateCookie(state, 600));
  return reply.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}

export async function handleAuthentication(
  req: FastifyRequest<{ Body?: { token?: string } }>,
  reply: FastifyReply,
) {
  const { token: accessToken } = req.body ?? {};

  if (!accessToken || typeof accessToken !== "string") {
    return reply.code(400).send({ message: "Access token is required." });
  }

  try {
    const result = await AuthService.googleAuth2(accessToken);
    return reply.code(200).send(result);
  } catch (error) {
    reply.log.error(error);
    if (error instanceof AuthUnavailableError) {
      return reply.code(503).send({ message: error.message });
    }
    if (error instanceof AuthForbiddenError) {
      return reply.code(403).send({ message: error.message });
    }
    return reply.code(500).send({ message: "Internal server error." });
  }
}

export async function handleCallback(
  req: FastifyRequest<{ Querystring: { code?: string; state?: string } }>,
  reply: FastifyReply,
) {
  const { code, state } = req.query ?? {};
  const expectedState = readCookie(req.headers.cookie, OAUTH_STATE_COOKIE);

  // Always clear the single-use CSRF state cookie on callback.
  reply.header("Set-Cookie", buildStateCookie("", 0));

  if (!state || !expectedState || !safeEqualState(expectedState, state)) {
    return reply.code(403).send({ message: "Invalid or missing OAuth state." });
  }

  if (!code || typeof code !== "string") {
    return reply.code(400).send({ message: "Authorization code is missing" });
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri) {
    return reply.code(503).send({ message: "Google OAuth is not configured." });
  }

  try {
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!tokenResponse.ok) {
      throw new AuthForbiddenError('Error on authentication.');
    }

    const tokenData = (await tokenResponse.json()) as {
      id_token?: string;
      access_token?: string;
    };

    if (tokenData.id_token && typeof tokenData.id_token === "string") {
      const result = await AuthService.googleAuthFromIdToken(tokenData.id_token);
      return reply.code(200).send(result);
    }

    if (tokenData.access_token && typeof tokenData.access_token === "string") {
      const result = await AuthService.googleAuth2(tokenData.access_token);
      return reply.code(200).send(result);
    }

    throw new AuthForbiddenError('Error on authentication.');
  } catch (error) {
    reply.log.error(error);
    if (error instanceof AuthUnavailableError) {
      return reply.code(503).send({ message: error.message });
    }
    if (error instanceof AuthForbiddenError) {
      return reply.code(403).send({ message: error.message });
    }
    return reply.code(500).send({ message: "Internal server error." });
  }
}
