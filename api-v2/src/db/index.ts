import dotenv from 'dotenv';
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

dotenv.config();

const connectionString = process.env.DB_URL;

if (!connectionString) {
  throw new Error("DB_URL not configured");
}

export const pool = new Pool({
  connectionString,
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 30_000,
});

// Prevent unhandled 'error' events from crashing the process when an idle
// PostgreSQL client disconnects during a database restart or network blip.
pool.on("error", (err) => {
  console.error("Unexpected idle PostgreSQL client error:", err.message);
});

export const db = drizzle(pool);
