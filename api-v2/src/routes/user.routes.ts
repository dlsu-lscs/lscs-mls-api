import type { FastifyPluginAsync } from "fastify";
import * as UserController from "../controller/user.controller.js";
import type { UpdateUser } from "../dtos/user.dto.js";
import { authMiddleware } from "../middlewares/auth.middleware.js";
import { requireSelf } from "../middlewares/requireSelf.js";

const userRoutes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authMiddleware);

  // Admin role does not exist yet: fail closed on user creation and enumeration.
  // Accounts are provisioned exclusively via Google OAuth (AuthService).
  app.post("/", async (_req, reply) => {
    return reply.code(403).send({ message: "Forbidden" });
  });
  app.get("/", async (_req, reply) => {
    return reply.code(403).send({ message: "Forbidden" });
  });

  // Self-only routes for /users/:id
  app.get<{ Params: { id: string } }>(
    "/:id",
    { preHandler: requireSelf },
    UserController.getUserById,
  );
  app.put<{ Params: { id: string }; Body: UpdateUser }>(
    "/:id",
    { preHandler: requireSelf },
    UserController.updateUser,
  );
  app.delete<{ Params: { id: string } }>(
    "/:id",
    { preHandler: requireSelf },
    UserController.deleteUser,
  );
};

export default userRoutes;
