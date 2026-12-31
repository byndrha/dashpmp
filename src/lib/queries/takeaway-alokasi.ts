// src/lib/queries/takeaway-alokasi.ts
import sql from "mssql";
import { AppError } from "@/lib/action-result";
import type { KantongVariant } from "@/lib/queries/sales-order";

// Mengurangi stok yang tepat untuk satu TakeAwayMuatan saat Selesai Muat.
// SEMUA varian (10kg dan 5kg) sepenuhnya dari pallet cold storage, TERTUA dulu.
// Jalur Kualitas DIHAPUS per keputusan 2026-12-31.
// Menulis jejak ke DashboardTakeAwayAlokasi untuk tiap sumber yang disentuh.
// Lihat spec docs/superpowers/specs/2026-12-30-pallet-5kg-cold-storage-design.md bagian 7.
export async function allocateTakeAwayStock(
  transaction: sql.Transaction,
  takeAwayMuatanId: number,
  variant: KantongVariant,
  qtyDibutuhkan: number
): Promise<void> {
  let sisaDibutuhkan = qtyDibutuhkan;

  // Satu-satunya sumber: pallet cold storage, varian yang sama, tertua dulu.
  if (sisaDibutuhkan > 0) {
    // Cold Storage hanya punya ~45 slot pallet fisik jadi TOP 100 sudah cukup.
    const batchResult = await new sql.Request(transaction).input("varian", sql.VarChar(4), variant).query(`
      SELECT TOP 100 b.BatchID, b.SisaQty10KG
      FROM DashboardProduksiBatch b WITH (UPDLOCK, HOLDLOCK)
      JOIN DashboardProduksiPalletPosisi p ON p.PosisiID = b.PosisiID
      WHERE p.Varian = @varian AND b.IsDeleted = 0 AND b.SisaQty10KG > 0
      ORDER BY b.TanggalLabel ASC, b.JamPanen ASC
    `);

    for (const row of batchResult.recordset as { BatchID: number; SisaQty10KG: number }[]) {
      if (sisaDibutuhkan <= 0) break;
      const ambil = Math.min(row.SisaQty10KG, sisaDibutuhkan);
      const claim = await new sql.Request(transaction)
        .input("batchId", sql.Int, row.BatchID)
        .input("qty", sql.Int, ambil).query(`
          UPDATE DashboardProduksiBatch
          SET SisaQty10KG = SisaQty10KG - @qty, ModifiedDate = GETDATE()
          OUTPUT INSERTED.SisaQty10KG
          WHERE BatchID = @batchId AND SisaQty10KG >= @qty
        `);
      if (claim.recordset.length === 0) continue; // batch keburu diambil transaksi lain, coba batch berikutnya
      await new sql.Request(transaction)
        .input("takeAwayMuatanId", sql.Int, takeAwayMuatanId)
        .input("batchId", sql.Int, row.BatchID)
        .input("qty", sql.Int, ambil).query(`
          INSERT INTO DashboardTakeAwayAlokasi (TakeAwayMuatanID, SumberTipe, BatchID, Qty)
          VALUES (@takeAwayMuatanId, 'BATCH', @batchId, @qty)
        `);
      sisaDibutuhkan -= ambil;
    }
  }

  if (sisaDibutuhkan > 0) {
    throw new AppError("Stok tidak cukup untuk menyelesaikan TakeAway ini.");
  }
}
