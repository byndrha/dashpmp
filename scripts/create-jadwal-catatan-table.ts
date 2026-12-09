// Catatan singkat opsional per Jadwal pengiriman (header Validasi Rute).
// Tidak memengaruhi alur pengiriman sama sekali — hanya informasi.
// Idempoten & hanya menambah (aman diulang).
//
// Jalankan per tenant (tanpa tabel ini catatan hanya tidak tampil; menyimpan
// akan ditolak dengan pesan jelas):
//   npx tsx scripts/create-jadwal-catatan-table.ts
//   ESKRISTAL_PERUSAHAAN_KODE=<kode tenant lain> npx tsx scripts/create-jadwal-catatan-table.ts
import "dotenv/config";
import { getPool } from "../src/lib/db";

async function main() {
  const pool = await getPool();

  await pool.request().query(`
    IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='DashboardPengirimanJadwalCatatan' AND xtype='U')
    CREATE TABLE DashboardPengirimanJadwalCatatan (
      JadwalID   INT NOT NULL PRIMARY KEY,
      Catatan    NVARCHAR(300) NOT NULL,
      OlehAkunID VARCHAR(16) NOT NULL,
      OlehNama   NVARCHAR(100) NULL,
      Pada       DATETIME NOT NULL CONSTRAINT DF_DashboardPengirimanJadwalCatatan_Pada DEFAULT GETDATE()
    )
  `);

  console.log("Selesai: DashboardPengirimanJadwalCatatan siap.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
