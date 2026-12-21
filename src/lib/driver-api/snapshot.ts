import { getBusinessDateISO } from "@/lib/business-date";
import {
  getDriverJadwalList,
  getDriverJadwalStops,
  getStopOrderItems,
  type DriverJadwalCard,
  type DriverStopRow,
  type StopOrderItem,
} from "@/lib/queries/pengiriman-jadwal";
import { getPabrikLocation, type PabrikLocation } from "@/lib/queries/pabrik-location";
import { getDriverProfiles, type DriverProfileRow } from "@/lib/queries/driver-profile";
import { getActiveIstirahat, type ActiveIstirahat } from "@/lib/queries/driver-istirahat";
import { getHealthCheckTerbaru, type HealthCheckRow } from "@/lib/queries/driver-health-check";

// Snapshot "hari ini" DrivePMP: satu respons berisi semua yang dibutuhkan
// Beranda, Detail Jadwal dan navigasi ke stop, disimpan HP di Room. Kunci
// JSON ini adalah kontrak dengan aplikasi (core/driver/SnapshotDriver.kt di
// repo DrivePMP): menambah kunci aman, mengganti atau menghapus tidak.

export interface ItemStopSnapshot {
  salesOrderDetailId: string;
  itemId: string;
  nama: string;
  qty: number;
  harga: number;
}

export interface StopSnapshot {
  jadwalDetailId: number;
  urutan: number;
  urutanEfektif: number;
  namaMitra: string;
  alamat: string | null;
  wilayah: string;
  kecamatan: string | null;
  telepon: string | null;
  lat: number | null;
  lng: number | null;
  qty10kg: number;
  qty5kg: number;
  bonusQty: number;
  jamTiba: string | null;
  jamSelesai: string | null;
  isTerkendala: boolean;
  terkendalaAlasan: string | null;
  items: ItemStopSnapshot[];
}

export interface JadwalSnapshot {
  jadwalId: number;
  armadaNama: string;
  nopol: string | null;
  jamJadwal: string;
  status: string;
  jamSelesaiMuat: string | null;
  jamBerangkat: string | null;
  totalStop: number;
  stopSelesai: number;
  totalKantong: number;
  kantongCadangan: number;
  /** Jumlah kantong sungguhan per ukuran (5 KG tidak dibagi dua); kantong10kg/5kg termasuk cadangan. */
  kantong10kg: number;
  kantong5kg: number;
  cadangan10kg: number;
  cadangan5kg: number;
  isSelesai: boolean;
  isBerjalan: boolean;
  estimasiSampai: string | null;
  healthCheck: { lolos: boolean; diperiksaPada: string; alasanGagal: string | null } | null;
  stops: StopSnapshot[];
}

export interface SnapshotDriver {
  versi: 1;
  tanggal: string;
  dibuatPada: string;
  profil: { salesmanId: string; nama: string; sims: { jenisSim: string; berlakuHingga: string | null }[] } | null;
  pabrik: { lat: number; lng: number; alamat: string | null };
  istirahat: { istirahatId: number; keterangan: string; waktuMulai: string } | null;
  jadwal: JadwalSnapshot[];
}

export interface MasukanSnapshot {
  tanggal: string;
  dibuatPada: Date;
  salesmanId: string;
  profil: DriverProfileRow[];
  pabrik: PabrikLocation;
  istirahat: ActiveIstirahat | null;
  jadwal: {
    kartu: DriverJadwalCard;
    stops: DriverStopRow[];
    items: Record<number, StopOrderItem[]>;
    healthCheck: HealthCheckRow | null;
  }[];
}

function iso(v: string | Date): string;
function iso(v: string | Date | null): string | null;
function iso(v: string | Date | null): string | null {
  if (v == null) return null;
  return v instanceof Date ? v.toISOString() : v;
}

