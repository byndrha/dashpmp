// src/lib/queries/armada-alokasi.ts
import sql from "mssql";
import { AppError } from "@/lib/action-result";

// Mengalokasikan kantong 5KG yang dimuat Armada saat Selesai Muat, dari
// DashboardProduksiBatch di posisi pallet varian 5kg -- TERTUA dulu. Tidak
// ada fallback ke DashboardProduksiKualitas maupun ke pallet 10kg. Di posisi
// 5kg, SisaQty10KG (nama kolom historis) bersatuan kantong 5kg. Pola klaim
// atomik sama dengan Sumber 2 allocateTakeAwayStock (takeaway-alokasi.ts),
// termasuk cap TOP 100 + WITH (UPDLOCK, HOLDLOCK). Menulis jejak ke
// DashboardArmadaAlokasi (BatchID terisi, KualitasID NULL) untuk tiap batch
// yang disentuh. Lihat spec
// docs/superpowers/specs/2026-12-30-pallet-5kg-cold-storage-design.md.
export async function allocateArmadaStock5KG(transaction: sql.Transaction, jadwalId: number, qtyDibutuhkan: number): Promise<void> {
  let sisaDibutuhkan = qtyDibutuhkan;

  const batchResult = await new sql.Request(transaction).query(`
    SELECT TOP 100 b.BatchID, b.SisaQty10KG
    FROM DashboardProduksiBatch b WITH (UPDLOCK, HOLDLOCK)
    JOIN DashboardProduksiPalletPosisi p ON p.PosisiID = b.PosisiID
    WHERE p.Varian = '5kg' AND b.IsDeleted = 0 AND b.SisaQty10KG > 0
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
      .input("jadwalId", sql.Int, jadwalId)
      .input("batchId", sql.Int, row.BatchID)
      .input("qty", sql.Int, ambil).query(`
        INSERT INTO DashboardArmadaAlokasi (JadwalID, BatchID, Qty)
        VALUES (@jadwalId, @batchId, @qty)
      `);
    sisaDibutuhkan -= ambil;
  }

  if (sisaDibutuhkan > 0) {
    throw new AppError("Stok 5kg tidak cukup untuk menyelesaikan Selesai Muat ini.");
  }
}
