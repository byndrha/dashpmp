// Aturan bonus kantong es per mitra (agen) dan per plat truk (Complimentary):
// buat tabel DashboardBonusAturan + isi data awal dari Excel. Idempoten, aman
// diulang — aturan yang sudah ada tidak ditimpa (hasil edit admin tetap).
//
// Kunci agen = BusinessPartnerID, dicari dari nama. Hanya diisi bila cocok
// dengan TEPAT SATU mitra; nama yang tidak ketemu atau cocok ke banyak mitra
// dilewati dan dilaporkan, untuk diisi manual.
//
// Usage (jalankan sekali per tenant):
//   npx tsx scripts/create-bonus-aturan-table.ts
//   ESKRISTAL_PERUSAHAAN_KODE=demokristal npx tsx scripts/create-bonus-aturan-table.ts
import "dotenv/config";
import sql from "mssql";
import { getPool } from "../src/lib/db";
import type { KategoriBonus, SkemaBonus, TierBerjenjang } from "../src/lib/bonus-otomatis";

interface AturanAwal {
  skema: SkemaBonus;
  minKelipatan: number | null;
  bonusPerKel: number | null;
  tiers: TierBerjenjang[] | null;
}

const reguler = (minKelipatan: number, bonusPerKel: number): AturanAwal => ({
  skema: "REGULER",
  minKelipatan,
  bonusPerKel,
  tiers: null,
});

const BERJENJANG: AturanAwal = {
  skema: "BERJENJANG",
  minKelipatan: null,
  bonusPerKel: null,
  tiers: [
    { batasBawah: 50, bonus: 2 },
    { batasBawah: 80, bonus: 3 },
    { batasBawah: 100, bonus: 5, perKelipatan: true },
  ],
};

const AGEN: [nama: string, aturan: AturanAwal][] = [
  ["agus", reguler(180, 5)],
  ["alfan", reguler(180, 5)],
  ["anam", reguler(100, 3)],
  ["angga", reguler(180, 5)],
  ["bagus", reguler(180, 5)],
  ["budi", reguler(180, 5)],
  ["danang", reguler(180, 5)],
  ["doni", reguler(180, 5)],
  ["ipul", reguler(180, 5)],
  ["muji", reguler(180, 5)],
  ["nanang", reguler(100, 3)],
  ["riki", reguler(100, 3)],
  ["sarno", reguler(180, 5)],
  ["wahyu", reguler(180, 5)],
  ["eko", BERJENJANG],
  ["erwin", BERJENJANG],
];

const COMPLIMENTARY: [plat: string, aturan: AturanAwal][] = [
  ["AE 8736 SI", reguler(120, 3)],
  ["AE 8773 SI", reguler(120, 3)],
  ["AE 8882 SI", reguler(120, 3)],
  ["AE 9093 YI", reguler(120, 3)],
  ["AE 9227 SI", reguler(120, 3)],
  ["AE 9308 SI", reguler(120, 3)],
  ["AE 9359 SI", reguler(120, 3)],
  ["AE 9524 SI", reguler(150, 5)],
  ["AE 9545 SI", reguler(120, 3)],
  ["AG 8186 SI", reguler(120, 3)],
];

async function sisipkan(
  pool: sql.ConnectionPool,
  kunci: string,
  kategori: KategoriBonus,
  aturan: AturanAwal,
  label: string
): Promise<number> {
  const hasil = await pool
    .request()
    .input("kunci", sql.VarChar(64), kunci)
    .input("kategori", sql.VarChar(16), kategori)
    .input("skema", sql.VarChar(16), aturan.skema)
    .input("minKelipatan", sql.Int, aturan.minKelipatan)
    .input("bonusPerKel", sql.Int, aturan.bonusPerKel)
    .input("tierJson", sql.NVarChar(sql.MAX), aturan.tiers ? JSON.stringify(aturan.tiers) : null)
    .input("label", sql.NVarChar(128), label)
    .query(`
      INSERT INTO DashboardBonusAturan (Kunci, Kategori, Skema, MinKelipatan, BonusPerKel, TierJSON, Label)
      SELECT @kunci, @kategori, @skema, @minKelipatan, @bonusPerKel, @tierJson, @label
      WHERE NOT EXISTS (SELECT 1 FROM DashboardBonusAturan WHERE Kunci = @kunci)
    `);
  return hasil.rowsAffected[0];
}

async function main() {
  const pool = await getPool();

  await pool.request().query(`
    IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='DashboardBonusAturan' AND xtype='U')
    CREATE TABLE DashboardBonusAturan (
      Id            INT IDENTITY(1,1) PRIMARY KEY,
      Kunci         VARCHAR(64)   NOT NULL,
      Kategori      VARCHAR(16)   NOT NULL,
      Skema         VARCHAR(16)   NOT NULL,
      MinKelipatan  INT           NULL,
      BonusPerKel   INT           NULL,
      TierJSON      NVARCHAR(MAX) NULL,
      Label         NVARCHAR(128) NULL,
      CONSTRAINT UQ_BonusAturan_Kunci UNIQUE (Kunci)
    )
  `);

  let baru = 0;
  const dilewati: string[] = [];

  for (const [nama, aturan] of AGEN) {
    const { recordset } = await pool
      .request()
      .input("pola", sql.NVarChar(64), `%${nama}%`)
      .query<{ BusinessPartnerID: string; Name: string }>(`
        SELECT BusinessPartnerID, Name FROM BusinessPartner
        WHERE Name LIKE @pola AND ISNULL(IsDeleted, 0) = 0
        ORDER BY Name
      `);
    if (recordset.length !== 1) {
      const calon = recordset.map((r) => `${r.BusinessPartnerID} ${r.Name.trim()}`).join("; ");
      dilewati.push(`${nama}: ${recordset.length} mitra cocok${calon ? ` (${calon})` : ""}`);
      continue;
    }
    const mitra = recordset[0];
    console.log(`${nama} -> ${mitra.BusinessPartnerID} ${mitra.Name.trim()}`);
    baru += await sisipkan(pool, mitra.BusinessPartnerID, "AGEN", aturan, mitra.Name.trim());
  }

  for (const [plat, aturan] of COMPLIMENTARY) {
    baru += await sisipkan(pool, plat, "COMPLIMENTARY", aturan, plat);
  }

  console.log(`Aturan baru: ${baru}.`);
  if (dilewati.length) {
    console.warn(`PERLU DIISI MANUAL (${dilewati.length} agen dilewati):\n  ${dilewati.join("\n  ")}`);
  }
  const daftar = await pool
    .request()
    .query("SELECT Kunci, Kategori, Skema, MinKelipatan, BonusPerKel, Label FROM DashboardBonusAturan ORDER BY Kategori, Label");
  console.table(daftar.recordset);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
