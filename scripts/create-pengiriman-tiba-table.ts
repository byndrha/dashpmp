// Kedatangan armada TANPA inspeksi Cek Datang (DashboardVehicleCheck
// Tipe='DATANG' tetap sumber utama bila ada):
//   - MANUAL   : tombol "Tiba" di Validasi Rute (siapa pun, tanpa kode)
//   - OTOMATIS : armada yang sama sudah Cek Berangkat untuk pengiriman
//                berikutnya, padahal pengiriman sebelumnya belum tiba
// Idempoten & hanya menambah (aman diulang).
//
// WAJIB dijalankan per tenant SEBELUM deploy — Papan Pengiriman membaca
// tabel ini untuk jam kembali aktual:
//   npx tsx scripts/create-pengiriman-tiba-table.ts
//   DEPLOYMENT_HOLDING_KODE=demo ESKRISTAL_PERUSAHAAN_KODE=demokristal npx tsx scripts/create-pengiriman-tiba-table.ts
import "dotenv/config";
import { getPool } from "../src/lib/db";

async function main() {
  const pool = await getPool();

  await pool.request().query(`
    IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='DashboardPengirimanTiba' AND xtype='U')
    CREATE TABLE DashboardPengirimanTiba (
      JadwalID        INT NOT NULL PRIMARY KEY,
      JamTiba         DATETIME NOT NULL,
      Sumber          VARCHAR(10) NOT NULL CONSTRAINT CK_DashboardPengirimanTiba_Sumber CHECK (Sumber IN ('MANUAL', 'OTOMATIS')),
      OlehAkunID      VARCHAR(16) NULL,
      OlehNama        NVARCHAR(100) NULL,
      -- OTOMATIS: keberangkatan berikutnya yang Cek Berangkat-nya memicu ini.
      PemicuJadwalID  INT NULL,
      DicatatPada     DATETIME NOT NULL CONSTRAINT DF_DashboardPengirimanTiba_DicatatPada DEFAULT GETDATE()
    )
  `);

  const r = await pool.request().query(`SELECT DB_NAME() AS db`);
  console.log(`Selesai: DashboardPengirimanTiba siap di ${r.recordset[0].db}.`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
