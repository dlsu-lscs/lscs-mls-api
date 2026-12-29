import Fastify from "fastify";
import dotenv from 'dotenv';
import cors from '@fastify/cors';
import { pool } from './db/index.js';
import courseRoutes from "./routes/course.routes.js";
import userRoutes from "./routes/user.routes.js";
import authRoutes from "./routes/auth.routes.js";
import selectedCoursesRoutes from "./routes/selected-courses.routes.js";
import { parseAllowedOrigins } from "./config/cors.js";
import { getJwtSecret } from "./middlewares/auth.middleware.js";
import { errorMiddleware } from "./middlewares/error.middleware.js";

dotenv.config();
const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || 'localhost';

// Fail closed at startup on misconfigured CORS_ORIGINS or missing JWT_SECRET.
const allowedOrigins = parseAllowedOrigins(process.env.CORS_ORIGINS);
getJwtSecret();

const app = Fastify({
  logger: true,
});

app.register(cors, {
  origin: allowedOrigins,
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
});

app.setErrorHandler(errorMiddleware);

// Liveness probe (process running; does not require DB)
app.get("/health/live", async () => {
  return {
    status: "ok",
    version: "v2 powered by Fastify",
    checks: {
      api: "ok",
    },
  };
});

// Readiness probe (verifies DB connectivity)
app.get("/health", async (_request, reply) => {
  try {
    await pool.query("SELECT 1");
    return {
      status: "ok",
      version: "v2 powered by Fastify",
      checks: {
        api: "ok",
        database: "ok",
      },
    };
  } catch {
    return reply.status(503).send({
      status: "degraded",
      version: "v2 powered by Fastify",
      checks: {
        api: "ok",
        database: "error",
      },
    });
  }
});

app.register(courseRoutes, { prefix: "/courses" });
app.register(userRoutes, { prefix: "/users" });
app.register(authRoutes, { prefix: "/auth" });
app.register(selectedCoursesRoutes);

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "Shutting down gracefully");
  try {
    await app.close();
    await pool.end();
    process.exit(0);
  } catch (error) {
    app.log.error(error, "Error during shutdown");
    process.exit(1);
  }
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

const start = async () => {
  try {
    await app.listen({ port, host });
    console.log(`mls-api is live on port http://${host}:${port}`);
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
};

start();
