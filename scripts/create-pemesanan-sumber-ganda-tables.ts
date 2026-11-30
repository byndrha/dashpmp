// Tabel samping Pemesanan: sumber pembuatan SO & tanda "bukan ganda".
// Spec: docs/superpowers/specs/2026-11-30-pemesanan-marketing-ganda-papan-kendaraan-design.md "Data".
// Idempoten & hanya menambah (aman diulang).
//
// Jalankan per tenant SEBELUM kode ter-deploy:
//   npx tsx scripts/create-pemesanan-sumber-ganda-tables.ts
//   ESKRISTAL_PERUSAHAAN_KODE=<kode tenant lain> npx tsx scripts/create-pemesanan-sumber-ganda-tables.ts
import "dotenv/config";
import { getPool } from "../src/lib/db";

async function main() {
  const pool = await getPool();

  // Satu baris per SO yang dibuat dashboard. SO lama tanpa baris = sumber
  // "tidak diketahui". Sumber: 'MARKETING' (Aplikasi Marketing) | 'OO' (Buat Pemesanan).
  await pool.request().query(`
    IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='DashboardSalesOrderSumber' AND xtype='U')
    CREATE TABLE DashboardSalesOrderSumber (
      SalesOrderID VARCHAR(16) NOT NULL PRIMARY KEY,
      Sumber       VARCHAR(12) NOT NULL,
      AkunID       VARCHAR(16) NOT NULL,
      CreatedAt    DATETIME NOT NULL CONSTRAINT DF_DashboardSalesOrderSumber_CreatedAt DEFAULT GETDATE()
    )
  `);

  // KunciGanda = BusinessPartnerID + tanggal operasional; SalesOrderIDs =
  // daftar SO (dipisah koma) saat tanda ganda diabaikan.
  await pool.request().query(`
    IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='DashboardPemesananBukanGanda' AND xtype='U')
    CREATE TABLE DashboardPemesananBukanGanda (
      KunciGanda    VARCHAR(64) NOT NULL PRIMARY KEY,
      SalesOrderIDs VARCHAR(400) NOT NULL,
      OlehAkunID    VARCHAR(16) NOT NULL,
      Pada          DATETIME NOT NULL CONSTRAINT DF_DashboardPemesananBukanGanda_Pada DEFAULT GETDATE()
    )
  `);

  console.log("Selesai: DashboardSalesOrderSumber + DashboardPemesananBukanGanda siap.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
