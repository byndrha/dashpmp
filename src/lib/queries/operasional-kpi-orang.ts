import { getPool, sql } from "@/lib/db";
import { getNaiveWibNow } from "@/lib/business-date";
import { getShiftLabel, getShiftWindow, type ShiftNumber } from "@/lib/report-shift";
import { AppError } from "@/lib/action-result";
import { hitungTotalDenda } from "@/lib/aktivitas-produksi-shared";
import { getAktivitasForShift, type KerusakanInput } from "@/lib/queries/aktivitas-produksi";
import {
  getAuditStokHarian,
  susunAuditStokHarian,
  type AuditStokDbRow,
  type AuditStokShiftRow,
} from "@/lib/queries/operasional-audit-stok";
import { getBenchmarkProduksi } from "@/lib/queries/operasional-ue";
import { getAllTim } from "@/lib/queries/tim-produksi";
import { getAkunNamaMap } from "@/lib/queries/akun";

// Modul C Master Operating Book: KPI per Staf Operasional, mode harian (per
// shift) dan bulanan (akumulasi per orang). Loader rentang di file ini juga
// dipakai Daily Report (Modul D). Produksi = es yang masuk pallet, definisi
// yang sama dengan UE (operasional-ue.ts), dalam kantong ekivalen 10KG.

export interface ProduksiShift {
  tanggalUsaha: string;
  shift: ShiftNumber;
  produksi: number;
}

export interface AktivitasRentang {
  tanggalUsaha: string;
  shift: ShiftNumber;
  stafAkunId: number | null;
  kerusakan: KerusakanInput;
}

export interface ShiftData {
  tanggalUsaha: string;
  shift: ShiftNumber;
  stafAkunId: number | null;
  produksi: number;
  kerusakan: KerusakanInput;
  audit: AuditStokShiftRow;
}

export interface KPIShiftCard {
  shift: ShiftNumber;
  shiftLabel: string;
  timId: number | null;
  timNama: string | null;
  stafAkunId: number | null;
  stafNama: string | null;
  produksi: number;
  ue: number | null; // persen terhadap sepertiga benchmark harian
  kerusakan: KerusakanInput;
  totalKerusakan: number;
  denda: number; // rupiah
  selisih10KG: number | null;
  selisih5KG: number | null; // kantong 5KG
  selisih: number | null; // gabungan ekivalen 10KG; null bila belum diaudit
  aiSummary: string;
}

export interface KPIOrangBulananRow {
  akunId: number;
  nama: string;
  jumlahShift: number;
  produksiTotal: number;
  ueRataRata: number | null; // rata-rata shift yang sudah selesai
  kerusakan: KerusakanInput;
  totalKerusakan: number;
  denda: number;
  selisihStok: number | null; // jumlah selisih ekivalen; null bila tak satu pun shift diaudit
  aiSummary: string;
}

const SHIFTS: ShiftNumber[] = [1, 2, 3];
const BATAS_UE_TINGGI = 100;
const BATAS_UE_RENDAH = 70;
const BATAS_SELISIH_PERSEN = 2;
const BATAS_KERUSAKAN_PER_SHIFT = 50;

export function rentangBulan(bulan: string): { dari: string; sampai: string; tanggal: string[] } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(bulan)) throw new AppError("Bulan tidak valid.");
  const [tahun, bln] = bulan.split("-").map(Number);
  const jumlahHari = new Date(Date.UTC(tahun, bln, 0)).getUTCDate();
  const tanggal = Array.from({ length: jumlahHari }, (_, i) => `${bulan}-${String(i + 1).padStart(2, "0")}`);
  return { dari: tanggal[0], sampai: tanggal[jumlahHari - 1], tanggal };
}

export function totalKerusakan(k: KerusakanInput): number {
  return k.pecahKemasanQty + k.esJatuhQty + k.gantiReturnQty + k.sealerJebolQty;
}

export function selisihEkivalen(audit: AuditStokShiftRow): number | null {
  if (audit.selisih10KG === null && audit.selisih5KG === null) return null;
  return (audit.selisih10KG ?? 0) + (audit.selisih5KG ?? 0) * 0.5;
}

