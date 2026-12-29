// Pengajuan perubahan titik mitra yang menunggu persetujuan. Spec:
// docs/superpowers/specs/2026-12-29-persetujuan-titik-mitra-design.md.
// Idempoten & hanya menambah (aman diulang).
//
// Jalankan per tenant SEBELUM kode ter-deploy:
//   npx tsx scripts/create-mitra-titik-pengajuan-table.ts
//   ESKRISTAL_PERUSAHAAN_KODE=<kode tenant lain> npx tsx scripts/create-mitra-titik-pengajuan-table.ts
import "dotenv/config";
import { getPool } from "../src/lib/db";

async function main() {
  const pool = await getPool();

  // LokasiPengirimanID NULL = titik utama (DashboardMitraLocation).
  // LatLama/LngLama = titik saat diajukan, diganti titik yang ditimpa saat disetujui;
  // NULL = belum ada titik.
  await pool.request().query(`
    IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='DashboardMitraTitikPengajuan' AND xtype='U')
    CREATE TABLE DashboardMitraTitikPengajuan (
      PengajuanID        INT IDENTITY(1,1) PRIMARY KEY,
      BusinessPartnerID  VARCHAR(16) NOT NULL,
      LokasiPengirimanID INT NULL,
      LatLama            DECIMAL(10,7) NULL,
      LngLama            DECIMAL(10,7) NULL,
      LatBaru            DECIMAL(10,7) NOT NULL,
      LngBaru            DECIMAL(10,7) NOT NULL,
      Sumber             VARCHAR(20) NOT NULL,
      AkurasiM           INT NULL,
      JadwalDetailID     INT NULL,
      VisitLogRef        INT NULL,
      OlehAkunID         VARCHAR(16) NOT NULL,
      Status             VARCHAR(10) NOT NULL CONSTRAINT DF_DashboardMitraTitikPengajuan_Status DEFAULT 'MENUNGGU',
      DiputuskanOleh     VARCHAR(16) NULL,
      DiputuskanPada     DATETIME NULL,
      Catatan            NVARCHAR(500) NULL,
      DibuatPada         DATETIME NOT NULL CONSTRAINT DF_DashboardMitraTitikPengajuan_DibuatPada DEFAULT GETDATE()
    )
  `);

  for (const [nama, kolom] of [
    ["IX_DashboardMitraTitikPengajuan_BP", "BusinessPartnerID, Status"],
    ["IX_DashboardMitraTitikPengajuan_Status", "Status, DibuatPada"],
  ]) {
    await pool.request().query(`
      IF NOT EXISTS (
        SELECT 1 FROM sys.indexes
        WHERE name = '${nama}' AND object_id = OBJECT_ID('DashboardMitraTitikPengajuan')
      )
        CREATE INDEX ${nama} ON DashboardMitraTitikPengajuan (${kolom})
    `);
  }

  console.log("Selesai: DashboardMitraTitikPengajuan + indeks siap.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
