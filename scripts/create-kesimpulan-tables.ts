// Migrasi skema (aditif, idempoten) untuk fitur Kesimpulan Pengiriman.
// Postgres direktori; satu baris per perusahaan_kode.
// Hanya CREATE ... IF NOT EXISTS / ADD COLUMN IF NOT EXISTS. Tidak pernah DROP atau DELETE.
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

  // Data referensi global (bukan per perusahaan): usaha dari Overture Places.
  await pg.query(`
    CREATE TABLE IF NOT EXISTS tempat_overture (
      id TEXT PRIMARY KEY,
      nama TEXT NOT NULL,
      kategori TEXT NOT NULL,
      confidence REAL NOT NULL,
      lat DOUBLE PRECISION NOT NULL,
      lng DOUBLE PRECISION NOT NULL,
      alamat TEXT,
      telepon TEXT,
      rilis TEXT NOT NULL,
      diimpor_pada TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await pg.query(
    `CREATE INDEX IF NOT EXISTS tempat_overture_lat_lng_idx ON tempat_overture (lat, lng)`,
  );
  // Telepon (Overture phones[1]) untuk tooltip calon mitra — ditambahkan
  // 2026-12-11; tabel lama mendapat kolomnya di sini, isinya lewat impor ulang.
  await pg.query(`ALTER TABLE tempat_overture ADD COLUMN IF NOT EXISTS telepon TEXT`);
  console.log("tempat_overture siap.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
