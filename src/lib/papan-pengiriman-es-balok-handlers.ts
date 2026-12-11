// Logika bersama Papan Pengiriman PT Es Balok. Tiap PT memanggil lewat
// actions.ts-nya sendiri (guard akses) — sengaja BUKAN "use server", supaya
// `kode` tidak bisa dipilih bebas dari klien (pola gps-es-balok-handlers).
import { AppError } from "@/lib/action-result";
import { getBusinessDateWithRollover } from "@/lib/business-date";
import { normalizePlate } from "@/lib/gps-providers/types";
import { perusahaanIdDari } from "@/lib/gps-es-balok-handlers";
import { ambilJejakRentang } from "@/lib/jejak-perangkat";
import { deteksiKunjungan, type Kunjungan } from "@/lib/pengiriman-es-balok/deteksi-tiba";
import { getLatestVehiclePositions, type VehiclePositionRow } from "@/lib/queries/armada-gps";
import { getPapanBalok, type PapanBalok } from "@/lib/queries/papan-pengiriman-es-balok";
import type { KodeEsBalok } from "@/lib/queries/pemesanan-es-balok";

// Jadwal hari berikutnya diinput ±21.30 — sejak 21.00 WIB papan bawaan
// menampilkan tanggal besok.
export const JAM_GANTI_HARI_PAPAN = 21;

export interface PapanEsBalok extends PapanBalok {
  gps: Record<string, VehiclePositionRow>; // per DaftarKendaraanID (cocok plat)
  kunjungan: Record<string, Kunjungan>; // per PemesananID
}

// Inti plat "AE 9791 US" dari alias SoloFleet yang sering diberi catatan
// ("AE 9791 US (sblmnya 9802)") atau nama ERP yang beda spasi.
export function intiPlat(s: string): string {
  const m = s.toUpperCase().match(/\b([A-Z]{1,2})\s*(\d{1,4})\s*([A-Z]{0,3})\b/);
  return m ? `${m[1]}${m[2]}${m[3]}` : normalizePlate(s);
}

const CACHE_MS = 2 * 60_000;
const cacheKunjungan = new Map<string, { kedaluwarsa: number; hasil: Record<string, Kunjungan> }>();

export function tanggalPapanBawaan(): string {
  return getBusinessDateWithRollover(JAM_GANTI_HARI_PAPAN).toISOString().slice(0, 10);
}

export async function muatPapanEsBalok(kode: KodeEsBalok, tanggal: string): Promise<PapanEsBalok> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || Number.isNaN(Date.parse(tanggal))) throw new AppError("Tanggal tidak valid");
  const [papan, perusahaanId] = await Promise.all([getPapanBalok(kode, tanggal), perusahaanIdDari(kode)]);
  const posisi = await getLatestVehiclePositions(perusahaanId);
  const perPlat = new Map(posisi.map((v) => [intiPlat(v.plateRaw), v]));

  const gps: PapanEsBalok["gps"] = {};
  for (const k of papan.kendaraan) {
    const v = perPlat.get(intiPlat(k.nama));
    if (v) gps[k.id] = v;
  }

  // Deteksi tiba hanya untuk kendaraan ber-GPS yang punya ≥1 tujuan berpin,
  // dan hanya untuk hari ini/lampau (00.00–24.00 WIB tanggal itu).
  const awalHari = new Date(`${tanggal}T00:00:00+07:00`);
  const akhirHari = new Date(awalHari.getTime() + 24 * 3600_000);
  const sampai = new Date(Math.min(Date.now(), akhirHari.getTime()));
  const kunjungan: PapanEsBalok["kunjungan"] = {};
  if (sampai > awalHari) {
    await Promise.all(
      papan.kendaraan.map(async (k) => {
        const v = gps[k.id];
        const tujuan = k.rit.flatMap((r) => r.pesanan).filter((p) => p.agenId && papan.pin[p.agenId]);
        if (!v || tujuan.length === 0) return;
        const kunci = `${perusahaanId}:${v.externalVehicleId}:${tanggal}:${tujuan.map((p) => p.id).join(",")}`;
        const ada = cacheKunjungan.get(kunci);
        if (ada && ada.kedaluwarsa > Date.now()) return Object.assign(kunjungan, ada.hasil);
        try {
          const jejak = (await ambilJejakRentang(perusahaanId, v, awalHari, sampai)).map((t) => ({
            lat: t.latitude,
            lng: t.longitude,
            t: Date.parse(t.recordedAt),
            spd: t.speedKmh,
          }));
          const hasil: Record<string, Kunjungan> = {};
          for (const p of tujuan) {
            const kj = deteksiKunjungan(jejak, papan.pin[p.agenId!]);
            if (kj) hasil[p.id] = kj;
          }
          cacheKunjungan.set(kunci, { kedaluwarsa: Date.now() + CACHE_MS, hasil });
          Object.assign(kunjungan, hasil);
        } catch (err) {
          console.warn(`[papan-es-balok] jejak ${k.nama} gagal:`, err instanceof Error ? err.message : err);
        }
      })
    );
  }
  return { ...papan, gps, kunjungan };
}
