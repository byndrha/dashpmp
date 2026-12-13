// Migrasi skema (aditif, idempoten) — peran tambahan akun (pasangan PT + Peran)
// untuk fitur pindah PT/peran tanpa login ulang.
//
// Hanya CREATE ... IF NOT EXISTS. Tidak pernah DROP atau DELETE.
//
// Usage: npx tsx scripts/buat-tabel-akun-peran-tambahan.ts
import "dotenv/config";
import { getPgPool } from "../src/lib/pg";

async function main() {
  const pg = getPgPool();
  const db = (await pg.query<{ db: string }>(`SELECT current_database() AS db`)).rows[0].db;
  console.log(`== Postgres direktori -> current_database() = ${db}`);

  await pg.query(`
    CREATE TABLE IF NOT EXISTS akun_peran_tambahan (
      akun_id integer NOT NULL REFERENCES akun(id) ON DELETE CASCADE,
      perusahaan_id integer NOT NULL REFERENCES perusahaan(id) ON DELETE CASCADE,
      peran_id integer NOT NULL REFERENCES peran(id) ON DELETE CASCADE,
      salesman_id text NULL,
      dibuat_pada timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (akun_id, peran_id)
    )
  `);
  console.log("akun_peran_tambahan siap.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
