// Migrasi aditif & idempoten (2026-12-11): armada_gps_riwayat mendapat
// perusahaan_id supaya GPS Kendaraan bisa dipakai PT lain (Es Balok:
// PMPutra/PMPersada/PMPakis, masing-masing akun SoloFleet sendiri).
// Baris lama otomatis bernilai 1 (MKEsindo) lewat DEFAULT — sebelum ini
// hanya MKEsindo yang menyinkron GPS. Tidak ada DROP/DELETE.
//
// Usage: npx tsx scripts/tambah-perusahaan-armada-gps.ts
import "dotenv/config";
import { getPgPool } from "../src/lib/pg";

async function main() {
  const pg = getPgPool();
  const db = (await pg.query<{ db: string }>(`SELECT current_database() AS db`)).rows[0].db;
  console.log(`== Postgres direktori -> ${db}`);
  const sebelum = (await pg.query(`SELECT count(*)::int AS n FROM armada_gps_riwayat`)).rows[0].n;
  await pg.query(`ALTER TABLE armada_gps_riwayat ADD COLUMN IF NOT EXISTS perusahaan_id INTEGER NOT NULL DEFAULT 1`);
  await pg.query(
    `CREATE INDEX IF NOT EXISTS armada_gps_riwayat_perusahaan_perangkat_idx
       ON armada_gps_riwayat (perusahaan_id, provider, external_vehicle_id, recorded_at DESC)`
  );
  const ringkas = (
    await pg.query(`SELECT perusahaan_id, count(*)::int AS n FROM armada_gps_riwayat GROUP BY 1 ORDER BY 1`)
  ).rows;
  console.log(`Baris sebelum: ${sebelum}`, ringkas);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