// Dinilai per varian supaya lebih 10KG tidak menutupi kurang 5KG.
export function selisihPerluInvestigasi(audit: AuditStokShiftRow): boolean {
  const lewat = (selisih: number | null, formula: number | null) =>
    selisih !== null && formula !== null && Math.abs(selisih) * 100 > Math.abs(formula) * BATAS_SELISIH_PERSEN;
  return lewat(audit.selisih10KG, audit.stokFormula10KG) || lewat(audit.selisih5KG, audit.stokFormula5KG);
}

export function buatRingkasanKPI(input: {
  ue: number | null;
  perluInvestigasi: boolean;
  kerusakan: KerusakanInput;
  jumlahShift: number;
}): string {
  const { ue, perluInvestigasi, kerusakan: k, jumlahShift } = input;
  const catatan: string[] = [];
  if (ue !== null && ue > BATAS_UE_TINGGI) catatan.push("Produksi melebihi target");
  if (ue !== null && ue < BATAS_UE_RENDAH) catatan.push("Produksi di bawah standar");
  if (perluInvestigasi) catatan.push("Selisih stok perlu investigasi");
  if (totalKerusakan(k) > BATAS_KERUSAKAN_PER_SHIFT * jumlahShift) {
    catatan.push(
      `Kerusakan tinggi: pecah kemasan ${k.pecahKemasanQty}, es jatuh ${k.esJatuhQty}, ganti retur ${k.gantiReturnQty}, sealer jebol ${k.sealerJebolQty}`
    );
  }
  return catatan.length > 0 ? catatan.join("; ") : "Tidak ada catatan khusus";
}

// Ketiga shift sama panjang (8 jam), jadi target satu shift = benchmark / 3.
function ueShift(produksi: number, benchmarkHarian: number): number | null {
  return benchmarkHarian > 0 ? (produksi * 300) / benchmarkHarian : null;
}

function shiftSelesai(tanggalUsaha: string, shift: ShiftNumber, now: Date): boolean {
  return getShiftWindow(new Date(`${tanggalUsaha}T00:00:00Z`), shift, "work").end < getNaiveWibNow(now);
}

export function susunKartuShift(
  data: ShiftData & { timId: number | null; timNama: string | null; stafNama: string | null },
  benchmarkHarian: number,
  now: Date = new Date()
): KPIShiftCard {
  const { tanggalUsaha, shift, kerusakan, audit, produksi } = data;
  const ue = ueShift(produksi, benchmarkHarian);
  return {
    shift,
    shiftLabel: getShiftLabel(shift, "work"),
    timId: data.timId,
    timNama: data.timNama,
    stafAkunId: data.stafAkunId,
    stafNama: data.stafNama,
    produksi,
    ue,
    kerusakan,
    totalKerusakan: totalKerusakan(kerusakan),
    denda: hitungTotalDenda(kerusakan.pecahKemasanQty, kerusakan.esJatuhQty),
    selisih10KG: audit.selisih10KG,
    selisih5KG: audit.selisih5KG,
    selisih: selisihEkivalen(audit),
    aiSummary: buatRingkasanKPI({
      // Produksi shift yang masih berjalan belum layak dinilai rendah.
      ue: ue !== null && ue < BATAS_UE_RENDAH && !shiftSelesai(tanggalUsaha, shift, now) ? null : ue,
      perluInvestigasi: selisihPerluInvestigasi(audit),
      kerusakan,
      jumlahShift: 1,
    }),
  };
}

