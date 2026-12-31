import { getPool, sql } from "@/lib/db";
import { getMesinList } from "@/lib/queries/produksi-mesin";

// Modul A Master Operating Book: UE (Utilization Effectivity) harian dengan
// pemisahan WBP/LWBP per mesin. Semua angka produksi dalam kantong ekivalen
// 10KG; kapasitas dalam kantong 10KG per hari.

export interface MesinBenchmark {
  mesinId: number;
  nama: string;
  kapasitas: number;
}

export interface BenchmarkProduksi {
  mesinList: MesinBenchmark[];
  totalBenchmark: number;
}

export interface UEMesin extends MesinBenchmark {
  produksiWBP: number;
  produksiLWBP: number;
  total: number;
  ue: number; // persen, belum dibulatkan
}

export interface UEHarian {
  perMesin: UEMesin[];
  totalWBP: number;
  totalLWBP: number;
  totalProduksi: number;
  benchmark: number;
  ueKeseluruhan: number; // persen, belum dibulatkan
}

export interface BatchUERow {
  MesinID: number;
  JamPanen: string | null;
  KualitasID: number | null;
  Varian: string;
  Qty10KG: number; // di posisi 5kg bersatuan kantong 5KG (nama kolom historis)
}

// WBP (Waktu Beban Puncak) = 17:00 s.d. 22:00, inklusif. JamPanen "HH:mm"
// berlebar tetap sehingga perbandingan string sama dengan urutan waktu.
export function hitungWBPLWBP(jamPanen: string): "WBP" | "LWBP" {
  return jamPanen >= "17:00" && jamPanen <= "22:00" ? "WBP" : "LWBP";
}

function persen(produksi: number, kapasitas: number): number {
  return kapasitas > 0 ? (produksi * 100) / kapasitas : 0;
}

export function rekapUE(mesinList: MesinBenchmark[], batchRows: BatchUERow[]): UEHarian {
  const perMesin: UEMesin[] = mesinList.map((m) => {
    let produksiWBP = 0;
    let produksiLWBP = 0;
    for (const r of batchRows) {
      if (r.MesinID !== m.mesinId) continue;
      // Stok awal (createBatchBaseline) tidak punya jam panen maupun Cek
      // Kualitas: es yang sudah ada di gudang, bukan hasil produksi.
      if (r.JamPanen === null && r.KualitasID === null) continue;
      const ekivalen = r.Varian === "5kg" ? r.Qty10KG * 0.5 : r.Qty10KG;
      // Batch lama tanpa JamPanen tetapi ber-KualitasID tetap dihitung, masuk LWBP.
      if (hitungWBPLWBP(r.JamPanen ?? "") === "WBP") produksiWBP += ekivalen;
      else produksiLWBP += ekivalen;
    }
    const total = produksiWBP + produksiLWBP;
    return { ...m, produksiWBP, produksiLWBP, total, ue: persen(total, m.kapasitas) };
  });

  const totalWBP = perMesin.reduce((sum, m) => sum + m.produksiWBP, 0);
  const totalLWBP = perMesin.reduce((sum, m) => sum + m.produksiLWBP, 0);
  const totalProduksi = totalWBP + totalLWBP;
  const benchmark = perMesin.reduce((sum, m) => sum + m.kapasitas, 0);

  return { perMesin, totalWBP, totalLWBP, totalProduksi, benchmark, ueKeseluruhan: persen(totalProduksi, benchmark) };
}

// Benchmark = jumlah kapasitas SEMUA mesin yang belum dihapus. Status sengaja
// tidak difilter: mesin mati tetap masuk benchmark.
export async function getBenchmarkProduksi(): Promise<BenchmarkProduksi> {
  const mesinList = (await getMesinList()).map((m) => ({
    mesinId: m.MesinID,
    nama: m.Nama,
    kapasitas: m.KapasitasProduksiPerHari,
  }));
  return { mesinList, totalBenchmark: mesinList.reduce((sum, m) => sum + m.kapasitas, 0) };
}

// Produksi dibaca dari Qty10KG (hasil panen awal), bukan SisaQty10KG yang
// berkurang saat stok dimuat.
export async function getUEHarian(tanggalUsaha: string): Promise<UEHarian> {
  const pool = await getPool();
  const [{ mesinList }, result] = await Promise.all([
    getBenchmarkProduksi(),
    pool.request().input("tanggalLabel", sql.Date, tanggalUsaha).query(`
      SELECT b.MesinID, b.JamPanen, b.KualitasID, p.Varian, b.Qty10KG
      FROM DashboardProduksiBatch b
      JOIN DashboardProduksiPalletPosisi p ON p.PosisiID = b.PosisiID
      WHERE b.IsDeleted = 0 AND b.TanggalLabel = @tanggalLabel
        AND NOT (b.JamPanen IS NULL AND b.KualitasID IS NULL)
    `),
  ]);
  return rekapUE(mesinList, result.recordset as BatchUERow[]);
}
