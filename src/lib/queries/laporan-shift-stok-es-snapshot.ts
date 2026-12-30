import { getPool, sql } from "@/lib/db";
import { getNaiveWibNow } from "@/lib/business-date";
import type { ShiftNumber } from "@/lib/report-shift";
import { AppError } from "@/lib/action-result";

// Total live sisa stok es (SUM SisaQty10KG across all active pallet
// batches) — same query as getTotalStokEs10KG in aktivitas-produksi.ts and
// the live Peta Warehouse total, duplicated here rather than imported
// (this file must not depend on aktivitas-produksi.ts, and the query is a
// single COALESCE-guarded SUM, not worth a shared-module indirection).
async function hitungTotalSisaStokEsLive(): Promise<number> {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT ISNULL(SUM(
      CASE WHEN p.Varian = '5kg' THEN b.SisaQty10KG * 0.5 ELSE b.SisaQty10KG END
    ), 0) AS Total
    FROM DashboardProduksiBatch b
    JOIN DashboardProduksiPalletPosisi p ON p.PosisiID = b.PosisiID
    WHERE b.IsDeleted = 0 AND b.SisaQty10KG > 0
  `);
  return (result.recordset[0] as { Total: number }).Total;
}

// Idempotent: does nothing if a snapshot for (tanggalUsaha, shift) already
// exists. Called both by the periodic scanner (Task 2, for "the shift that
// just ended") and its own startup catch-up sweep — safe to call for the
// same shift many times in a row.
//
// WARNING for future maintainers: the read/write logic in this file always
// filters "AND IsDeleted = 0", following this codebase's usual soft-delete
// convention. But the underlying UNIQUE constraint —
// DashboardLaporanShiftStokEsSnapshot.UQ_LaporanShiftStokEsSnapshot on
// (TanggalUsaha, Shift) — is NOT IsDeleted-filtered. So if a snapshot for a
// given shift is ever wrong and needs correcting, do NOT soft-delete the
// existing row and let this function reinsert on its next tick: the
// soft-deleted row still occupies the (TanggalUsaha, Shift) slot in the
// unique index, so every future insert attempt for that same shift will
// permanently hit a UNIQUE VIOLATION. Fix a bad snapshot with a direct SQL
// UPDATE of TotalSisaQty10KG on the existing row instead.
export async function catatSnapshotJikaBelumAda(tanggalUsaha: string, shift: ShiftNumber): Promise<void> {
  const pool = await getPool();
  const existing = await pool
    .request()
    .input("t", sql.Date, tanggalUsaha)
    .input("s", sql.TinyInt, shift)
    .query(`SELECT 1 FROM DashboardLaporanShiftStokEsSnapshot WHERE TanggalUsaha = @t AND Shift = @s AND IsDeleted = 0`);
  if (existing.recordset.length > 0) return;

  const total = await hitungTotalSisaStokEsLive();
  await pool
    .request()
    .input("t", sql.Date, tanggalUsaha)
    .input("s", sql.TinyInt, shift)
    .input("total", sql.Decimal(18, 2), total)
    .input("createdDate", sql.DateTime, getNaiveWibNow())
    .query(`
      INSERT INTO DashboardLaporanShiftStokEsSnapshot (TanggalUsaha, Shift, TotalSisaQty10KG, CreatedDate)
      VALUES (@t, @s, @total, @createdDate)
    `);
}

// null when no snapshot exists yet for this shift (shift still running, or
// this feature wasn't active yet when that shift happened).
export async function getSnapshotStokEs(tanggalUsaha: string, shift: ShiftNumber): Promise<number | null> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("t", sql.Date, tanggalUsaha)
    .input("s", sql.TinyInt, shift)
    .query(`SELECT TotalSisaQty10KG FROM DashboardLaporanShiftStokEsSnapshot WHERE TanggalUsaha = @t AND Shift = @s AND IsDeleted = 0`);
  const row = result.recordset[0] as { TotalSisaQty10KG: number } | undefined;
  return row?.TotalSisaQty10KG ?? null;
}

// Live total, exported for Task 7's "shift currently running" display path
// (labeled "(live, belum final)" in the UI, per spec Bagian 4).
export { hitungTotalSisaStokEsLive };

// Perbaikan angka snapshot shift yang SUDAH final (bukan shift berjalan).
// WAJIB UPDATE langsung baris yang sudah ada -- lihat WARNING di
// catatSnapshotJikaBelumAda di atas: soft-delete+insert ulang akan bentrok
// UQ_LaporanShiftStokEsSnapshot yang tidak difilter IsDeleted.
export async function koreksiSnapshotStokEs(
  tanggalUsaha: string,
  shift: ShiftNumber,
  qtyBaru: number,
  alasan: string,
  dicatatOlehAkunId: number
): Promise<void> {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    const existing = await new sql.Request(transaction)
      .input("t", sql.Date, tanggalUsaha)
      .input("s", sql.TinyInt, shift)
      .query(
        `SELECT TotalSisaQty10KG FROM DashboardLaporanShiftStokEsSnapshot WITH (UPDLOCK, HOLDLOCK) WHERE TanggalUsaha = @t AND Shift = @s AND IsDeleted = 0`
      );
    const row = existing.recordset[0] as { TotalSisaQty10KG: number } | undefined;
    if (!row) throw new AppError("Belum ada snapshot untuk shift ini -- tidak bisa dikoreksi.");

    await new sql.Request(transaction)
      .input("t", sql.Date, tanggalUsaha)
      .input("s", sql.TinyInt, shift)
      .input("total", sql.Decimal(18, 2), qtyBaru)
      .query(
        `UPDATE DashboardLaporanShiftStokEsSnapshot SET TotalSisaQty10KG = @total WHERE TanggalUsaha = @t AND Shift = @s AND IsDeleted = 0`
      );

    await new sql.Request(transaction)
      .input("t", sql.Date, tanggalUsaha)
      .input("s", sql.TinyInt, shift)
      .input("qtyLama", sql.Int, row.TotalSisaQty10KG)
      .input("qtyBaru", sql.Int, qtyBaru)
      .input("alasan", sql.NVarChar(500), alasan)
      .input("akunId", sql.Int, dicatatOlehAkunId)
      .query(`
        INSERT INTO DashboardKoreksiStokPallet (Jenis, TanggalUsaha, Shift, QtyLama, QtyBaru, Alasan, DicatatOlehAkunID)
        VALUES ('SNAPSHOT', @t, @s, @qtyLama, @qtyBaru, @alasan, @akunId)
      `);

    await transaction.commit();
  } catch (err) {
    await transaction.rollback();
    throw err;
  }
}
