// Deteksi kunjungan truk ke mitra dari jejak GPS — Papan Pengiriman Es
// Balok (belum ada Aplikasi Driver). Murni, aman di klien.
//
// Kunjungan = truk diam (≤ DIAM_KMH) di dalam RADIUS_M dari pin mitra
// minimal MIN_DIAM_MS. Tiba = titik diam pertama kunjungan itu, pergi =
// titik terakhir di dalam radius. Satu mitra dihitung sekali: kunjungan
// pertama yang memenuhi syarat.
import { haversineKm } from "@/lib/route-estimate";

export interface TitikJejak {
  lat: number;
  lng: number;
  t: number; // epoch ms
  spd: number | null;
}

export interface Kunjungan {
  tiba: number;
  pergi: number;
}

export const RADIUS_M = 200;
const DIAM_KMH = 5;
const MIN_DIAM_MS = 2 * 60_000;

const jarakM = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => haversineKm(a, b) * 1000;

export function deteksiKunjungan(jejak: TitikJejak[], pin: { lat: number; lng: number }): Kunjungan | null {
  const titik = [...jejak].sort((a, b) => a.t - b.t);
  let i = 0;
  while (i < titik.length) {
    if (jarakM(titik[i], pin) > RADIUS_M) {
      i++;
      continue;
    }
    // Satu "masa di dalam radius": titik berurutan yang tetap dekat pin.
    let j = i;
    let mulaiDiam: number | null = null;
    let diamMs = 0;
    while (j < titik.length && jarakM(titik[j], pin) <= RADIUS_M) {
      const diam = titik[j].spd == null || titik[j].spd! <= DIAM_KMH;
      if (diam) {
        mulaiDiam ??= titik[j].t;
        diamMs = titik[j].t - mulaiDiam;
      }
      j++;
    }
    if (mulaiDiam != null && diamMs >= MIN_DIAM_MS) return { tiba: mulaiDiam, pergi: titik[j - 1].t };
    i = j;
  }
  return null;
}
