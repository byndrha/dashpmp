// Migrasi skema (aditif, idempoten) untuk fitur Kesimpulan Pengiriman.
// Postgres direktori; satu baris per perusahaan_kode.
// Hanya CREATE ... IF NOT EXISTS. Tidak pernah DROP atau DELETE.
//
// Usage: npx tsx scripts/create-kesimpulan-tables.ts
import "dotenv/config";
import { getPgPool } from "../src/lib/pg";

async function main() {
  const pg = getPgPool();
  const db = (await pg.query<{ db: string }>(`SELECT current_database() AS db`))
    .rows[0].db;
  console.log(`== Postgres direktori -> current_database() = ${db}`);

  await pg.query(`
    CREATE TABLE IF NOT EXISTS kesimpulan_pengaturan (
      perusahaan_kode TEXT PRIMARY KEY,
      ambang JSONB NOT NULL DEFAULT '{}',
      diubah_oleh TEXT,
      diubah_pada TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  console.log("kesimpulan_pengaturan siap.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
