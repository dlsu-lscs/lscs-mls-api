import Fastify from "fastify";
import cors from "@fastify/cors";
import jwt from "jsonwebtoken";
import { getJwtSecret } from "../src/middlewares/auth.middleware.js";
import userRoutes from "../src/routes/user.routes.js";
import { createUser, deleteUser } from "../src/services/user.service.js";

function signTestJwt(userId: string, email: string, uid: number): string {
  return jwt.sign({ userId, email, uid }, getJwtSecret(), {
    algorithm: "HS256",
    expiresIn: "1h",
  });
}

export async function runUserControllerTests() {
  console.log("=========================================");
  console.log("  RUNNING USER CONTROLLER / ROUTE TESTS");
  console.log("=========================================\n");

  const app = Fastify({ logger: false });
  await app.register(cors);
  await app.register(userRoutes, { prefix: "/users" });
  await app.ready();

  let user1Id: number | null = null;
  let user2Id: number | null = null;

  try {
    // Seed two users directly (POST /users fails closed pending admin role).
    const u1 = await createUser({
      email: "ctrl.test1@dlsu.edu.ph",
      givenName: "CtrlTest",
      familyName: "One",
      userId: "ctrl-user-001",
      pictureUrl: "https://example.com/ctrl1.png",
    });
    const u2 = await createUser({
      email: "ctrl.test2@dlsu.edu.ph",
      givenName: "CtrlTest",
      familyName: "Two",
      userId: "ctrl-user-002",
      pictureUrl: "https://example.com/ctrl2.png",
    });
    if (!u1 || !u2) {
      throw new Error("Failed to seed test users");
    }
    user1Id = u1.id;
    user2Id = u2.id;
    const h1 = { authorization: `Bearer ${signTestJwt(u1.userId, u1.email ?? "", u1.id)}` };

    // 1. Unauthenticated requests -> 401
    for (const [method, url] of [
      ["GET", "/users"],
      ["POST", "/users"],
      ["GET", `/users/${u1.id}`],
      ["PUT", `/users/${u1.id}`],
      ["DELETE", `/users/${u1.id}`],
    ] as const) {
      const res = await app.inject({ method, url, payload: method === "POST" || method === "PUT" ? {} : undefined });
      if (res.statusCode !== 401) {
        throw new Error(`Expected 401 for unauthenticated ${method} ${url}, got ${res.statusCode}`);
      }
    }
    console.log("✓ unauthenticated /users* -> 401 Unauthorized");

    // 2. Authenticated enumeration & direct user creation -> 403 fail-closed
    const resList = await app.inject({ method: "GET", url: "/users", headers: h1 });
    if (resList.statusCode !== 403) {
      throw new Error(`Expected 403 for GET /users, got ${resList.statusCode}`);
    }
    const resPost = await app.inject({ method: "POST", url: "/users", headers: h1, payload: {} });
    if (resPost.statusCode !== 403) {
      throw new Error(`Expected 403 for POST /users, got ${resPost.statusCode}`);
    }
    console.log("✓ GET /users & POST /users -> 403 Forbidden (fail-closed)");

    // 3. Cross-user IDOR attempts -> 403
    for (const [method, url, payload] of [
      ["GET", `/users/${u2.id}`, undefined],
      ["PUT", `/users/${u2.id}`, { givenName: "Tampered" }],
      ["DELETE", `/users/${u2.id}`, undefined],
    ] as const) {
      const res = await app.inject({ method, url, headers: h1, payload });
      if (res.statusCode !== 403) {
        throw new Error(`Expected 403 for IDOR ${method} ${url}, got ${res.statusCode}`);
      }
    }
    console.log("✓ cross-user GET/PUT/DELETE /users/:otherId -> 403 Forbidden");

    // 4. Invalid ID format -> 400
    const resInvalidId = await app.inject({ method: "GET", url: "/users/abc-not-a-number", headers: h1 });
    if (resInvalidId.statusCode !== 400) {
      throw new Error(`Expected 400 for non-numeric ID, got ${resInvalidId.statusCode}`);
    }
    console.log("✓ GET /users/abc -> 400 Bad Request");

    // 5. Self GET /users/:id -> 200
    const resSelfGet = await app.inject({ method: "GET", url: `/users/${u1.id}`, headers: h1 });
    if (resSelfGet.statusCode !== 200) {
      throw new Error(`GET /users/:id failed with status ${resSelfGet.statusCode}`);
    }
    console.log("✓ self GET /users/:id -> 200 OK");

    // 6. Self PUT /users/:id -> 200
    const resPut = await app.inject({
      method: "PUT",
      url: `/users/${u1.id}`,
      headers: h1,
      payload: { givenName: "UpdatedCtrlName" },
    });
    if (resPut.statusCode !== 200 || JSON.parse(resPut.body).givenName !== "UpdatedCtrlName") {
      throw new Error(`PUT /users/:id failed: ${resPut.body}`);
    }
    console.log("✓ self PUT /users/:id -> 200 OK");

    // 7. Self PUT /users/:id (empty payload) -> 400
    const resPutEmpty = await app.inject({ method: "PUT", url: `/users/${u1.id}`, headers: h1, payload: {} });
    if (resPutEmpty.statusCode !== 400) {
      throw new Error(`Expected 400 for empty update payload, got ${resPutEmpty.statusCode}`);
    }
    console.log("✓ self PUT /users/:id (empty body) -> 400 Bad Request");

    // 8. Self DELETE /users/:id -> 200; subsequent self GET -> 403 (user no longer exists)
    const resDelete = await app.inject({ method: "DELETE", url: `/users/${u1.id}`, headers: h1 });
    if (resDelete.statusCode !== 200) {
      throw new Error(`DELETE /users/:id failed with status ${resDelete.statusCode}`);
    }
    user1Id = null;
    const resAfterDelete = await app.inject({ method: "DELETE", url: `/users/${u1.id}`, headers: h1 });
    if (resAfterDelete.statusCode !== 403) {
      throw new Error(`Expected 403 after self deletion, got ${resAfterDelete.statusCode}`);
    }
    console.log("✓ self DELETE /users/:id -> 200 OK (subsequent access -> 403)");

    console.log("\n✅ ALL USER CONTROLLER TESTS PASSED!\n");
  } catch (error) {
    console.error("\n❌ USER CONTROLLER TEST FAILED:", error);
    throw error;
  } finally {
    if (user1Id !== null) await deleteUser(user1Id).catch(() => {});
    if (user2Id !== null) await deleteUser(user2Id).catch(() => {});
    await app.close();
  }
}

if (
  process.argv[1]?.endsWith("user.controller.test.ts") ||
  process.argv[1]?.endsWith("user.controller.test.js")
) {
  runUserControllerTests().catch(() => process.exit(1));
}
