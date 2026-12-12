// Perjalanan truk Es Balok dari jejak GPS satu hari: keluar pabrik → kembali
// ke pabrik, plus titik berhenti di luar pabrik (perkiraan bongkar). Dipakai
// menempatkan rit (DO ERP, tanpa jam berangkat) di timeline Papan
// Pengiriman. Murni, aman di klien.
import { haversineKm } from "@/lib/route-estimate";
import type { TitikJejak } from "@/lib/pengiriman-es-balok/deteksi-tiba";

export interface Berhenti {
  mulai: number;
  selesai: number;
  lat: number;
  lng: number;
}

export interface Perjalanan {
  keluar: number; // epoch ms
  kembali: number | null; // null = belum kembali
  keluarSebelumAwal: boolean; // sudah di luar pabrik saat jejak dimulai
  berhenti: Berhenti[];
  jarakKm: number;
}

export const RADIUS_PABRIK_M = 400;
const MIN_PERJALANAN_MS = 20 * 60_000; // keluar sebentar (isi solar dekat pabrik) diabaikan
const DIAM_KMH = 3;
export const MIN_BERHENTI_MS = 5 * 60_000;
const RADIUS_BERHENTI_M = 150;

const jarakM = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => haversineKm(a, b) * 1000;

function cariBerhenti(titik: TitikJejak[]): Berhenti[] {
  const hasil: Berhenti[] = [];
  let i = 0;
  while (i < titik.length) {
    if (titik[i].spd != null && titik[i].spd! > DIAM_KMH) {
      i++;
      continue;
    }
    let j = i;
    while (
      j + 1 < titik.length &&
      (titik[j + 1].spd == null || titik[j + 1].spd! <= DIAM_KMH) &&
      jarakM(titik[j + 1], titik[i]) <= RADIUS_BERHENTI_M
    )
      j++;
    if (titik[j].t - titik[i].t >= MIN_BERHENTI_MS)
      hasil.push({ mulai: titik[i].t, selesai: titik[j].t, lat: titik[i].lat, lng: titik[i].lng });
    i = j + 1;
  }
  return hasil;
}

export function deteksiPerjalanan(jejak: TitikJejak[], pabrik: { lat: number; lng: number }): Perjalanan[] {
  const titik = [...jejak].sort((a, b) => a.t - b.t);
  const hasil: Perjalanan[] = [];
  let mulai: number | null = null; // indeks titik pertama di luar pabrik
  const tutup = (akhir: number, kembali: number | null) => {
    const seg = titik.slice(mulai!, akhir);
    const keluar = titik[mulai!].t;
    if ((kembali ?? seg[seg.length - 1].t) - keluar >= MIN_PERJALANAN_MS) {
      let km = 0;
      for (let k = 1; k < seg.length; k++) km += jarakM(seg[k - 1], seg[k]) / 1000;
      hasil.push({ keluar, kembali, keluarSebelumAwal: mulai === 0, berhenti: cariBerhenti(seg), jarakKm: km });
    }
    mulai = null;
  };
  for (let i = 0; i < titik.length; i++) {
    const diLuar = jarakM(titik[i], pabrik) > RADIUS_PABRIK_M;
    if (diLuar && mulai == null) mulai = i;
    else if (!diLuar && mulai != null) tutup(i, titik[i].t);
  }
  if (mulai != null) tutup(titik.length, null);
  return hasil;
}

export const diLuarPabrik = (t: { lat: number; lng: number }, pabrik: { lat: number; lng: number }) =>
  jarakM(t, pabrik) > RADIUS_PABRIK_M;

const HARI_MS = 24 * 3600_000;
// Kembali kurang dari 5 menit setelah 00.00 tidak dianggap lanjutan.
const AMBANG_LANJUTAN_MS = 5 * 60_000;

export interface PerjalananLanjutan {
  perjalanan: Perjalanan;
  // Urutan perjalanan itu di antara perjalanan hari sebelumnya (= rit ke-n
  // kemarin); null bila asalnya tidak diketahui (jejak kemarin kosong, atau
  // perjalanan dimulai lebih awal lagi).
  indeksKemarin: number | null;
}

/**
 * Pisahkan perjalanan dari jejak yang diperluas (kemarin + hari ini + besok)
 * menjadi milik hari `awal` (keluar 00.00–24.00) dan LANJUTAN — perjalanan
 * yang keluar sebelum 00.00 dan masih di jalan saat hari ini dimulai.
 */
export function pisahPerjalananHari(
  semua: Perjalanan[],
  awal: number
): { hariIni: Perjalanan[]; lanjutan: PerjalananLanjutan[] } {
  const akhir = awal + HARI_MS;
  const kemarin = semua.filter((p) => !p.keluarSebelumAwal && p.keluar >= awal - HARI_MS && p.keluar < awal);
  const hariIni = semua.filter((p) => !p.keluarSebelumAwal && p.keluar >= awal && p.keluar < akhir);
  const lanjutan = semua
    .filter(
      (p) => (p.keluar < awal || (p.keluarSebelumAwal && p.keluar < akhir)) && (p.kembali == null || p.kembali > awal + AMBANG_LANJUTAN_MS)
    )
    .map((p) => {
      const i = kemarin.indexOf(p);
      return { perjalanan: p, indeksKemarin: i === -1 ? null : i };
    });
  return { hariIni, lanjutan };
}
