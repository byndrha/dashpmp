import { getPool, sql } from "@/lib/db";
import { AppError } from "@/lib/action-result";
import { rentangBulan } from "@/lib/queries/operasional-kpi-orang";

// Modul E Master Operating Book: load factor per armada, UE armada bulanan,
// Take Away vs Distribusi. Semua angka kantong dalam ekivalen 10KG.

// "Di Ambil Sendiri" di master Expedition ERP. Satu-satunya pembeda Take Away.
const EKSPEDISI_TAKE_AWAY = ["014", "015"];

export interface ArmadaKunci {
  armadaId: number;
  nama: string;
  platNomor: string | null;
  kapasitas: number | null;
  expeditionDetailId: string | null;
  vehicleNo: string | null; // ExpeditionDetail.VehicleNo
}

export interface MuatanBaris {
  tanggalUsaha: string;
  expeditionId: string | null;
  vehicleNo: string | null; // DeliveryOrder.VehicleNo
  kantong: number;
}

export interface ArmadaKPIRow {
  armadaId: number;
  nama: string;
  platNomor: string | null;
  kapasitas: number | null;
  muatan: number;
  loadFactor: number | null; // persen; null = tanpa kapasitas atau tidak beroperasi
}

export interface ArmadaBulananRow extends ArmadaKPIRow {
  hariOperasi: number;
  ueArmada: number; // persen dari hari kalender bulan itu
}

export interface PerbandinganPengiriman {
  takeAwayTotal: number;
  distribusiTotal: number;
  takeAwayPersen: number;
  distribusiPersen: number;
  tanpaArmadaTotal: number; // bagian distribusi yang tidak cocok ke armada mana pun
  sinyalKeputusan: string;
}

export interface KPIPengirimanHarian extends PerbandinganPengiriman {
  perArmada: ArmadaKPIRow[];
}

export interface RingkasanBulanan extends PerbandinganPengiriman {
  loadFactorRataRata: number | null;
}

export function isTakeAway(expeditionId: string | null): boolean {
  return EKSPEDISI_TAKE_AWAY.includes(expeditionId ?? "");
}

export function sinyalKeputusan(loadFactorRataRata: number | null): string {
  if (loadFactorRataRata === null) return "Belum ada data load factor armada";
  if (loadFactorRataRata < 80) return "Kapasitas armada masih longgar — pertimbangkan tambah mesin produksi";
  if (loadFactorRataRata > 90) return "Armada mendekati penuh — pertimbangkan tambah armada";
  return "Utilisasi armada seimbang";
}

// DeliveryOrder.VehicleNo berisi salah satu dari tiga hal tergantung asal DO:
// ExpeditionDetailID (ERP desktop), plat nomor, atau nama armada (dashboard
// lama) -- sama dengan VehicleMap di getPengirimanBoard. Disamakan seperti
// perbandingan SQL Server: abaikan huruf besar/kecil dan spasi tepi.
const kunciKendaraan = (v: string | null) => (v ?? "").trim().toUpperCase();

function petaKendaraan(armada: ArmadaKunci[]): Map<string, number> {
  const peta = new Map<string, number>();
  // Diisi dari prioritas terendah supaya ID ERP menang kalau ada bentrok.
  for (const ambil of [(a: ArmadaKunci) => a.nama, (a: ArmadaKunci) => a.vehicleNo, (a: ArmadaKunci) => a.expeditionDetailId]) {
    for (const a of armada) {
      const kunci = kunciKendaraan(ambil(a));
      if (kunci) peta.set(kunci, a.armadaId);
    }
  }
  return peta;
}

function olah(armada: ArmadaKunci[], baris: MuatanBaris[]) {
  const peta = petaKendaraan(armada);
  const perArmada = new Map<number, { muatan: number; tanggal: Set<string> }>(
    armada.map((a) => [a.armadaId, { muatan: 0, tanggal: new Set<string>() }])
  );
  let takeAwayTotal = 0;
  let distribusiTotal = 0;
  let tanpaArmadaTotal = 0;
  for (const b of baris) {
    if (isTakeAway(b.expeditionId)) {
      takeAwayTotal += b.kantong;
      continue;
    }
    distribusiTotal += b.kantong;
    const armadaId = peta.get(kunciKendaraan(b.vehicleNo));
    const tujuan = armadaId === undefined ? undefined : perArmada.get(armadaId);
    if (!tujuan) {
      tanpaArmadaTotal += b.kantong;
      continue;
    }
    tujuan.muatan += b.kantong;
    tujuan.tanggal.add(b.tanggalUsaha);
  }
  const total = takeAwayTotal + distribusiTotal;
  return {
    perArmada,
    perbandingan: {
      takeAwayTotal,
      distribusiTotal,
      takeAwayPersen: total > 0 ? (takeAwayTotal * 100) / total : 0,
      distribusiPersen: total > 0 ? (distribusiTotal * 100) / total : 0,
      tanpaArmadaTotal,
    },
  };
}

// Load factor = muatan rata-rata per hari operasi / kapasitas.
function barisArmada(a: ArmadaKunci, muatan: number, hariOperasi: number): ArmadaKPIRow {
  return {
    armadaId: a.armadaId,
    nama: a.nama,
    platNomor: a.platNomor,
    kapasitas: a.kapasitas,
    muatan,
    loadFactor: a.kapasitas && hariOperasi > 0 ? (muatan * 100) / (a.kapasitas * hariOperasi) : null,
  };
}

