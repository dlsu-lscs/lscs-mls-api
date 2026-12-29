import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Client } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../drizzle");
const LOCK_ID = 74219001; // stable advisory lock ID for lscs-mls-api migrations

const statusOnly = process.argv.includes("--status");
const dbUrl = process.env.DB_URL;

if (!dbUrl) {
  console.error("ERROR: DB_URL is required.");
  process.exit(1);
}

function listMigrations() {
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    throw new Error(`Migrations directory not found: ${MIGRATIONS_DIR}`);
  }
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort();
}

function sha256(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

async function run() {
  const client = new Client({ connectionString: dbUrl, connectionTimeoutMillis: 5_000, statement_timeout: 60_000 });
  await client.connect();

  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);

    // Status is genuinely read-only, including on an empty database.
    if (statusOnly) await client.query("BEGIN READ ONLY");
    const registry = await client.query("SELECT to_regclass('schema_migrations') AS registry");
    const hasRegistry = registry.rows[0].registry !== null;
    const appliedRes = hasRegistry
      ? await client.query("SELECT filename, sha256, applied_at FROM schema_migrations ORDER BY filename ASC")
      : { rows: [] };
    const applied = new Map(appliedRes.rows.map((r) => [r.filename, r]));
    const files = listMigrations();
    if (files.length === 0) throw new Error("No migration files found.");
    for (const filename of applied.keys()) {
      if (!files.includes(filename)) throw new Error(`Applied migration is missing locally: ${filename}`);
    }

    // An untracked existing MLS schema is not a fresh database. Never silently
    // adopt it with CREATE TABLE IF NOT EXISTS; require a reviewed baseline.
    if (!applied.has("0000_initial.sql")) {
      const existing = await client.query(`
        SELECT table_name FROM information_schema.tables
        WHERE table_schema = current_schema()
          AND table_name IN ('courses', 'course_timeslots', 'course_enrollments', 'users', 'selected_courses')
      `);
      if (existing.rowCount > 0) {
        throw new Error("Untracked existing MLS schema; explicit baseline review required.");
      }
    }

    if (!statusOnly && !hasRegistry) {
      await client.query(`
        CREATE TABLE schema_migrations (
          filename TEXT PRIMARY KEY,
          sha256 TEXT NOT NULL,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
    }

    for (const file of files) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      const hash = sha256(sql);
      const existing = applied.get(file);

      if (existing) {
        if (existing.sha256 !== hash) {
          throw new Error(
            `Checksum drift detected for applied migration ${file}: expected ${existing.sha256}, found ${hash}`,
          );
        }
        console.log(`[applied] ${file} (${existing.applied_at.toISOString()})`);
        continue;
      }

      if (statusOnly) {
        console.log(`[pending] ${file}`);
        continue;
      }

      console.log(`[applying] ${file}`);
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO schema_migrations (filename, sha256) VALUES ($1, $2)",
          [file, hash],
        );
        await client.query("COMMIT");
        console.log(`[ok] ${file}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }

    if (statusOnly) {
      const pendingCount = files.filter((f) => !applied.has(f)).length;
      console.log(`Status: ${applied.size} applied, ${pendingCount} pending.`);
      await client.query("COMMIT");
    } else {
      console.log(`Migrations complete (${files.length} total checked).`);
    }
  } finally {
    if (statusOnly) {
      try { await client.query("ROLLBACK"); } catch { /* connection may be closed */ }
    }
    try {
      await client.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]);
    } catch {
      // Ignore unlock errors on broken connection
    }
    await client.end();
  }
}

run().catch((err) => {
  console.error("Migration failed:", err.message);
  process.exit(1);
});