export function susunKPIBulanan(
  shifts: ShiftData[],
  benchmarkHarian: number,
  namaMap: Map<number, string>,
  now: Date = new Date()
): KPIOrangBulananRow[] {
  const perOrang = new Map<number, ShiftData[]>();
  for (const s of shifts) {
    if (s.stafAkunId === null) continue;
    const milik = perOrang.get(s.stafAkunId);
    if (milik) milik.push(s);
    else perOrang.set(s.stafAkunId, [s]);
  }

  const rows = [...perOrang].map(([akunId, milik]) => {
    const jumlah = (ambil: (s: ShiftData) => number) => milik.reduce((sum, s) => sum + ambil(s), 0);
    const kerusakan: KerusakanInput = {
      pecahKemasanQty: jumlah((s) => s.kerusakan.pecahKemasanQty),
      esJatuhQty: jumlah((s) => s.kerusakan.esJatuhQty),
      gantiReturnQty: jumlah((s) => s.kerusakan.gantiReturnQty),
      sealerJebolQty: jumlah((s) => s.kerusakan.sealerJebolQty),
    };
    const ueSelesai = milik
      .filter((s) => shiftSelesai(s.tanggalUsaha, s.shift, now))
      .map((s) => ueShift(s.produksi, benchmarkHarian))
      .filter((ue) => ue !== null);
    const ueRataRata = ueSelesai.length > 0 ? ueSelesai.reduce((sum, ue) => sum + ue, 0) / ueSelesai.length : null;
    const selisih = milik.map((s) => selisihEkivalen(s.audit)).filter((v) => v !== null);
    return {
      akunId,
      nama: namaMap.get(akunId) ?? `Akun #${akunId}`,
      jumlahShift: milik.length,
      produksiTotal: jumlah((s) => s.produksi),
      ueRataRata,
      kerusakan,
      totalKerusakan: totalKerusakan(kerusakan),
      // Denda linear terhadap qty, jadi total dari total qty.
      denda: hitungTotalDenda(kerusakan.pecahKemasanQty, kerusakan.esJatuhQty),
      selisihStok: selisih.length > 0 ? selisih.reduce((sum, v) => sum + v, 0) : null,
      aiSummary: buatRingkasanKPI({
        ue: ueRataRata,
        perluInvestigasi: milik.some((s) => selisihPerluInvestigasi(s.audit)),
        kerusakan,
        jumlahShift: milik.length,
      }),
    };
  });
  // UE terendah dulu; yang belum punya shift selesai di paling bawah.
  return rows.sort((a, b) => (a.ueRataRata ?? Infinity) - (b.ueRataRata ?? Infinity) || a.nama.localeCompare(b.nama));
}

