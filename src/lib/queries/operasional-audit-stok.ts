import { getPool, sql } from "@/lib/db";
import { getNaiveWibNow } from "@/lib/business-date";
import { getPreviousShift, getReportShift, getShiftWindow, type ShiftNumber } from "@/lib/report-shift";
import { AppError } from "@/lib/action-result";

// Modul B Master Operating Book: audit stok es per shift, formula (pallet cold
// storage) vs hitungan fisik Operation Officer, terpisah 10KG dan 5KG. Snapshot
// DashboardLaporanShiftStokEsSnapshot tidak dipakai: hanya menyimpan satu angka
// ekivalen gabungan.
//
// Tabel dibuat manual di server:
//
// CREATE TABLE DashboardAuditStokShift (
//   AuditStokShiftID INT IDENTITY(1,1) PRIMARY KEY,
//   TanggalUsaha DATE NOT NULL,
//   Shift TINYINT NOT NULL,
//   StokFormula10KG DECIMAL(18,2) NOT NULL,
//   StokAktual10KG DECIMAL(18,2) NULL,
//   StokFormula5KG DECIMAL(18,2) NOT NULL,
//   StokAktual5KG DECIMAL(18,2) NULL,
//   AkunID INT NULL,
//   CatatanAudit NVARCHAR(500) NULL,
//   CreatedDate DATETIME NOT NULL DEFAULT GETDATE(),
//   ModifiedDate DATETIME NULL,
//   IsDeleted BIT NOT NULL DEFAULT 0,
//   CONSTRAINT UQ_AuditStokShift UNIQUE (TanggalUsaha, Shift)
// );

export interface StokFormulaPerVarian {
  stok10KG: number; // kantong 10KG
  stok5KG: number; // kantong 5KG, belum dikonversi ke ekivalen
}

export interface AuditStokShiftRow {
  shift: ShiftNumber;
  // Semua null bila shift itu belum diaudit.
  stokFormula10KG: number | null;
  stokAktual10KG: number | null;
  selisih10KG: number | null; // aktual - formula
  stokFormula5KG: number | null;
  stokAktual5KG: number | null;
  selisih5KG: number | null;
  akunId: number | null;
  catatan: string | null;
}

export interface InputAuditStok {
  tanggalUsaha: string; // YYYY-MM-DD
  shift: ShiftNumber;
  stokAktual10KG: number;
  stokAktual5KG: number;
  catatan?: string;
}

export interface AuditStokDbRow {
  Shift: number;
  StokFormula10KG: number;
  StokAktual10KG: number | null;
  StokFormula5KG: number;
  StokAktual5KG: number | null;
  AkunID: number | null;
  CatatanAudit: string | null;
}

export interface AuditStokTersimpan {
  IsDeleted: boolean;
  StokAktual10KG: number | null;
  StokAktual5KG: number | null;
}

export function rekapStokPerVarian(rows: { Varian: string; Total: number }[]): StokFormulaPerVarian {
  const total = (varian: string) => rows.filter((r) => r.Varian === varian).reduce((sum, r) => sum + r.Total, 0);
  return { stok10KG: total("10kg"), stok5KG: total("5kg") };
}

function selisih(aktual: number | null, formula: number | null): number | null {
  return aktual === null || formula === null ? null : aktual - formula;
}

export function susunAuditStokHarian(dbRows: AuditStokDbRow[]): AuditStokShiftRow[] {
  return ([1, 2, 3] as ShiftNumber[]).map((shift) => {
    const row = dbRows.find((r) => r.Shift === shift);
    const stokFormula10KG = row?.StokFormula10KG ?? null;
    const stokAktual10KG = row?.StokAktual10KG ?? null;
    const stokFormula5KG = row?.StokFormula5KG ?? null;
    const stokAktual5KG = row?.StokAktual5KG ?? null;
    return {
      shift,
      stokFormula10KG,
      stokAktual10KG,
      selisih10KG: selisih(stokAktual10KG, stokFormula10KG),
      stokFormula5KG,
      stokAktual5KG,
      selisih5KG: selisih(stokAktual5KG, stokFormula5KG),
      akunId: row?.AkunID ?? null,
      catatan: row?.CatatanAudit ?? null,
    };
  });
}

// "hidupkan": baris ter-soft-delete tetap menempati UNIQUE (TanggalUsaha,
// Shift) yang tidak difilter IsDeleted, jadi harus dipakai ulang, bukan
// di-INSERT lagi. "tolak": hasil audit yang sudah terisi tidak boleh ditimpa.
export function tentukanAksiSimpanAudit(ada: AuditStokTersimpan | undefined): "insert" | "isi" | "hidupkan" | "tolak" {
  if (!ada) return "insert";
  if (ada.IsDeleted) return "hidupkan";
  return ada.StokAktual10KG === null && ada.StokAktual5KG === null ? "isi" : "tolak";
}

// Stok formula dibaca dari pallet SAAT INI, jadi hanya shift berjalan dan
// shift tepat sebelumnya yang masih sebanding dengan hitungan fisik.
export function bisaDiauditShift(tanggalUsaha: string, shift: ShiftNumber, now: Date = new Date()): boolean {
  const { shift: shiftBerjalan, businessDate } = getReportShift("work", now);
  const berjalan = { tanggalUsaha: businessDate.toISOString().slice(0, 10), shift: shiftBerjalan };
  return [berjalan, getPreviousShift(berjalan.tanggalUsaha, berjalan.shift)].some(
    (s) => s.tanggalUsaha === tanggalUsaha && s.shift === shift
  );
}

