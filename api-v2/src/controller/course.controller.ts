import type { FastifyReply, FastifyRequest } from "fastify";
import {
  ScraperExecutionGuard,
  isScraperAuthorized,
  isScraperEnabled,
  parseAdminEmails,
  validateFetchInput,
} from "../config/scraper.js";
import * as CourseService from "../services/course.service.js";

const scraperGuard = new ScraperExecutionGuard();

export async function fetchCourses(
  req: FastifyRequest<{ Body?: { campus?: number; part?: number; term?: number; course?: string } }>,
  reply: FastifyReply,
) {
  if (!isScraperEnabled()) {
    return reply.code(503).send({ message: "Course scraper is disabled in this environment." });
  }

  const adminAllowlist = parseAdminEmails(process.env.SCRAPER_ADMIN_EMAILS);
  if (!isScraperAuthorized(req.user?.email, adminAllowlist)) {
    return reply.code(403).send({ message: "Forbidden" });
  }

  const parsed = validateFetchInput(req.body ?? {});
  if (!parsed.ok) {
    return reply.code(400).send({ message: parsed.error });
  }

  const cooldownMs = Math.max(0, Number(process.env.SCRAPER_COOLDOWN_MS) || 60_000);
  const timeoutMs = Math.max(5_000, Math.min(300_000, Number(process.env.SCRAPER_TIMEOUT_MS) || 120_000));
  const lock = scraperGuard.tryAcquire(cooldownMs);
  if (lock === "busy") {
    return reply.code(409).send({ message: "A course fetch is already in progress." });
  }
  if (lock === "cooldown") {
    return reply.code(429).send({ message: "Course fetch cooldown active. Try again later." });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { campus, part, term, course } = parsed.value;
    await Promise.race([
      CourseService.fetchCourses(campus, part, term, course),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Scraper timeout")), timeoutMs);
      }),
    ]);
    return reply.code(200).send({ message: "Courses fetched successfully." });
  } catch (err) {
    reply.log.error(err, "fetchCourses error");
    const msg = err instanceof Error ? err.message : "";
    if (["Parsing error", "OTP", "Fetch", "Login"].includes(msg)) {
      return reply.code(400).send({ message: msg });
    }
    if (msg === "Scraper timeout") {
      return reply.code(504).send({ message: "Course fetch timed out." });
    }
    return reply.code(500).send({ message: "Internal server error." });
  } finally {
    if (timer) clearTimeout(timer);
    scraperGuard.release();
  }
}

export async function getCourseById(
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
) {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      return reply.code(400).send({ message: "Invalid course ID." });
    }

    const course = await CourseService.getCourseById(id);

    if (!course) {
      return reply.code(404).send({ message: "Course not found." });
    }
    return reply.code(200).send(course);
  } catch (error) {
    reply.log.error(error);
    return reply.code(500).send({ message: "Internal server error." });
  }
}

export async function getAllCoursesByCourseName(
  req: FastifyRequest<{ Params: { courseName: string } }>,
  reply: FastifyReply,
) {
  try {
    const name = req.params.courseName;

    if (!name) {
      return reply.code(400).send({ message: "No course name was given." });
    }

    const courses = await CourseService.getAllCoursesByCourseName(name);

    if (!courses || courses.length === 0) {
      return reply.code(404).send({ message: "Course/s not found." });
    }
    return reply.code(200).send(courses);
  } catch (error) {
    reply.log.error(error);
    return reply.code(500).send({ message: "Internal server error." });
  }
}

export async function getCampuses(
  _request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const campuses = await CourseService.getUniqueCampuses();
    return reply.code(200).send(campuses);
  } catch (error) {
    reply.log.error(error);
    return reply.code(500).send({ message: "Internal server error." });
  }
}

export async function getTerms(
  _request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const terms = await CourseService.getUniqueTerms();
    return reply.code(200).send(terms);
  } catch (error) {
    reply.log.error(error);
    return reply.code(500).send({ message: "Internal server error." });
  }
}

export async function getCourseList(
  _request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const courses = await CourseService.getCourseList();
    return reply.code(200).send(courses);
  } catch (error) {
    reply.log.error(error);
    return reply.code(500).send({ message: "Internal server error." });
  }
}
