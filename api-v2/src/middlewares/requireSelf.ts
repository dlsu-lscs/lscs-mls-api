import type { FastifyRequest, FastifyReply } from "fastify";
import { getUidByGoogleId } from "../services/user.service.js";

export async function requireSelf(
  req: FastifyRequest<{
    Params: { id?: string; userId?: string };
  }>,
  reply: FastifyReply,
) {
  if (!req.user?.userId) {
    return reply.code(401).send({ message: "Unauthorized" });
  }

  const rawTarget = req.params.id ?? req.params.userId;
  const targetId = Number(rawTarget);
  if (!rawTarget || !Number.isInteger(targetId) || targetId <= 0) {
    return reply.code(400).send({ message: "Invalid user ID." });
  }

  const authUid = await getUidByGoogleId(req.user.userId);
  if (authUid === null || authUid !== targetId) {
    return reply.code(403).send({ message: "Forbidden" });
  }
}
