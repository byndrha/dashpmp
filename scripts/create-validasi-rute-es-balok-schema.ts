// Migrasi skema (aditif, idempoten, aman dijalankan ulang) untuk dialog
// "Validasi Rute Es Balok" (PMPutra/PMPersada/PMPakis).
//
// Membuat 7 tabel Dashboard* di DB "utama" tiap PT Es Balok. Hanya
// CREATE TABLE / CREATE INDEX bila belum ada — tidak pernah DROP/ALTER/DELETE,
// tidak menyentuh tabel ERP maupun data yang sudah ada. DB_NAME() tiap target
// dicek dulu sebelum DDL dijalankan.
//
// Usage: npx tsx scripts/create-validasi-rute-es-balok-schema.ts
import "dotenv/config";
import { getCompanyPool } from "../src/lib/db-company";

const TARGETS = [
  { kode: "pmputra", db: "FINAC_ES_PO" },
  { kode: "pmpersada", db: "FINAC_ES_TB" },
  { kode: "pmpakis", db: "FINAC_ES_PAKIS" },
];

const TABEL: { nama: string; ddl: string }[] = [
  {
    // Urutan kunjungan hasil optimasi/ubah manual per rit.
    nama: "DashboardPengirimanUrutanBalok",
    ddl: `CREATE TABLE DashboardPengirimanUrutanBalok (
      PenjadwalanID varchar(16) NOT NULL,
      PemesananID varchar(16) NOT NULL,
      Urutan int NOT NULL,
      Terkunci bit NOT NULL DEFAULT 0,
      UrutanSebelum int NULL,
      UpdatedByUserID varchar(64) NULL,
      UpdatedAt datetime NOT NULL DEFAULT GETDATE(),
      CONSTRAINT PK_DashboardPengirimanUrutanBalok PRIMARY KEY (PenjadwalanID, PemesananID)
    )`,
  },
  {
    // Catatan dashboard per rit.
    nama: "DashboardPengirimanCatatanBalok",
    ddl: `CREATE TABLE DashboardPengirimanCatatanBalok (
      PenjadwalanID varchar(16) NOT NULL,
      Catatan nvarchar(500) NOT NULL,
      UpdatedByUserID varchar(64) NULL,
      UpdatedByNama nvarchar(100) NULL,
      UpdatedAt datetime NOT NULL DEFAULT GETDATE(),
      CONSTRAINT PK_DashboardPengirimanCatatanBalok PRIMARY KEY (PenjadwalanID)
    )`,
  },
  {
    // Tanda manual Selesai Muat. DibatalkanPada terisi = tidak aktif;
    // tandai ulang = UPDATE baris yang sama (pembatalan dikosongkan).
    nama: "DashboardPengirimanSelesaiMuatBalok",
    ddl: `CREATE TABLE DashboardPengirimanSelesaiMuatBalok (
      PenjadwalanID varchar(16) NOT NULL,
      DitandaiOlehID varchar(64) NOT NULL,
      DitandaiOlehNama nvarchar(100) NULL,
      DitandaiPada datetime NOT NULL DEFAULT GETDATE(),
      DibatalkanOlehID varchar(64) NULL,
      DibatalkanPada datetime NULL,
      CONSTRAINT PK_DashboardPengirimanSelesaiMuatBalok PRIMARY KEY (PenjadwalanID)
    )`,
  },
  {
    // Salinan qty pesanan sebelum diubah (Sumber: papan | samakan).
    nama: "DashboardPemesananSalinanBalok",
    ddl: `CREATE TABLE DashboardPemesananSalinanBalok (
      PemesananID varchar(16) NOT NULL,
      BalokKecilPesanan decimal(13,0) NULL,
      BalokBesarPesanan decimal(13,0) NULL,
      JumlahTotal decimal(23,4) NULL,
      Sumber varchar(16) NOT NULL,
      DiambilPada datetime NOT NULL DEFAULT GETDATE(),
      CONSTRAINT PK_DashboardPemesananSalinanBalok PRIMARY KEY (PemesananID)
    )`,
  },
  {
    // Alasan selisih pesanan vs realisasi.
    nama: "DashboardPemesananAlasanBedaBalok",
    ddl: `CREATE TABLE DashboardPemesananAlasanBedaBalok (
      PemesananID varchar(16) NOT NULL,
      Kategori varchar(32) NOT NULL,
      Teks nvarchar(300) NULL,
      KodeErp varchar(16) NULL,
      OlehID varchar(64) NOT NULL,
      OlehNama nvarchar(100) NULL,
      Pada datetime NOT NULL DEFAULT GETDATE(),
      CONSTRAINT PK_DashboardPemesananAlasanBedaBalok PRIMARY KEY (PemesananID)
    )`,
  },
  {
    // Jejak audit setiap tulis ke ERP.
    nama: "DashboardErpAuditBalok",
    ddl: `CREATE TABLE DashboardErpAuditBalok (
      AuditID bigint IDENTITY(1,1) NOT NULL,
      Aksi varchar(32) NOT NULL,
      Tabel varchar(64) NOT NULL,
      Kunci varchar(64) NOT NULL,
      Sebelum nvarchar(max) NULL,
      Sesudah nvarchar(max) NULL,
      OlehID varchar(64) NOT NULL,
      OlehNama nvarchar(100) NULL,
      Pada datetime NOT NULL DEFAULT GETDATE(),
      CONSTRAINT PK_DashboardErpAuditBalok PRIMARY KEY (AuditID)
    )`,
  },
  {
    // Ambang Kesimpulan (satu baris, Id selalu 1).
    nama: "DashboardKesimpulanAmbangBalok",
    ddl: `CREATE TABLE DashboardKesimpulanAmbangBalok (
      Id int NOT NULL CONSTRAINT DF_DashboardKesimpulanAmbangBalok_Id DEFAULT 1,
      AmbangJson nvarchar(max) NOT NULL,
      UpdatedByUserID varchar(64) NULL,
      UpdatedAt datetime NOT NULL DEFAULT GETDATE(),
      CONSTRAINT PK_DashboardKesimpulanAmbangBalok PRIMARY KEY (Id),
      CONSTRAINT CK_DashboardKesimpulanAmbangBalok_Id CHECK (Id = 1)
    )`,
  },
];

async function main() {
  for (const t of TARGETS) {
    const pool = await getCompanyPool(t.kode, "utama");
    const dbName = (await pool.request().query(`SELECT DB_NAME() AS db`)).recordset[0].db as string;
    if (dbName !== t.db) throw new Error(`${t.kode}: DB_NAME()=${dbName}, diharapkan ${t.db} — berhenti`);
    for (const tb of TABEL) {
      await pool.request().query(`IF OBJECT_ID('${tb.nama}', 'U') IS NULL ${tb.ddl}`);
      if (tb.nama === "DashboardErpAuditBalok") {
        await pool.request().query(`
          IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_DashboardErpAuditBalok_Kunci_Pada' AND object_id = OBJECT_ID('DashboardErpAuditBalok'))
          CREATE INDEX IX_DashboardErpAuditBalok_Kunci_Pada ON DashboardErpAuditBalok (Kunci, Pada)
        `);
      }
      const ada = (await pool.request().query(`SELECT OBJECT_ID('${tb.nama}','U') AS id`)).recordset[0].id;
      console.log(`${t.kode} (${dbName}): ${tb.nama} ${ada ? "OK" : "GAGAL"}`);
    }
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
