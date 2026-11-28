// Log riwayat perubahan titik mitra (utama & lokasi pengiriman tambahan).
// Spec: docs/superpowers/specs/2026-11-28-akurasi-titik-mitra-design.md "Data".
// Idempoten & hanya menambah (aman diulang).
//
// Jalankan per tenant SEBELUM kode ter-deploy:
//   npx tsx scripts/create-mitra-titik-log-table.ts
//   ESKRISTAL_PERUSAHAAN_KODE=<kode tenant lain> npx tsx scripts/create-mitra-titik-log-table.ts
import "dotenv/config";
import { getPool } from "../src/lib/db";

async function main() {
  const pool = await getPool();

  // LokasiPengirimanID NULL = titik utama (DashboardMitraLocation).
  // LatLama/LngLama NULL = sebelumnya belum ada titik; LatBaru/LngBaru NULL = titik dihapus.
  await pool.request().query(`
    IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='DashboardMitraTitikLog' AND xtype='U')
    CREATE TABLE DashboardMitraTitikLog (
      TitikLogID         INT IDENTITY(1,1) PRIMARY KEY,
      BusinessPartnerID  VARCHAR(16) NOT NULL,
      LokasiPengirimanID INT NULL,
      LatLama            DECIMAL(10,7) NULL,
      LngLama            DECIMAL(10,7) NULL,
      LatBaru            DECIMAL(10,7) NULL,
      LngBaru            DECIMAL(10,7) NULL,
      JarakM             INT NULL,
      Sumber             VARCHAR(20) NOT NULL,
      AkurasiM           INT NULL,
      JadwalDetailID     INT NULL,
      VisitLogRef        INT NULL,
      OlehAkunID         VARCHAR(16) NOT NULL,
      Pada               DATETIME NOT NULL CONSTRAINT DF_DashboardMitraTitikLog_Pada DEFAULT GETDATE()
    )
  `);

  await pool.request().query(`
    IF NOT EXISTS (
      SELECT 1 FROM sys.indexes
      WHERE name = 'IX_DashboardMitraTitikLog_BP' AND object_id = OBJECT_ID('DashboardMitraTitikLog')
    )
      CREATE INDEX IX_DashboardMitraTitikLog_BP ON DashboardMitraTitikLog (BusinessPartnerID, TitikLogID DESC)
  `);

  console.log("Selesai: DashboardMitraTitikLog + indeks (BusinessPartnerID, TitikLogID DESC) siap.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
