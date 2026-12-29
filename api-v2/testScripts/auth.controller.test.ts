import Fastify from "fastify";
import cors from "@fastify/cors";
import { OAUTH_STATE_COOKIE } from "../src/config/auth.js";
import * as AuthService from "../src/services/auth.service.js";
import authRoutes from "../src/routes/auth.routes.js";

const TEST_CLIENT_ID = "mls-ctrl-test.apps.googleusercontent.com";
const FUTURE_EXP = String(Math.floor(Date.now() / 1000) + 3600);

interface MockResponse {
  ok: boolean;
  json: () => Promise<Record<string, unknown>>;
}

function withMockedFetch(
  handlers: {
    token?: () => MockResponse;
    tokeninfo?: (body: string) => MockResponse;
    userinfo?: () => MockResponse;
  },
): typeof globalThis.fetch {
  const original = globalThis.fetch;
  globalThis.fetch = ((url: string | URL, init?: RequestInit) => {
    const u = url.toString();
    if (u.includes("oauth2.googleapis.com/tokeninfo")) {
      const body = String(init?.body ?? "");
      return Promise.resolve(
        handlers.tokeninfo ? handlers.tokeninfo(body) : { ok: false, json: async () => ({}) },
      ) as Promise<Response>;
    }
    if (u.includes("oauth2/v3/userinfo")) {
      return Promise.resolve(
        handlers.userinfo ? handlers.userinfo() : { ok: false, json: async () => ({}) },
      ) as Promise<Response>;
    }
    if (u.includes("oauth2.googleapis.com/token")) {
      return Promise.resolve(
        handlers.token ? handlers.token() : { ok: false, json: async () => ({}) },
      ) as Promise<Response>;
    }
    return original(url as string, init);
  }) as typeof globalThis.fetch;
  return original;
}

