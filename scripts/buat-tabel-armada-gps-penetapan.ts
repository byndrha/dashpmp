// Migrasi skema (aditif, idempoten) — penetapan manual perangkat GPS
// (provider + external_vehicle_id) ke Armada dashpmp. Mengalahkan pencocokan
// plat otomatis: perangkat Hino tanpa plat (hanya VIN) atau plat berbeda
// ejaan tetap bisa dihubungkan ke armadanya dari halaman GPS Kendaraan.
//
// Hanya CREATE ... IF NOT EXISTS. Tidak pernah DROP atau DELETE.
//
// Usage: npx tsx scripts/buat-tabel-armada-gps-penetapan.ts
import "dotenv/config";
import { getPgPool } from "../src/lib/pg";

async function main() {
  const pg = getPgPool();
  const db = (await pg.query<{ db: string }>(`SELECT current_database() AS db`)).rows[0].db;
  console.log(`== Postgres direktori -> current_database() = ${db}`);

  await pg.query(`
    CREATE TABLE IF NOT EXISTS armada_gps_penetapan (
      perusahaan_id integer NOT NULL REFERENCES perusahaan(id) ON DELETE CASCADE,
      provider text NOT NULL,
      external_vehicle_id text NOT NULL,
      armada_id integer NOT NULL,
      ditetapkan_oleh text NULL,
      ditetapkan_pada timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (perusahaan_id, provider, external_vehicle_id)
    )
  `);
  console.log("armada_gps_penetapan siap.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