function rataLoadFactor(rows: ArmadaKPIRow[]): number | null {
  const nilai = rows.map((r) => r.loadFactor).filter((v) => v !== null);
  return nilai.length > 0 ? nilai.reduce((sum, n) => sum + n, 0) / nilai.length : null;
}

export function susunKPIPengirimanHarian(armada: ArmadaKunci[], baris: MuatanBaris[]): KPIPengirimanHarian {
  const hasil = olah(armada, baris);
  const perArmada = armada.map((a) => {
    const d = hasil.perArmada.get(a.armadaId)!;
    return barisArmada(a, d.muatan, d.tanggal.size);
  });
  return { perArmada, ...hasil.perbandingan, sinyalKeputusan: sinyalKeputusan(rataLoadFactor(perArmada)) };
}

export function susunKPIPengirimanBulanan(
  bulan: string,
  armada: ArmadaKunci[],
  baris: MuatanBaris[]
): { perArmada: ArmadaBulananRow[]; ringkasan: RingkasanBulanan } {
  const jumlahHari = rentangBulan(bulan).tanggal.length;
  const hasil = olah(armada, baris);
  const perArmada = armada.map((a) => {
    const d = hasil.perArmada.get(a.armadaId)!;
    const hariOperasi = d.tanggal.size;
    return { ...barisArmada(a, d.muatan, hariOperasi), hariOperasi, ueArmada: (hariOperasi * 100) / jumlahHari };
  });
  const loadFactorRataRata = rataLoadFactor(perArmada);
  return {
    perArmada,
    ringkasan: { ...hasil.perbandingan, loadFactorRataRata, sinyalKeputusan: sinyalKeputusan(loadFactorRataRata) },
  };
}

async function getArmadaKunci(): Promise<ArmadaKunci[]> {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT a.ArmadaID, a.Nama, a.PlatNomor, a.KapasitasMaks, a.ExpeditionDetailID, ed.VehicleNo
    FROM DashboardArmada a
    LEFT JOIN ExpeditionDetail ed ON ed.ExpeditionDetailID = a.ExpeditionDetailID AND ed.IsDeleted = 0
    WHERE a.IsDeleted = 0
    ORDER BY a.Nama
  `);
  return (
    result.recordset as {
      ArmadaID: number;
      Nama: string;
      PlatNomor: string | null;
      KapasitasMaks: number | null;
      ExpeditionDetailID: string | null;
      VehicleNo: string | null;
    }[]
  ).map((r) => ({
    armadaId: r.ArmadaID,
    nama: r.Nama,
    platNomor: r.PlatNomor,
    kapasitas: r.KapasitasMaks,
    expeditionDetailId: r.ExpeditionDetailID,
    vehicleNo: r.VehicleNo,
  }));
}

// TransDate = naive WIB berlabel tanggal usaha (rollover 14:00), jadi cukup
// dikelompokkan per tanggalnya -- sama dengan Daily Report. Pakai Delivered,
// bukan Qty: Qty hasil ERP desktop bisa rusak untuk pelanggan ambil sendiri.
async function getMuatanRentang(dari: string, sampai: string): Promise<MuatanBaris[]> {
  const pool = await getPool();
  const result = await pool.request().input("dari", sql.Date, dari).input("sampai", sql.Date, sampai).query(`
    SELECT CAST(do_.TransDate AS DATE) AS Tanggal, do_.ExpeditionID, do_.VehicleNo,
           ISNULL(SUM(CASE WHEN dod.Name LIKE '%5 KG%' THEN dod.Delivered / 2.0 ELSE dod.Delivered END), 0) AS Kantong
    FROM DeliveryOrder do_
    JOIN DeliveryOrderDetail dod ON dod.DeliveryOrderID = do_.DeliveryOrderID
    WHERE do_.IsDeleted = 0 AND do_.TransDate >= @dari AND do_.TransDate < DATEADD(DAY, 1, @sampai)
    GROUP BY CAST(do_.TransDate AS DATE), do_.ExpeditionID, do_.VehicleNo
  `);
  return (result.recordset as { Tanggal: Date; ExpeditionID: string | null; VehicleNo: string | null; Kantong: number }[]).map(
    (r) => ({
      tanggalUsaha: r.Tanggal.toISOString().slice(0, 10),
      expeditionId: r.ExpeditionID,
      vehicleNo: r.VehicleNo,
      kantong: r.Kantong,
    })
  );
}

export async function getKPIPengirimanHarian(tanggalUsaha: string): Promise<KPIPengirimanHarian> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggalUsaha)) throw new AppError("Tanggal tidak valid.");
  const [armada, baris] = await Promise.all([getArmadaKunci(), getMuatanRentang(tanggalUsaha, tanggalUsaha)]);
  return susunKPIPengirimanHarian(armada, baris);
}

export async function getKPIPengirimanBulanan(
  bulan: string
): Promise<{ perArmada: ArmadaBulananRow[]; ringkasan: RingkasanBulanan }> {
  const { dari, sampai } = rentangBulan(bulan);
  const [armada, baris] = await Promise.all([getArmadaKunci(), getMuatanRentang(dari, sampai)]);
  return susunKPIPengirimanBulanan(bulan, armada, baris);
}
