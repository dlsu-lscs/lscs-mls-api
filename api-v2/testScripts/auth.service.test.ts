import { pool } from "../src/db/index.js";
import { googleAuth2, googleAuthFromIdToken } from "../src/services/auth.service.js";

const TEST_CLIENT_ID = "mls-svc-test.apps.googleusercontent.com";
const TEST_USER_ID = "auth-svc-google-sub-001";
const TEST_IDTOKEN_SUB = "auth-svc-idtoken-sub-002";
const FUTURE_EXP = String(Math.floor(Date.now() / 1000) + 3600);
const PAST_EXP = String(Math.floor(Date.now() / 1000) - 60);

async function cleanTestUsers() {
  await pool.query(
    "DELETE FROM users WHERE user_id LIKE 'auth-svc-%' OR user_id LIKE 'auth-ctrl-%'"
  );
}

async function countTestUser(sub: string): Promise<number> {
  const res = await pool.query("SELECT count(*)::int AS c FROM users WHERE user_id = $1", [sub]);
  return res.rows[0].c;
}

function withMockedFetch(handlers: {
  tokeninfo?: { ok: boolean; payload: Record<string, unknown> };
  userinfo?: { ok: boolean; payload: Record<string, unknown> };
}): typeof globalThis.fetch {
  const original = globalThis.fetch;
  globalThis.fetch = ((url: string | URL) => {
    const u = url.toString();
    if (u.includes("oauth2.googleapis.com/tokeninfo")) {
      const h = handlers.tokeninfo ?? { ok: false, payload: {} };
      return Promise.resolve({ ok: h.ok, json: async () => h.payload }) as Promise<Response>;
    }
    if (u.includes("oauth2/v3/userinfo")) {
      const h = handlers.userinfo ?? { ok: false, payload: {} };
      return Promise.resolve({ ok: h.ok, json: async () => h.payload }) as Promise<Response>;
    }
    return original(url as string);
  }) as typeof globalThis.fetch;
  return original;
}

async function expectRejectWithoutDbWrite(
  label: string,
  sub: string,
  fn: () => Promise<unknown>,
) {
  let rejected = false;
  try {
    await fn();
  } catch {
    rejected = true;
  }
  if (!rejected) {
    throw new Error(`Expected rejection for: ${label}`);
  }
  const count = await countTestUser(sub);
  if (count !== 0) {
    throw new Error(`DB mutated (${count} row(s)) on rejected auth: ${label}`);
  }
  console.log(`✓ rejected without DB mutation: ${label}`);
}

