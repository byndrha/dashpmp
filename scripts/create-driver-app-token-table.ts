// Idempotent setup for the driver_app_token table — one row per DrivePMP
// device login (Bearer token, only its SHA-256 hash stored). Safe to re-run.
//
// Usage: npx tsx scripts/create-driver-app-token-table.ts
import "dotenv/config";
import { Client } from "pg";

async function main() {
  const client = new Client({
    host: process.env.DIRECTORY_DB_HOST,
    port: Number(process.env.DIRECTORY_DB_PORT || 5432),
    user: process.env.DIRECTORY_DB_USER,
    password: process.env.DIRECTORY_DB_PASSWORD,
    database: process.env.DIRECTORY_DB_NAME,
    ssl: process.env.DIRECTORY_DB_SSL === "true" ? { rejectUnauthorized: false } : false,
  });
  await client.connect();
  try {
    await client.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS driver_app_token (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        akun_id INTEGER NOT NULL REFERENCES akun(id),
        token_hash TEXT NOT NULL UNIQUE,
        perangkat TEXT,
        dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT now(),
        terakhir_dipakai TIMESTAMPTZ NOT NULL DEFAULT now(),
        kedaluwarsa TIMESTAMPTZ NOT NULL,
        dicabut_pada TIMESTAMPTZ
      )
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS driver_app_token_akun_id_idx ON driver_app_token (akun_id) WHERE dicabut_pada IS NULL
    `);
    console.log("driver_app_token table ready.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