function isoTanggal(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// Filter sama dengan getUEHarian: stok awal (tanpa JamPanen dan KualitasID)
// bukan produksi, dan mesin terhapus tidak dihitung. Di posisi 5kg kolom
// Qty10KG bersatuan kantong 5KG.
export async function getProduksiRentang(dari: string, sampai: string): Promise<ProduksiShift[]> {
  const pool = await getPool();
  const result = await pool.request().input("dari", sql.Date, dari).input("sampai", sql.Date, sampai).query(`
    SELECT b.TanggalLabel, b.Shift,
           SUM(CASE WHEN p.Varian = '5kg' THEN b.Qty10KG * 0.5 ELSE b.Qty10KG END) AS Total
    FROM DashboardProduksiBatch b
    JOIN DashboardProduksiPalletPosisi p ON p.PosisiID = b.PosisiID
    JOIN DashboardProduksiMesin m ON m.MesinID = b.MesinID AND m.IsDeleted = 0
    WHERE b.IsDeleted = 0 AND b.TanggalLabel BETWEEN @dari AND @sampai
      AND NOT (b.JamPanen IS NULL AND b.KualitasID IS NULL)
    GROUP BY b.TanggalLabel, b.Shift
  `);
  return (result.recordset as { TanggalLabel: Date; Shift: number; Total: number }[]).map((r) => ({
    tanggalUsaha: isoTanggal(r.TanggalLabel),
    shift: r.Shift as ShiftNumber,
    produksi: r.Total,
  }));
}

export async function getAktivitasRentang(dari: string, sampai: string): Promise<AktivitasRentang[]> {
  const pool = await getPool();
  const result = await pool.request().input("dari", sql.Date, dari).input("sampai", sql.Date, sampai).query(`
    SELECT TanggalUsaha, Shift, StafOperasionalAkunID, PecahKemasanQty, EsJatuhQty, GantiReturnQty, SealerJebolQty
    FROM DashboardAktivitasProduksiShift
    WHERE TanggalUsaha BETWEEN @dari AND @sampai
  `);
  return (
    result.recordset as {
      TanggalUsaha: Date;
      Shift: number;
      StafOperasionalAkunID: number | null;
      PecahKemasanQty: number;
      EsJatuhQty: number;
      GantiReturnQty: number;
      SealerJebolQty: number;
    }[]
  ).map((r) => ({
    tanggalUsaha: isoTanggal(r.TanggalUsaha),
    shift: r.Shift as ShiftNumber,
    stafAkunId: r.StafOperasionalAkunID,
    kerusakan: {
      pecahKemasanQty: r.PecahKemasanQty,
      esJatuhQty: r.EsJatuhQty,
      gantiReturnQty: r.GantiReturnQty,
      sealerJebolQty: r.SealerJebolQty,
    },
  }));
}

// Per tanggal usaha yang punya audit: selalu 3 baris shift.
export async function getAuditRentang(dari: string, sampai: string): Promise<Map<string, AuditStokShiftRow[]>> {
  const pool = await getPool();
  const result = await pool.request().input("dari", sql.Date, dari).input("sampai", sql.Date, sampai).query(`
    SELECT TanggalUsaha, Shift, StokFormula10KG, StokAktual10KG, StokFormula5KG, StokAktual5KG, AkunID, CatatanAudit
    FROM DashboardAuditStokShift
    WHERE TanggalUsaha BETWEEN @dari AND @sampai AND IsDeleted = 0
  `);
  const perTanggal = new Map<string, AuditStokDbRow[]>();
  for (const r of result.recordset as (AuditStokDbRow & { TanggalUsaha: Date })[]) {
    const tanggal = isoTanggal(r.TanggalUsaha);
    perTanggal.set(tanggal, [...(perTanggal.get(tanggal) ?? []), r]);
  }
  return new Map([...perTanggal].map(([tanggal, rows]) => [tanggal, susunAuditStokHarian(rows)]));
}

const AUDIT_KOSONG = susunAuditStokHarian([]);

// Maks 3 kartu, urut Shift 1-2-3. Shift tanpa catatan aktivitas, produksi,
// maupun audit tidak diberi kartu.
export async function getKPIOrangHarian(tanggalUsaha: string): Promise<KPIShiftCard[]> {
  const [aktivitasList, produksi, audit, { totalBenchmark }, timList] = await Promise.all([
    Promise.all(SHIFTS.map((shift) => getAktivitasForShift(tanggalUsaha, shift))),
    getProduksiRentang(tanggalUsaha, tanggalUsaha),
    getAuditStokHarian(tanggalUsaha),
    getBenchmarkProduksi(),
    getAllTim(),
  ]);
  const namaMap = await getAkunNamaMap(aktivitasList.map((a) => a.stafOperasionalAkunId).filter((id) => id !== null));

  return aktivitasList.flatMap((a, i) => {
    const shift = SHIFTS[i];
    const hasil = produksi.find((p) => p.shift === shift);
    const auditShift = audit[i];
    if (a.aktivitasId === null && !hasil && selisihEkivalen(auditShift) === null) return [];
    return [
      susunKartuShift(
        {
          tanggalUsaha,
          shift,
          timId: a.timId,
          timNama: timList.find((t) => t.timId === a.timId)?.nama ?? null,
          stafAkunId: a.stafOperasionalAkunId,
          stafNama: a.stafOperasionalAkunId === null ? null : (namaMap.get(a.stafOperasionalAkunId) ?? null),
          produksi: hasil?.produksi ?? 0,
          kerusakan: {
            pecahKemasanQty: a.pecahKemasanQty,
            esJatuhQty: a.esJatuhQty,
            gantiReturnQty: a.gantiReturnQty,
            sealerJebolQty: a.sealerJebolQty,
          },
          audit: auditShift,
        },
        totalBenchmark
      ),
    ];
  });
}

export async function getKPIOrangBulanan(bulan: string): Promise<KPIOrangBulananRow[]> {
  const { dari, sampai } = rentangBulan(bulan);
  const [aktivitas, produksi, audit, { totalBenchmark }] = await Promise.all([
    getAktivitasRentang(dari, sampai),
    getProduksiRentang(dari, sampai),
    getAuditRentang(dari, sampai),
    getBenchmarkProduksi(),
  ]);
  const shifts: ShiftData[] = aktivitas.map((a) => ({
    ...a,
    produksi: produksi.find((p) => p.tanggalUsaha === a.tanggalUsaha && p.shift === a.shift)?.produksi ?? 0,
    audit: (audit.get(a.tanggalUsaha) ?? AUDIT_KOSONG)[a.shift - 1],
  }));
  const namaMap = await getAkunNamaMap(aktivitas.map((a) => a.stafAkunId).filter((id) => id !== null));
  return susunKPIBulanan(shifts, totalBenchmark, namaMap);
}
