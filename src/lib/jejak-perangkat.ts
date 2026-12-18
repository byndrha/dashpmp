// Jejak satu perangkat GPS untuk halaman GPS Kendaraan (Es Kristal & Es
// Balok). SoloFleet: riwayat provider sendiri (lengkap, ada cap waktu &
// kecepatan) — ping yang kita simpan hanya terkumpul selama ada yang membuka
// halaman, jadi bolong. Hino: riwayat provider tanpa cap waktu (tidak bisa
// dipakai menghitung lama berhenti), jadi pakai ping tersimpan. Ping
// tersimpan juga cadangan bila provider gagal.
import { ambilJejakAktual } from "@/lib/gps-providers/riwayat";
import { koreksiZonaWaktu } from "@/lib/queries/jejak-armada";
import { getDeviceTrail, type VehiclePositionRow, type VehicleTrailPoint } from "@/lib/queries/armada-gps";

export const JAM_JEJAK = [1, 6, 24] as const;

export async function ambilJejakPerangkat(
  perusahaanId: number,
  v: Pick<VehiclePositionRow, "provider" | "externalVehicleId" | "plateRaw">,
  jam: number
): Promise<VehicleTrailPoint[]> {
  const sampai = new Date();
  return ambilJejakRentang(perusahaanId, v, new Date(sampai.getTime() - jam * 3600_000), sampai);
}

/** Jejak satu perangkat dalam rentang waktu bebas (dari–sampai). */
export async function ambilJejakRentang(
  perusahaanId: number,
  v: Pick<VehiclePositionRow, "provider" | "externalVehicleId" | "plateRaw">,
  dari: Date,
  sampai: Date
): Promise<VehicleTrailPoint[]> {
  return (await ambilJejakRentangRinci(perusahaanId, v, dari, sampai)).titik;
}

/**
 * Seperti ambilJejakRentang, plus `cadangan`: true bila riwayat SoloFleet
 * gagal dan yang dikembalikan ping tersimpan (bisa bolong) — pemanggil yang
 * menyimpan hasil (cache Papan Es Balok) sebaiknya menyimpannya sebentar saja.
 */
export async function ambilJejakRentangRinci(
  perusahaanId: number,
  v: Pick<VehiclePositionRow, "provider" | "externalVehicleId" | "plateRaw">,
  dari: Date,
  sampai: Date
): Promise<{ titik: VehicleTrailPoint[]; cadangan: boolean }> {
  const tersimpan = async () =>
    (await getDeviceTrail(perusahaanId, v.provider, v.externalVehicleId, Math.ceil((Date.now() - dari.getTime()) / 3600_000))).filter(
      (t) => Date.parse(t.recordedAt) <= sampai.getTime()
    );
  if (v.provider !== "solofleet") return { titik: await tersimpan(), cadangan: false };
  try {
    const jejak = await ambilJejakAktual(perusahaanId, v.plateRaw, dari, sampai);
    if (!jejak || jejak.sumber !== "solofleet" || jejak.titik.length < 2) return { titik: await tersimpan(), cadangan: false };
    const titik = koreksiZonaWaktu(jejak.sumber, jejak.titik, sampai)
      .filter((t) => t.t != null)
      .map((t) => ({
        latitude: t.lat,
        longitude: t.lng,
        recordedAt: new Date(t.t!).toISOString(),
        speedKmh: t.spd,
      }));
    return { titik, cadangan: false };
  } catch (err) {
    console.warn("[jejak-perangkat] riwayat SoloFleet gagal, pakai ping tersimpan:", err instanceof Error ? err.message : err);
    return { titik: await tersimpan(), cadangan: true };
  }
}
