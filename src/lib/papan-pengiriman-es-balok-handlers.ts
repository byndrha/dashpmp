// Logika bersama Papan Pengiriman PT Es Balok. Tiap PT memanggil lewat
// actions.ts-nya sendiri (guard akses) — sengaja BUKAN "use server", supaya
// `kode` tidak bisa dipilih bebas dari klien (pola gps-es-balok-handlers).
import { AppError } from "@/lib/action-result";
import { getBusinessDateWithRollover } from "@/lib/business-date";
import { normalizePlate } from "@/lib/gps-providers/types";
import { perusahaanIdDari } from "@/lib/gps-es-balok-handlers";
import { ambilJejakRentang } from "@/lib/jejak-perangkat";
import { deteksiKunjungan, type Kunjungan, type TitikJejak } from "@/lib/pengiriman-es-balok/deteksi-tiba";
import { deteksiPerjalanan, type Perjalanan } from "@/lib/pengiriman-es-balok/deteksi-perjalanan";
import { getLatestVehiclePositions, getTitikKumpulKendaraan, type VehiclePositionRow } from "@/lib/queries/armada-gps";
import { getPapanBalok, type PapanBalok } from "@/lib/queries/papan-pengiriman-es-balok";
import type { KodeEsBalok } from "@/lib/queries/pemesanan-es-balok";

// Jadwal hari berikutnya diinput ±21.30 — sejak 21.00 WIB papan bawaan
// menampilkan tanggal besok.
export const JAM_GANTI_HARI_PAPAN = 21;

export interface PapanEsBalok extends PapanBalok {
  gps: Record<string, VehiclePositionRow>; // per DaftarKendaraanID (cocok plat)
  kunjungan: Record<string, Kunjungan>; // per PemesananID
  // false = jejak GPS belum dimuat (render awal halaman — klien memuat
  // ulang dengan jejak supaya halaman tidak menunggu SoloFleet).
  denganJejak: boolean;
  pabrik: { lat: number; lng: number } | null; // ditebak dari titik kumpul truk
  perjalanan: Record<string, Perjalanan[]>; // per DaftarKendaraanID, keluar pada tanggal ini
}

// Inti plat "AE 9791 US" dari alias SoloFleet yang sering diberi catatan
// ("AE 9791 US (sblmnya 9802)") atau nama ERP yang beda spasi.
export function intiPlat(s: string): string {
  const m = s.toUpperCase().match(/\b([A-Z]{1,2})\s*(\d{1,4})\s*([A-Z]{0,3})\b/);
  return m ? `${m[1]}${m[2]}${m[3]}` : normalizePlate(s);
}

const CACHE_MS = 2 * 60_000;
const cacheJejak = new Map<string, { kedaluwarsa: number; jejak: TitikJejak[] }>();
const PABRIK_MS = 6 * 3600_000;
const cachePabrik = new Map<number, { kedaluwarsa: number; titik: { lat: number; lng: number } | null }>();

async function titikPabrik(perusahaanId: number) {
  const ada = cachePabrik.get(perusahaanId);
  if (ada && ada.kedaluwarsa > Date.now()) return ada.titik;
  const r = await getTitikKumpulKendaraan(perusahaanId);
  const titik = r ? { lat: r.lat, lng: r.lng } : null;
  cachePabrik.set(perusahaanId, { kedaluwarsa: Date.now() + PABRIK_MS, titik });
  return titik;
}

export function tanggalPapanBawaan(): string {
  return getBusinessDateWithRollover(JAM_GANTI_HARI_PAPAN).toISOString().slice(0, 10);
}

