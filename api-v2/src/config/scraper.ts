import { ALLOWED_EMAIL_DOMAIN } from "./auth.js";

const COURSE_CODE_RE = /^([A-Z0-9][A-Z0-9 -]{0,19})?$/;

export interface FetchCoursesInput {
  campus: number;
  part: number;
  term: number;
  course: string;
}

export function isScraperEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ENABLE_COURSE_SCRAPER === "true";
}

export function parseAdminEmails(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.endsWith(`@${ALLOWED_EMAIL_DOMAIN}`) && e.split("@").length === 2 && e.split("@")[0].length > 0);
}

export function isScraperAuthorized(email: string | undefined, allowlist: readonly string[]): boolean {
  if (!email || allowlist.length === 0) return false;
  return allowlist.includes(email.trim().toLowerCase());
}

export function validateFetchInput(raw: {
  campus?: unknown;
  part?: unknown;
  term?: unknown;
  course?: unknown;
}): { ok: true; value: FetchCoursesInput } | { ok: false; error: string } {
  const campus = raw.campus === undefined ? 0 : Number(raw.campus);
  const part = raw.part === undefined ? 0 : Number(raw.part);
  const term = raw.term === undefined ? 0 : Number(raw.term);
  const course = raw.course === undefined ? "" : String(raw.course).trim().toUpperCase();

  if (!Number.isInteger(campus) || campus < 0 || campus > 99) {
    return { ok: false, error: "Invalid campus parameter." };
  }
  if (!Number.isInteger(part) || part < 0 || part > 99) {
    return { ok: false, error: "Invalid part parameter." };
  }
  if (!Number.isInteger(term) || term < 0 || term > 999999) {
    return { ok: false, error: "Invalid term parameter." };
  }
  if (!COURSE_CODE_RE.test(course)) {
    return { ok: false, error: "Invalid course code filter." };
  }

  return { ok: true, value: { campus, part, term, course } };
}

export class ScraperExecutionGuard {
  private running = false;
  private lastFinishedAt = 0;

  tryAcquire(cooldownMs: number, now: number = Date.now()): "ok" | "busy" | "cooldown" {
    if (this.running) return "busy";
    if (this.lastFinishedAt > 0 && now - this.lastFinishedAt < cooldownMs) {
      return "cooldown";
    }
    this.running = true;
    return "ok";
  }

  release(now: number = Date.now()): void {
    this.running = false;
    this.lastFinishedAt = now;
  }
}