// null = valid. Input datang dari klien, jadi tipenya tidak dipercaya.
export function validasiInputAuditStok(input: InputAuditStok, now: Date = new Date()): string | null {
  const tanggal = new Date(`${input.tanggalUsaha}T00:00:00Z`);
  if (Number.isNaN(tanggal.getTime()) || tanggal.toISOString().slice(0, 10) !== input.tanggalUsaha) {
    return "Tanggal tidak valid.";
  }
  if (![1, 2, 3].includes(input.shift)) return "Shift tidak valid.";
  // Hasil audit tidak bisa ditimpa, jadi shift yang belum berjalan ditolak:
  // isian dini akan mengunci audit yang sebenarnya.
  if (getShiftWindow(tanggal, input.shift, "work").start > getNaiveWibNow(now)) return "Shift belum dimulai.";
  if (!bisaDiauditShift(input.tanggalUsaha, input.shift, now)) {
    return "Audit hanya untuk shift berjalan dan shift sebelumnya.";
  }
  for (const qty of [input.stokAktual10KG, input.stokAktual5KG]) {
    if (!Number.isFinite(qty) || qty < 0) return "Stok aktual harus angka 0 atau lebih.";
  }
  if ((input.catatan?.trim().length ?? 0) > 500) return "Catatan maksimal 500 karakter.";
  return null;
}

// Sisa live semua batch di pallet, per varian. Di posisi 5kg kolom SisaQty10KG
// (nama historis) bersatuan kantong 5KG.
export async function hitungStokFormulaPerVarian(): Promise<StokFormulaPerVarian> {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT p.Varian, SUM(b.SisaQty10KG) AS Total
    FROM DashboardProduksiBatch b
    JOIN DashboardProduksiPalletPosisi p ON p.PosisiID = b.PosisiID
    WHERE b.IsDeleted = 0 AND b.SisaQty10KG > 0
    GROUP BY p.Varian
  `);
  return rekapStokPerVarian(result.recordset as { Varian: string; Total: number }[]);
}

export async function getAuditStokHarian(tanggalUsaha: string): Promise<AuditStokShiftRow[]> {
  const pool = await getPool();
  const result = await pool.request().input("tanggalUsaha", sql.Date, tanggalUsaha).query(`
    SELECT Shift, StokFormula10KG, StokAktual10KG, StokFormula5KG, StokAktual5KG, AkunID, CatatanAudit
    FROM DashboardAuditStokShift
    WHERE TanggalUsaha = @tanggalUsaha AND IsDeleted = 0
  `);
  return susunAuditStokHarian(result.recordset as AuditStokDbRow[]);
}

// Stok formula di-snapshot di sini, saat baris pertama kali disimpan, bukan
// saat halaman dirender: isi pallet bisa berubah selama form terbuka.
export async function simpanAuditStokAktual(input: InputAuditStok, akunId: number): Promise<void> {
  const pesan = validasiInputAuditStok(input);
  if (pesan) throw new AppError(pesan);

  const formula = await hitungStokFormulaPerVarian();
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    // Sengaja tanpa filter IsDeleted -- lihat tentukanAksiSimpanAudit.
    const existing = await new sql.Request(transaction)
      .input("tanggalUsaha", sql.Date, input.tanggalUsaha)
      .input("shift", sql.TinyInt, input.shift)
      .query(`
        SELECT IsDeleted, StokAktual10KG, StokAktual5KG
        FROM DashboardAuditStokShift WITH (UPDLOCK, HOLDLOCK)
        WHERE TanggalUsaha = @tanggalUsaha AND Shift = @shift
      `);
    const aksi = tentukanAksiSimpanAudit(existing.recordset[0] as AuditStokTersimpan | undefined);
    if (aksi === "tolak") throw new AppError("Stok aktual shift ini sudah diisi.");

    const request = new sql.Request(transaction)
      .input("tanggalUsaha", sql.Date, input.tanggalUsaha)
      .input("shift", sql.TinyInt, input.shift)
      .input("aktual10", sql.Decimal(18, 2), input.stokAktual10KG)
      .input("aktual5", sql.Decimal(18, 2), input.stokAktual5KG)
      .input("akunId", sql.Int, akunId)
      .input("catatan", sql.NVarChar(500), input.catatan?.trim() || null)
      .input("sekarang", sql.DateTime, getNaiveWibNow());
    // Baris yang sudah ada mempertahankan formula awalnya; baris yang
    // dihidupkan lagi diperlakukan sebagai baris baru.
    if (aksi !== "isi") {
      request
        .input("formula10", sql.Decimal(18, 2), formula.stok10KG)
        .input("formula5", sql.Decimal(18, 2), formula.stok5KG);
    }

    if (aksi === "insert") {
      await request.query(`
        INSERT INTO DashboardAuditStokShift
          (TanggalUsaha, Shift, StokFormula10KG, StokAktual10KG, StokFormula5KG, StokAktual5KG, AkunID, CatatanAudit, CreatedDate)
        VALUES (@tanggalUsaha, @shift, @formula10, @aktual10, @formula5, @aktual5, @akunId, @catatan, @sekarang)
      `);
    } else {
      const setFormula = aksi === "hidupkan" ? "StokFormula10KG = @formula10, StokFormula5KG = @formula5, IsDeleted = 0," : "";
      await request.query(`
        UPDATE DashboardAuditStokShift
        SET ${setFormula} StokAktual10KG = @aktual10, StokAktual5KG = @aktual5,
          AkunID = @akunId, CatatanAudit = @catatan, ModifiedDate = @sekarang
        WHERE TanggalUsaha = @tanggalUsaha AND Shift = @shift
      `);
    }
    await transaction.commit();
  } catch (err) {
    await transaction.rollback();
    throw err;
  }
}