// Jejak satu kendaraan 00.00–24.00 WIB `tanggal` (dipotong di "sekarang"),
// dengan cache: hari berjalan 2 menit, hari lewat 6 jam.
async function jejakHari(perusahaanId: number, v: VehiclePositionRow, tanggal: string): Promise<TitikJejak[]> {
  const awalHari = new Date(`${tanggal}T00:00:00+07:00`);
  const akhirHari = new Date(awalHari.getTime() + 24 * 3600_000);
  const sampai = new Date(Math.min(Date.now(), akhirHari.getTime()));
  if (sampai <= awalHari) return [];
  const kunci = `${perusahaanId}:${v.externalVehicleId}:${tanggal}`;
  const ada = cacheJejak.get(kunci);
  if (ada && ada.kedaluwarsa > Date.now()) return ada.jejak;
  const titik = (await ambilJejakRentang(perusahaanId, v, awalHari, sampai)).map((t) => ({
    lat: t.latitude,
    lng: t.longitude,
    t: Date.parse(t.recordedAt),
    spd: t.speedKmh,
  }));
  cacheJejak.set(kunci, { kedaluwarsa: Date.now() + (sampai < akhirHari ? CACHE_MS : 6 * 3600_000), jejak: titik });
  return titik;
}

export interface JejakRitEsBalok {
  jejak: TitikJejak[];
  posisi: VehiclePositionRow | null;
}

/** Jejak GPS satu kendaraan ERP (DaftarKendaraanID) pada tanggal kirim — untuk dialog detail rit. */
export async function muatJejakKendaraanEsBalok(kode: KodeEsBalok, tanggal: string, kendaraanId: string, nama: string): Promise<JejakRitEsBalok> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || Number.isNaN(Date.parse(tanggal))) throw new AppError("Tanggal tidak valid");
  if (!kendaraanId || !nama) throw new AppError("Kendaraan tidak valid");
  const perusahaanId = await perusahaanIdDari(kode);
  const posisi = await getLatestVehiclePositions(perusahaanId);
  const v = posisi.find((p) => intiPlat(p.plateRaw) === intiPlat(nama));
  if (!v) return { jejak: [], posisi: null };
  return { jejak: await jejakHari(perusahaanId, v, tanggal), posisi: v };
}

export async function muatPapanEsBalok(kode: KodeEsBalok, tanggal: string, denganJejak = true): Promise<PapanEsBalok> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || Number.isNaN(Date.parse(tanggal))) throw new AppError("Tanggal tidak valid");
  const [papan, perusahaanId] = await Promise.all([getPapanBalok(kode, tanggal), perusahaanIdDari(kode)]);
  const [posisi, pabrik] = await Promise.all([getLatestVehiclePositions(perusahaanId), titikPabrik(perusahaanId)]);
  const perPlat = new Map(posisi.map((v) => [intiPlat(v.plateRaw), v]));

  const gps: PapanEsBalok["gps"] = {};
  for (const k of papan.kendaraan) {
    const v = perPlat.get(intiPlat(k.nama));
    if (v) gps[k.id] = v;
  }

  // Jejak 00.00–24.00 WIB tanggal itu (dipotong di "sekarang"), hanya untuk
  // kendaraan ber-GPS yang punya rit hari itu.
  const awalHari = new Date(`${tanggal}T00:00:00+07:00`);
  const akhirHari = new Date(awalHari.getTime() + 24 * 3600_000);
  const sampai = new Date(Math.min(Date.now(), akhirHari.getTime()));
  const kunjungan: PapanEsBalok["kunjungan"] = {};
  const perjalanan: PapanEsBalok["perjalanan"] = {};
  if (denganJejak && sampai > awalHari) {
    await Promise.all(
      papan.kendaraan.map(async (k) => {
        const v = gps[k.id];
        if (!v || k.rit.length === 0) return;
        try {
          const jejak = await jejakHari(perusahaanId, v, tanggal);
          if (pabrik) perjalanan[k.id] = deteksiPerjalanan(jejak, pabrik);
          for (const p of k.rit.flatMap((r) => r.pesanan)) {
            const pin = p.agenId ? papan.pin[p.agenId] : undefined;
            const kj = pin ? deteksiKunjungan(jejak, pin) : null;
            if (kj) kunjungan[p.id] = kj;
          }
        } catch (err) {
          console.warn(`[papan-es-balok] jejak ${k.nama} gagal:`, err instanceof Error ? err.message : err);
        }
      })
    );
  }
  return { ...papan, gps, kunjungan, denganJejak, pabrik, perjalanan };
}