export async function runAuthControllerTests() {
  console.log("=========================================");
  console.log("  RUNNING AUTH CONTROLLER / ROUTE TESTS");
  console.log("=========================================\n");

  const prevClientId = process.env.GOOGLE_CLIENT_ID;
  const prevClientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const prevRedirectUri = process.env.GOOGLE_REDIRECT_URI;
  process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
  process.env.GOOGLE_CLIENT_SECRET = "test-only-placeholder-secret";
  process.env.GOOGLE_REDIRECT_URI = "https://api.example.test/auth/google/callback";

  const app = Fastify({ logger: false });
  await app.register(cors);
  await app.register(authRoutes, { prefix: "/auth" });
  await app.ready();

  try {
    // 1. POST /auth/google with no token -> 400
    const resNoToken = await app.inject({ method: "POST", url: "/auth/google", payload: {} });
    if (resNoToken.statusCode !== 400) {
      throw new Error(`Expected 400 for missing token, got ${resNoToken.statusCode}`);
    }
    console.log("✓ POST /auth/google (no token) -> 400 Bad Request");

    // 2. POST /auth/google when GOOGLE_CLIENT_ID is unset -> 503 fail-closed
    delete process.env.GOOGLE_CLIENT_ID;
    const resNoClientId = await app.inject({
      method: "POST",
      url: "/auth/google",
      payload: { token: "some-token" },
    });
    process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
    if (resNoClientId.statusCode !== 503) {
      throw new Error(`Expected 503 when GOOGLE_CLIENT_ID missing, got ${resNoClientId.statusCode}`);
    }
    console.log("✓ POST /auth/google (missing GOOGLE_CLIENT_ID) -> 503 Service Unavailable");

    // 3. GET /auth/google/callback without CSRF state -> 403
    const resNoState = await app.inject({ method: "GET", url: "/auth/google/callback" });
    if (resNoState.statusCode !== 403) {
      throw new Error(`Expected 403 for missing OAuth state, got ${resNoState.statusCode}`);
    }
    console.log("✓ GET /auth/google/callback (missing state) -> 403 Forbidden");

    // 4. GET /auth/google/callback with mismatched CSRF state -> 403
    const resBadState = await app.inject({
      method: "GET",
      url: "/auth/google/callback?code=fake&state=wrong",
      headers: { cookie: `${OAUTH_STATE_COOKIE}=expected` },
    });
    if (resBadState.statusCode !== 403) {
      throw new Error(`Expected 403 for mismatched OAuth state, got ${resBadState.statusCode}`);
    }
    console.log("✓ GET /auth/google/callback (mismatched state) -> 403 Forbidden");

    // 5. GET /auth/google/callback with valid CSRF state but no code -> 400
    const resNoCode = await app.inject({
      method: "GET",
      url: "/auth/google/callback?state=good-state",
      headers: { cookie: `${OAUTH_STATE_COOKIE}=good-state` },
    });
    if (resNoCode.statusCode !== 400) {
      throw new Error(`Expected 400 for missing code with valid state, got ${resNoCode.statusCode}`);
    }
    console.log("✓ GET /auth/google/callback (valid state, missing code) -> 400 Bad Request");

    // 6. POST /auth/google with wrong audience -> 403
    const restoreAud = withMockedFetch({
      tokeninfo: () => ({
        ok: true,
        json: async () => ({
          aud: "other-app.apps.googleusercontent.com",
          exp: FUTURE_EXP,
          sub: "auth-ctrl-bad-aud",
          email: "student@dlsu.edu.ph",
          email_verified: "true",
        }),
      }),
    });
    try {
      const resBadAud = await app.inject({
        method: "POST",
        url: "/auth/google",
        payload: { token: "foreign-app-token" },
      });
      if (resBadAud.statusCode !== 403) {
        throw new Error(`Expected 403 for wrong audience, got ${resBadAud.statusCode}`);
      }
      console.log("✓ POST /auth/google (wrong audience) -> 403 Forbidden");
    } finally {
      globalThis.fetch = restoreAud;
    }

    // 7. GET /auth/google/callback with invalid code -> 403
    const restoreBadCode = withMockedFetch({ token: () => ({ ok: false, json: async () => ({}) }) });
    try {
      const resBadCode = await app.inject({
        method: "GET",
        url: "/auth/google/callback?code=invalid-code&state=good-state",
        headers: { cookie: `${OAUTH_STATE_COOKIE}=good-state` },
      });
      if (resBadCode.statusCode !== 403) {
        throw new Error(`Expected 403 for invalid code, got ${resBadCode.statusCode}`);
      }
      console.log("✓ GET /auth/google/callback (invalid code) -> 403 Forbidden");
    } finally {
      globalThis.fetch = restoreBadCode;
    }

    // 8. GET /auth/google/callback with valid state + id_token having bad issuer -> 403
    const restoreBadIss = withMockedFetch({
      token: () => ({ ok: true, json: async () => ({ id_token: "bad-iss-id-token" }) }),
      tokeninfo: () => ({
        ok: true,
        json: async () => ({
          iss: "https://evil.example",
          aud: TEST_CLIENT_ID,
          exp: FUTURE_EXP,
          sub: "auth-ctrl-bad-iss",
          email: "student@dlsu.edu.ph",
          email_verified: "true",
          hd: "dlsu.edu.ph",
        }),
      }),
    });
    try {
      const resBadIss = await app.inject({
        method: "GET",
        url: "/auth/google/callback?code=valid-code&state=good-state",
        headers: { cookie: `${OAUTH_STATE_COOKIE}=good-state` },
      });
      if (resBadIss.statusCode !== 403) {
        throw new Error(`Expected 403 for bad id_token issuer, got ${resBadIss.statusCode}`);
      }
      console.log("✓ GET /auth/google/callback (bad id_token issuer) -> 403 Forbidden");
    } finally {
      globalThis.fetch = restoreBadIss;
    }

    // 9. GET /auth/google/start sets HttpOnly SameSite=Lax state cookie & redirects with hd=dlsu.edu.ph
    const resStart = await app.inject({ method: "GET", url: "/auth/google/start" });
    if (resStart.statusCode !== 302) {
      throw new Error(`Expected 302 from /auth/google/start, got ${resStart.statusCode}`);
    }
    const location = String(resStart.headers.location ?? "");
    const setCookie = String(resStart.headers["set-cookie"] ?? "");
    if (!location.includes("hd=dlsu.edu.ph") || !setCookie.includes(OAUTH_STATE_COOKIE) || !setCookie.includes("HttpOnly")) {
      throw new Error("OAuth start redirect or state cookie missing required attributes");
    }
    console.log("✓ GET /auth/google/start -> 302 redirect with hd=dlsu.edu.ph & HttpOnly state cookie");

    // Suppress unused import lint if needed
    void AuthService;

    await app.close();
    console.log("\n✅ ALL AUTH CONTROLLER TESTS PASSED!\n");
  } catch (error) {
    await app.close();
    console.error("\n❌ AUTH CONTROLLER TEST FAILED:", error);
    throw error;
  } finally {
    if (prevClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevClientId;
    if (prevClientSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = prevClientSecret;
    if (prevRedirectUri === undefined) delete process.env.GOOGLE_REDIRECT_URI;
    else process.env.GOOGLE_REDIRECT_URI = prevRedirectUri;
  }
}

if (
  process.argv[1]?.endsWith("auth.controller.test.ts") ||
  process.argv[1]?.endsWith("auth.controller.test.js")
) {
  runAuthControllerTests().catch(() => process.exit(1));
}
