import { getPool, sql } from "@/lib/db";
import { shiftDateISO } from "@/lib/business-date";
import type { ShiftNumber } from "@/lib/report-shift";
import type { AuditStokShiftRow } from "@/lib/queries/operasional-audit-stok";
import { getBenchmarkProduksi } from "@/lib/queries/operasional-ue";
import {
  getAktivitasRentang,
  getAuditRentang,
  getProduksiRentang,
  rentangBulan,
  selisihEkivalen,
  totalKerusakan,
  type AktivitasRentang,
  type ProduksiShift,
} from "@/lib/queries/operasional-kpi-orang";

// Modul D Master Operating Book: satu baris per tanggal kalender dalam bulan.
// Semua angka kantong dalam ekivalen 10KG; null = tidak ada data.

export interface DailyReportRow {
  tanggal: string;
  produksi: number | null;
  ue: number | null; // persen
  stokAwal: number | null;
  stokAkhir: number | null;
  selisih: number | null; // jumlah selisih shift yang diaudit
  pengiriman: number | null; // jumlah DO
  pengirimanKantong: number | null;
  kerusakan: number | null;
  catatan: string | null;
}

export interface SnapshotStok {
  tanggalUsaha: string;
  shift: ShiftNumber;
  total: number;
}

export interface PengirimanHarian {
  tanggalUsaha: string;
  jumlahDO: number;
  kantong: number;
}

export interface DataDailyReport {
  benchmark: number;
  produksi: ProduksiShift[];
  aktivitas: AktivitasRentang[];
  audit: Map<string, AuditStokShiftRow[]>;
  snapshot: SnapshotStok[]; // termasuk satu hari sebelum tanggal 1
  pengiriman: PengirimanHarian[];
}

function jumlahAtauNull(nilai: number[]): number | null {
  return nilai.length > 0 ? nilai.reduce((sum, n) => sum + n, 0) : null;
}

export function susunDailyReport(bulan: string, data: DataDailyReport): DailyReportRow[] {
  // Urutan shift satu tanggal usaha: 2 -> 3 -> 1, jadi stok akhir hari =
  // snapshot Shift 1, dan stok awal = snapshot Shift 1 hari sebelumnya.
  const stokAkhirHari = (tanggal: string) =>
    data.snapshot.find((s) => s.tanggalUsaha === tanggal && s.shift === 1)?.total ?? null;

  return rentangBulan(bulan).tanggal.map((tanggal) => {
    const hariIni = <T extends { tanggalUsaha: string }>(rows: T[]) => rows.filter((r) => r.tanggalUsaha === tanggal);
    const audit = data.audit.get(tanggal) ?? [];
    const produksi = jumlahAtauNull(hariIni(data.produksi).map((p) => p.produksi));
    const kirim = hariIni(data.pengiriman)[0];
    const catatan = audit.filter((a) => a.catatan).map((a) => `Shift ${a.shift}: ${a.catatan}`);
    return {
      tanggal,
      produksi,
      ue: produksi !== null && data.benchmark > 0 ? (produksi * 100) / data.benchmark : null,
      stokAwal: stokAkhirHari(shiftDateISO(tanggal, -1)),
      stokAkhir: stokAkhirHari(tanggal),
      selisih: jumlahAtauNull(audit.map(selisihEkivalen).filter((v) => v !== null)),
      pengiriman: kirim?.jumlahDO ?? null,
      pengirimanKantong: kirim?.kantong ?? null,
      kerusakan: jumlahAtauNull(hariIni(data.aktivitas).map((a) => totalKerusakan(a.kerusakan))),
      catatan: catatan.length > 0 ? catatan.join("; ") : null,
    };
  });
}

async function getSnapshotRentang(dari: string, sampai: string): Promise<SnapshotStok[]> {
  const pool = await getPool();
  const result = await pool.request().input("dari", sql.Date, dari).input("sampai", sql.Date, sampai).query(`
    SELECT TanggalUsaha, Shift, TotalSisaQty10KG
    FROM DashboardLaporanShiftStokEsSnapshot
    WHERE TanggalUsaha BETWEEN @dari AND @sampai AND IsDeleted = 0
  `);
  return (result.recordset as { TanggalUsaha: Date; Shift: number; TotalSisaQty10KG: number }[]).map((r) => ({
    tanggalUsaha: r.TanggalUsaha.toISOString().slice(0, 10),
    shift: r.Shift as ShiftNumber,
    total: r.TotalSisaQty10KG,
  }));
}

// TransDate = naive WIB berlabel tanggal usaha (rollover 14:00), jadi cukup
// dikelompokkan per tanggalnya. Pakai Delivered, bukan Qty: Qty hasil ERP
// desktop bisa rusak untuk pelanggan ambil sendiri.
async function getPengirimanRentang(dari: string, sampai: string): Promise<PengirimanHarian[]> {
  const pool = await getPool();
  const result = await pool.request().input("dari", sql.Date, dari).input("sampai", sql.Date, sampai).query(`
    SELECT CAST(do_.TransDate AS DATE) AS Tanggal,
           COUNT(DISTINCT do_.DeliveryOrderID) AS JumlahDO,
           ISNULL(SUM(CASE WHEN dod.Name LIKE '%5 KG%' THEN dod.Delivered / 2.0 ELSE dod.Delivered END), 0) AS Kantong
    FROM DeliveryOrder do_
    JOIN DeliveryOrderDetail dod ON dod.DeliveryOrderID = do_.DeliveryOrderID
    WHERE do_.IsDeleted = 0 AND do_.TransDate >= @dari AND do_.TransDate < DATEADD(DAY, 1, @sampai)
    GROUP BY CAST(do_.TransDate AS DATE)
  `);
  return (result.recordset as { Tanggal: Date; JumlahDO: number; Kantong: number }[]).map((r) => ({
    tanggalUsaha: r.Tanggal.toISOString().slice(0, 10),
    jumlahDO: r.JumlahDO,
    kantong: r.Kantong,
  }));
}

export async function getDailyReport(bulan: string): Promise<DailyReportRow[]> {
  const { dari, sampai } = rentangBulan(bulan);
  const [{ totalBenchmark }, produksi, aktivitas, audit, snapshot, pengiriman] = await Promise.all([
    getBenchmarkProduksi(),
    getProduksiRentang(dari, sampai),
    getAktivitasRentang(dari, sampai),
    getAuditRentang(dari, sampai),
    getSnapshotRentang(shiftDateISO(dari, -1), sampai),
    getPengirimanRentang(dari, sampai),
  ]);
  return susunDailyReport(bulan, { benchmark: totalBenchmark, produksi, aktivitas, audit, snapshot, pengiriman });
}
