-- Minimal synthetic, non-sensitive course fixture for isolated nonproduction acceptance testing.
-- DO NOT run against production or without explicit MLS owner approval.
-- Safe to re-run (idempotent WHERE NOT EXISTS guards). Contains ZERO personal or real student data.
--
-- Validates:
--   1. Course metadata routes (/courses/campuses, /courses/terms, /courses/list)
--   2. Course search (/courses/search/TEST-MLS101)
--   3. Non-overlapping add + reload persistence + cross-session retrieval + delete (TEST-MLS101 + TEST-MLS102)
--   4. Overlap conflict detection returning HTTP 409 (TEST-MLS101 vs TEST-CONFLICT1)

BEGIN;

-- 1. TEST-MLS101 (Monday 09:00-10:30)
INSERT INTO courses (course_name, section, remarks, modality, term, campus)
SELECT 'TEST-MLS101', 'T1', 'Synthetic acceptance fixture', 'Hybrid', 'Acceptance Term', 'Manila'
WHERE NOT EXISTS (
  SELECT 1 FROM courses WHERE course_name = 'TEST-MLS101' AND section = 'T1' AND term = 'Acceptance Term'
);

INSERT INTO course_enrollments (enroll_cap, enrolled, course_id)
SELECT 30, 12, c.cid
FROM courses c
WHERE c.course_name = 'TEST-MLS101' AND c.section = 'T1' AND c.term = 'Acceptance Term'
  AND NOT EXISTS (SELECT 1 FROM course_enrollments e WHERE e.course_id = c.cid);

INSERT INTO course_timeslots (day, time, room, instructor, course_id)
SELECT 'M', '09:00-10:30', 'TEST-101', 'Synthetic Instructor A', c.cid
FROM courses c
WHERE c.course_name = 'TEST-MLS101' AND c.section = 'T1' AND c.term = 'Acceptance Term'
  AND NOT EXISTS (SELECT 1 FROM course_timeslots t WHERE t.course_id = c.cid);

-- 2. TEST-MLS102 (Tuesday 11:00-12:30 — non-overlapping with TEST-MLS101)
INSERT INTO courses (course_name, section, remarks, modality, term, campus)
SELECT 'TEST-MLS102', 'T1', 'Synthetic acceptance fixture', 'Fully Online', 'Acceptance Term', 'Manila'
WHERE NOT EXISTS (
  SELECT 1 FROM courses WHERE course_name = 'TEST-MLS102' AND section = 'T1' AND term = 'Acceptance Term'
);

INSERT INTO course_enrollments (enroll_cap, enrolled, course_id)
SELECT 25, 8, c.cid
FROM courses c
WHERE c.course_name = 'TEST-MLS102' AND c.section = 'T1' AND c.term = 'Acceptance Term'
  AND NOT EXISTS (SELECT 1 FROM course_enrollments e WHERE e.course_id = c.cid);

INSERT INTO course_timeslots (day, time, room, instructor, course_id)
SELECT 'T', '11:00-12:30', 'ONLINE', 'Synthetic Instructor B', c.cid
FROM courses c
WHERE c.course_name = 'TEST-MLS102' AND c.section = 'T1' AND c.term = 'Acceptance Term'
  AND NOT EXISTS (SELECT 1 FROM course_timeslots t WHERE t.course_id = c.cid);

-- 3. TEST-CONFLICT1 (Monday 09:30-11:00 — intentionally overlaps TEST-MLS101 for 409 test)
INSERT INTO courses (course_name, section, remarks, modality, term, campus)
SELECT 'TEST-CONFLICT1', 'T1', 'Synthetic overlap test', 'Hybrid', 'Acceptance Term', 'Manila'
WHERE NOT EXISTS (
  SELECT 1 FROM courses WHERE course_name = 'TEST-CONFLICT1' AND section = 'T1' AND term = 'Acceptance Term'
);

INSERT INTO course_enrollments (enroll_cap, enrolled, course_id)
SELECT 20, 5, c.cid
FROM courses c
WHERE c.course_name = 'TEST-CONFLICT1' AND c.section = 'T1' AND c.term = 'Acceptance Term'
  AND NOT EXISTS (SELECT 1 FROM course_enrollments e WHERE e.course_id = c.cid);

INSERT INTO course_timeslots (day, time, room, instructor, course_id)
SELECT 'M', '09:30-11:00', 'TEST-102', 'Synthetic Instructor C', c.cid
FROM courses c
WHERE c.course_name = 'TEST-CONFLICT1' AND c.section = 'T1' AND c.term = 'Acceptance Term'
  AND NOT EXISTS (SELECT 1 FROM course_timeslots t WHERE t.course_id = c.cid);

COMMIT;

-- Cleanup after acceptance (run manually only after owner approval):
-- DELETE FROM courses WHERE course_name IN ('TEST-MLS101', 'TEST-MLS102', 'TEST-CONFLICT1') AND term = 'Acceptance Term';
