import type { FastifyPluginAsync } from "fastify";
import * as AuthController from "../controller/auth.controller.js";

const authRoutes: FastifyPluginAsync = async (app) => {
  app.get("/google/start", AuthController.startGoogleOAuth);
  app.post<{ Body?: { token?: string } }>("/google", AuthController.handleAuthentication);
  app.get<{ Querystring: { code?: string; state?: string } }>(
    "/google/callback",
    AuthController.handleCallback,
  );
};

export default authRoutes;
