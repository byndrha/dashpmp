// Posisi GPS driver saat "Tiba" (geser Tiba biasa maupun "Drop di lokasi
// ini") di DashboardPengirimanStopDelivery — dipakai status titik mitra
// "Terverifikasi". Spec: docs/superpowers/specs/2026-11-28-akurasi-titik-mitra-design.md.
// Idempoten & hanya menambah kolom NULL (aman diulang, tidak mengubah baris).
//
// Jalankan per tenant SEBELUM kode ter-deploy (recordStopArrival menulis
// kolom ini — tenant tanpa kolom ini akan gagal saat driver geser Tiba):
//   npx tsx scripts/create-tiba-gps-columns.ts
//   ESKRISTAL_PERUSAHAAN_KODE=<kode tenant lain> npx tsx scripts/create-tiba-gps-columns.ts
import "dotenv/config";
import { getPool } from "../src/lib/db";

async function main() {
  const pool = await getPool();

  await pool.request().query(`
    IF COL_LENGTH('DashboardPengirimanStopDelivery', 'TibaLatitude') IS NULL
      ALTER TABLE DashboardPengirimanStopDelivery ADD TibaLatitude DECIMAL(10,7) NULL;
    IF COL_LENGTH('DashboardPengirimanStopDelivery', 'TibaLongitude') IS NULL
      ALTER TABLE DashboardPengirimanStopDelivery ADD TibaLongitude DECIMAL(10,7) NULL;
    IF COL_LENGTH('DashboardPengirimanStopDelivery', 'TibaAkurasiM') IS NULL
      ALTER TABLE DashboardPengirimanStopDelivery ADD TibaAkurasiM INT NULL;
  `);

  console.log("Selesai: kolom TibaLatitude/TibaLongitude/TibaAkurasiM di DashboardPengirimanStopDelivery siap.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