export async function runAuthServiceTests() {
  console.log("=========================================");
  console.log("  RUNNING AUTH SERVICE TESTS");
  console.log("=========================================\n");

  const prevClientId = process.env.GOOGLE_CLIENT_ID;
  process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;

  try {
    await cleanTestUsers();

    // 1. googleAuth2 — new verified @dlsu.edu.ph user (create path)
    {
      const restore = withMockedFetch({
        tokeninfo: {
          ok: true,
          payload: {
            aud: TEST_CLIENT_ID,
            exp: FUTURE_EXP,
            sub: TEST_USER_ID,
            email: "auth.svc.new@dlsu.edu.ph",
            email_verified: "true",
            hd: "dlsu.edu.ph",
          },
        },
        userinfo: {
          ok: true,
          payload: {
            email: "auth.svc.new@dlsu.edu.ph",
            email_verified: true,
            hd: "dlsu.edu.ph",
            given_name: "AuthNew",
            family_name: "User",
            sub: TEST_USER_ID,
            picture: "https://example.com/auth-new.png",
          },
        },
      });
      try {
        const result = await googleAuth2("valid-access-token");
        if (!result.jwtString || result.user.userId !== TEST_USER_ID || result.user.email !== "auth.svc.new@dlsu.edu.ph") {
          throw new Error("Unexpected googleAuth2 create result");
        }
        console.log("✓ googleAuth2 (verified DLSU new user) -> created user + JWT");
      } finally {
        globalThis.fetch = restore;
      }
    }

    // 2. googleAuth2 — existing user (update path, including >120-char Google picture URL)
    {
      const longPictureUrl = `https://lh3.googleusercontent.com/a/${"A".repeat(180)}=s96-c`;
      const restore = withMockedFetch({
        tokeninfo: {
          ok: true,
          payload: {
            aud: TEST_CLIENT_ID,
            exp: FUTURE_EXP,
            sub: TEST_USER_ID,
            email: "auth.svc.new@dlsu.edu.ph",
            email_verified: "true",
            hd: "dlsu.edu.ph",
          },
        },
        userinfo: {
          ok: true,
          payload: {
            email: "auth.svc.new@dlsu.edu.ph",
            email_verified: true,
            hd: "dlsu.edu.ph",
            given_name: "AuthUpdated",
            family_name: "User",
            sub: TEST_USER_ID,
            picture: longPictureUrl,
          },
        },
      });
      try {
        const result = await googleAuth2("valid-access-token");
        if (result.user.givenName !== "AuthUpdated" || result.user.pictureUrl !== longPictureUrl) {
          throw new Error("googleAuth2 did not persist updated user givenName or >120-char pictureUrl");
        }
        console.log("✓ googleAuth2 (existing DLSU user, >120-char pictureUrl) -> updated user + JWT");
      } finally {
        globalThis.fetch = restore;
      }
    }

    // 3. googleAuthFromIdToken — valid ID token creates user
    {
      const restore = withMockedFetch({
        tokeninfo: {
          ok: true,
          payload: {
            iss: "https://accounts.google.com",
            aud: TEST_CLIENT_ID,
            exp: FUTURE_EXP,
            sub: TEST_IDTOKEN_SUB,
            email: "auth.svc.idtoken@dlsu.edu.ph",
            email_verified: "true",
            hd: "dlsu.edu.ph",
            given_name: "IdToken",
            family_name: "User",
          },
        },
      });
      try {
        const result = await googleAuthFromIdToken("valid-id-token");
        if (!result.jwtString || result.user.userId !== TEST_IDTOKEN_SUB) {
          throw new Error("Unexpected googleAuthFromIdToken result");
        }
        console.log("✓ googleAuthFromIdToken (valid DLSU id_token) -> created user + JWT");
      } finally {
        globalThis.fetch = restore;
      }
    }

    // 4. Negative cases — ALL must reject before any DB mutation
    const badSub = "auth-svc-rejected-sub";
    const negativeCases: Array<{
      label: string;
      handlers: Parameters<typeof withMockedFetch>[0];
      invoke: () => Promise<unknown>;
    }> = [
      {
        label: "wrong audience (access_token)",
        handlers: {
          tokeninfo: {
            ok: true,
            payload: { aud: "other-app", exp: FUTURE_EXP, sub: badSub, email: "bad@dlsu.edu.ph", email_verified: "true" },
          },
          userinfo: {
            ok: true,
            payload: { sub: badSub, email: "bad@dlsu.edu.ph", email_verified: true, hd: "dlsu.edu.ph" },
          },
        },
        invoke: () => googleAuth2("bad-aud-token"),
      },
      {
        label: "expired access_token",
        handlers: {
          tokeninfo: {
            ok: true,
            payload: { aud: TEST_CLIENT_ID, exp: PAST_EXP, sub: badSub, email: "bad@dlsu.edu.ph", email_verified: "true" },
          },
          userinfo: {
            ok: true,
            payload: { sub: badSub, email: "bad@dlsu.edu.ph", email_verified: true, hd: "dlsu.edu.ph" },
          },
        },
        invoke: () => googleAuth2("expired-token"),
      },
      {
        label: "non-DLSU account",
        handlers: {
          tokeninfo: {
            ok: true,
            payload: { aud: TEST_CLIENT_ID, exp: FUTURE_EXP, sub: badSub, email: "bad@gmail.com", email_verified: "true" },
          },
          userinfo: {
            ok: true,
            payload: { sub: badSub, email: "bad@gmail.com", email_verified: true },
          },
        },
        invoke: () => googleAuth2("gmail-token"),
      },
      {
        label: "unverified email",
        handlers: {
          tokeninfo: {
            ok: true,
            payload: { aud: TEST_CLIENT_ID, exp: FUTURE_EXP, sub: badSub, email: "bad@dlsu.edu.ph", email_verified: "true" },
          },
          userinfo: {
            ok: true,
            payload: { sub: badSub, email: "bad@dlsu.edu.ph", email_verified: false, hd: "dlsu.edu.ph" },
          },
        },
        invoke: () => googleAuth2("unverified-token"),
      },
      {
        label: "subject mismatch between tokeninfo and userinfo",
        handlers: {
          tokeninfo: {
            ok: true,
            payload: { aud: TEST_CLIENT_ID, exp: FUTURE_EXP, sub: "different-sub", email: "bad@dlsu.edu.ph", email_verified: "true" },
          },
          userinfo: {
            ok: true,
            payload: { sub: badSub, email: "bad@dlsu.edu.ph", email_verified: true, hd: "dlsu.edu.ph" },
          },
        },
        invoke: () => googleAuth2("mismatch-sub-token"),
      },
      {
        label: "wrong issuer (id_token)",
        handlers: {
          tokeninfo: {
            ok: true,
            payload: { iss: "https://evil.example", aud: TEST_CLIENT_ID, exp: FUTURE_EXP, sub: badSub, email: "bad@dlsu.edu.ph", email_verified: "true", hd: "dlsu.edu.ph" },
          },
        },
        invoke: () => googleAuthFromIdToken("bad-iss-token"),
      },
      {
        label: "missing hd claim on userinfo",
        handlers: {
          tokeninfo: {
            ok: true,
            payload: { aud: TEST_CLIENT_ID, exp: FUTURE_EXP, sub: badSub, email: "bad@dlsu.edu.ph", email_verified: "true" },
          },
          userinfo: {
            ok: true,
            payload: { sub: badSub, email: "bad@dlsu.edu.ph", email_verified: true },
          },
        },
        invoke: () => googleAuth2("missing-hd-userinfo-token"),
      },
      {
        label: "missing hd claim on id_token",
        handlers: {
          tokeninfo: {
            ok: true,
            payload: { iss: "https://accounts.google.com", aud: TEST_CLIENT_ID, exp: FUTURE_EXP, sub: badSub, email: "bad@dlsu.edu.ph", email_verified: "true" },
          },
        },
        invoke: () => googleAuthFromIdToken("missing-hd-id-token"),
      },
      {
        label: "failed userinfo",
        handlers: {
          tokeninfo: {
            ok: true,
            payload: { aud: TEST_CLIENT_ID, exp: FUTURE_EXP, sub: badSub, email: "bad@dlsu.edu.ph", email_verified: "true" },
          },
          userinfo: { ok: false, payload: {} },
        },
        invoke: () => googleAuth2("failed-userinfo-token"),
      },
    ];

    for (const nc of negativeCases) {
      const restore = withMockedFetch(nc.handlers);
      try {
        await expectRejectWithoutDbWrite(nc.label, badSub, nc.invoke);
      } finally {
        globalThis.fetch = restore;
      }
    }

    await cleanTestUsers();
    console.log("\n✅ ALL AUTH SERVICE TESTS PASSED!\n");
  } catch (error) {
    await cleanTestUsers();
    console.error("\n❌ AUTH SERVICE TEST FAILED:", error);
    throw error;
  } finally {
    if (prevClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevClientId;
    await pool.end();
  }
}

if (
  process.argv[1]?.endsWith("auth.service.test.ts") ||
  process.argv[1]?.endsWith("auth.service.test.js")
) {
  runAuthServiceTests().catch(() => process.exit(1));
}