function petakanStop(s: DriverStopRow, urutanEfektif: number, items: StopOrderItem[]): StopSnapshot {
  return {
    jadwalDetailId: s.JadwalDetailID,
    urutan: s.Urutan,
    urutanEfektif,
    namaMitra: s.CustomerName,
    alamat: s.Alamat,
    wilayah: s.Wilayah,
    kecamatan: s.Kecamatan,
    telepon: s.MobileNo,
    lat: s.Latitude,
    lng: s.Longitude,
    qty10kg: s.Qty10KG,
    qty5kg: s.Qty5KG,
    bonusQty: s.BonusQty,
    jamTiba: iso(s.JamTiba),
    jamSelesai: iso(s.JamSelesai),
    isTerkendala: s.IsTerkendala,
    terkendalaAlasan: s.TerkendalaAlasan,
    items: items.map((i) => ({ salesOrderDetailId: i.SalesOrderDetailID, itemId: i.ItemID, nama: i.Name, qty: i.Qty, harga: i.Price })),
  };
}

export function petakanSnapshot(m: MasukanSnapshot): SnapshotDriver {
  const p = m.profil.find((d) => d.SalesmanID === m.salesmanId) ?? null;
  return {
    versi: 1,
    tanggal: m.tanggal,
    dibuatPada: m.dibuatPada.toISOString(),
    profil: p && {
      salesmanId: p.SalesmanID,
      nama: p.Name,
      sims: p.Sims.map((s) => ({ jenisSim: s.jenisSim, berlakuHingga: s.berlakuHingga })),
    },
    pabrik: { lat: m.pabrik.latitude, lng: m.pabrik.longitude, alamat: m.pabrik.alamat },
    istirahat: m.istirahat && { ...m.istirahat },
    jadwal: m.jadwal.map(({ kartu: k, stops, items, healthCheck: hc }) => ({
      jadwalId: k.JadwalID,
      armadaNama: k.ArmadaNama,
      nopol: k.VehicleNo,
      jamJadwal: iso(k.JamJadwal),
      status: k.Status,
      jamSelesaiMuat: iso(k.JamSelesaiMuat),
      jamBerangkat: iso(k.JamAktualBerangkat),
      totalStop: k.TotalStop,
      stopSelesai: k.StopSelesai,
      totalKantong: k.TotalKantong,
      kantongCadangan: k.KantongCadangan,
      kantong10kg: k.Kantong10KG,
      kantong5kg: k.Kantong5KG,
      cadangan10kg: k.Cadangan10KG,
      cadangan5kg: k.Cadangan5KG,
      isSelesai: k.IsSelesai,
      isBerjalan: k.IsBerjalan,
      estimasiSampai: k.EstimasiSampai,
      healthCheck: hc && { lolos: hc.Lolos, diperiksaPada: hc.DiperiksaPada, alasanGagal: hc.AlasanGagal },
      // Urutan driver sama dengan stop-flow.tsx: UrutanOverride ?? Urutan.
      stops: [...stops]
        .sort((a, b) => (a.UrutanOverride ?? a.Urutan) - (b.UrutanOverride ?? b.Urutan))
        .map((s, i) => petakanStop(s, i, items[s.JadwalDetailID] ?? [])),
    })),
  };
}

export async function bangunSnapshot(salesmanId: string): Promise<SnapshotDriver> {
  const tanggal = getBusinessDateISO();
  const [kartuList, profil, pabrik, istirahat] = await Promise.all([
    getDriverJadwalList(salesmanId, tanggal),
    getDriverProfiles(),
    getPabrikLocation(),
    getActiveIstirahat(salesmanId),
  ]);
  const jadwal = await Promise.all(
    kartuList.map(async (kartu) => {
      const [stops, healthCheck] = await Promise.all([
        getDriverJadwalStops(kartu.JadwalID, { tanpaCadangan: true }),
        getHealthCheckTerbaru(kartu.JadwalID, salesmanId),
      ]);
      const daftarItem = await Promise.all(stops.map((s) => getStopOrderItems(s.JadwalDetailID)));
      const items: Record<number, StopOrderItem[]> = {};
      stops.forEach((s, i) => (items[s.JadwalDetailID] = daftarItem[i]));
      return { kartu, stops, items, healthCheck };
    })
  );
  return petakanSnapshot({ tanggal, dibuatPada: new Date(), salesmanId, profil, pabrik, istirahat, jadwal });
}
