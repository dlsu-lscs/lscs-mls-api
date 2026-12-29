-- Widen users.picture_url so longer Google OAuth / Workspace avatar URLs (>120 chars)
-- do not fail INSERT/UPDATE with PostgreSQL 22001 during live sign-in.
-- Metadata-only widening in PostgreSQL; preserves 0000_initial.sql checksum.

ALTER TABLE users
    ALTER COLUMN picture_url TYPE VARCHAR(2048);
