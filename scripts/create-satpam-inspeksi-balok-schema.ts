// Migrasi skema (aditif, idempoten) untuk inspeksi kendaraan Es Balok oleh
// Satpam (antrean gabungan aplikasi satpam). Satu tabel Dashboard* di DB
// "utama" PT Es Balok yang dijaga satpam — tidak menyentuh tabel ERP.
// DB_NAME() dicek sebelum DDL.
//
// Usage: npx tsx scripts/create-satpam-inspeksi-balok-schema.ts [pmputra|pmpersada|pmpakis ...]
//        (tanpa argumen = pmputra)
import "dotenv/config";
import { getCompanyPool } from "../src/lib/db-company";

const DB: Record<string, string> = { pmputra: "FINAC_ES_PO", pmpersada: "FINAC_ES_TB", pmpakis: "FINAC_ES_PAKIS" };

const DDL = `CREATE TABLE DashboardVehicleCheckBalok (
  VehicleCheckID int IDENTITY(1,1) NOT NULL,
  PenjadwalanID varchar(16) NOT NULL,
  DaftarKendaraanID varchar(16) NULL,
  Tipe varchar(10) NOT NULL,
  OdometerKM int NOT NULL,
  FuelBar tinyint NOT NULL,
  MuatanQty int NOT NULL,
  Remark nvarchar(500) NULL,
  FotoJson nvarchar(max) NOT NULL,
  TekananBanJson nvarchar(max) NULL,
  CheckedByUserID varchar(64) NOT NULL,
  CheckedByNama nvarchar(100) NULL,
  CheckedAt datetime NOT NULL,
  CONSTRAINT PK_DashboardVehicleCheckBalok PRIMARY KEY (VehicleCheckID),
  CONSTRAINT UQ_DashboardVehicleCheckBalok_Rit_Tipe UNIQUE (PenjadwalanID, Tipe),
  CONSTRAINT CK_DashboardVehicleCheckBalok_Tipe CHECK (Tipe IN ('BERANGKAT', 'DATANG'))
)`;

async function main() {
  const kodes = process.argv.slice(2).length ? process.argv.slice(2) : ["pmputra"];
  for (const kode of kodes) {
    const harap = DB[kode];
    if (!harap) throw new Error(`Kode tidak dikenal: ${kode}`);
    const pool = await getCompanyPool(kode, "utama");
    const dbName = (await pool.request().query(`SELECT DB_NAME() AS db`)).recordset[0].db as string;
    if (dbName !== harap) throw new Error(`${kode}: DB_NAME()=${dbName}, diharapkan ${harap} — berhenti`);
    await pool.request().query(`IF OBJECT_ID('DashboardVehicleCheckBalok', 'U') IS NULL ${DDL}`);
    await pool.request().query(`
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_DashboardVehicleCheckBalok_CheckedAt' AND object_id = OBJECT_ID('DashboardVehicleCheckBalok'))
      CREATE INDEX IX_DashboardVehicleCheckBalok_CheckedAt ON DashboardVehicleCheckBalok (CheckedAt)
    `);
    const ada = (await pool.request().query(`SELECT OBJECT_ID('DashboardVehicleCheckBalok','U') AS id`)).recordset[0].id;
    console.log(`${kode} (${dbName}): DashboardVehicleCheckBalok ${ada ? "OK" : "GAGAL"}`);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
