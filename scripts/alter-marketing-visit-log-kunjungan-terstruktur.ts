// Kolom hasil kunjungan terstruktur (penagihan + pemesanan + catatan) di
// DashboardMarketingVisitLog. Semua nullable: baris lama tetap valid.
// Spec: docs/superpowers/specs/2026-12-28-kunjungan-terstruktur-design.md
// Idempoten & hanya menambah (aman diulang).
//
// Jalankan per tenant SEBELUM kode ter-deploy (MKEsindo, lalu DemoEsKristal):
//   npx tsx scripts/alter-marketing-visit-log-kunjungan-terstruktur.ts
//   ESKRISTAL_PERUSAHAAN_KODE=demokristal npx tsx scripts/alter-marketing-visit-log-kunjungan-terstruktur.ts
import "dotenv/config";
import { getPool } from "../src/lib/db";

const KOLOM: [nama: string, tipe: string][] = [
  ["JenisKunjungan", "VARCHAR(64)"],
  ["HasilPenagihan", "BIT"],
  ["JumlahBayar", "DECIMAL(18,2)"],
  ["MetodeBayar", "VARCHAR(16)"],
  ["FotoBuktiTransferPath", "VARCHAR(512)"],
  ["PemesananSalesOrderID", "VARCHAR(16)"],
  ["Catatan", "NVARCHAR(500)"],
];

async function main() {
  const pool = await getPool();

  for (const [nama, tipe] of KOLOM) {
    await pool.request().query(`
      IF COL_LENGTH('DashboardMarketingVisitLog', '${nama}') IS NULL
      ALTER TABLE DashboardMarketingVisitLog ADD ${nama} ${tipe} NULL
    `);
  }

  // ALTER pada tabel yang tidak ada akan melempar error di atas, jadi sampai
  // sini semua kolom sudah tersedia.
  console.log(`Selesai: ${KOLOM.length} kolom kunjungan terstruktur di DashboardMarketingVisitLog siap.`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
