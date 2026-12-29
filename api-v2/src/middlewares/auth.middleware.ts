import jwt from 'jsonwebtoken';
import type { FastifyRequest, FastifyReply, RouteGenericInterface } from "fastify";

interface JwtPayload {
  userId: string;
  email?: string;
  givenName?: string;
  familyName?: string;
  pictureUrl?: string;
}

declare module "fastify" {
  interface FastifyRequest {
    user?: JwtPayload;
  }
}

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.trim().length === 0) {
    throw new Error("JWT_SECRET not configured");
  }
  return secret;
}

export const authMiddleware = async <
  T extends RouteGenericInterface = RouteGenericInterface,
>(
  req: FastifyRequest<T>,
  reply: FastifyReply,
) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return reply.code(401).send({ message: "Authentication required." });
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) {
    return reply.code(401).send({ message: "Authentication required." });
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ["HS256"],
    }) as JwtPayload;
    if (!decoded?.userId || typeof decoded.userId !== "string") {
      return reply.code(401).send({ message: "Invalid or expired token." });
    }
    req.user = decoded;
  } catch {
    return reply.code(401).send({ message: "Invalid or expired token." });
  }
};

export default authMiddleware;
