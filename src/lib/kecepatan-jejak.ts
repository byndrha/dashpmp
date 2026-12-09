// Ringkasan kecepatan armada dari jejak GPS aktual (Validasi Rute):
// kecepatan terakhir yang dilaporkan alat, kecepatan tertinggi, dan
// kecepatan rata-rata SAAT BERJALAN — potongan berhenti/merayap tidak
// dihitung, begitu juga jeda data yang terlalu panjang (alat mati/sinyal
// hilang: tidak diketahui apakah armada berjalan atau berhenti).

export const AMBANG_BERGERAK_KMJ = 5;
const JEDA_MAKS_MS = 10 * 60 * 1000;

export interface RingkasKecepatan {
  // Titik GPS terakhir (null = alat tidak mengirim kecepatan).
  terakhirKmj: number | null;
  terakhirPada: number | null; // epoch ms
  tertinggiKmj: number | null;
  rataBergerakKmj: number | null;
  menitBergerak: number | null;
}

function jarakKm(a: [number, number], b: [number, number]): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b[0] - a[0]);
  const dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function ringkasKecepatan(jejak: {
  titik: [number, number][];
  waktu: (number | null)[];
  kecepatan: (number | null)[];
}): RingkasKecepatan | null {
  const { titik, waktu, kecepatan } = jejak;
  if (titik.length < 2) return null;

  let terakhirKmj: number | null = null;
  let terakhirPada: number | null = null;
  for (let i = titik.length - 1; i >= 0; i--) {
    if (kecepatan[i] != null) {
      terakhirKmj = kecepatan[i];
      terakhirPada = waktu[i];
      break;
    }
  }
  const tercatat = kecepatan.filter((v): v is number => v != null);
  const tertinggiKmj = tercatat.length ? Math.max(...tercatat) : null;

  // Rata-rata saat bergerak, dibobot waktu. Utamakan kecepatan speedometer
  // alat: titik GPS umumnya tiap ±2 menit, jadi jarak garis lurus antar-titik
  // memotong tikungan dan potongan yang sebagian berhenti ikut terhitung
  // (terukur 2026-12-09: 31 km/j dari jarak vs 43 km/j dari speedometer).
  // Jarak ÷ waktu hanya dipakai bila alat tidak mengirim kecepatan.
  let msSpd = 0;
  let spdKaliMs = 0;
  let km = 0;
  let msJarak = 0;
  for (let i = 1; i < titik.length; i++) {
    const t0 = waktu[i - 1];
    const t1 = waktu[i];
    if (t0 == null || t1 == null) continue;
    const dt = t1 - t0;
    if (dt <= 0 || dt > JEDA_MAKS_MS) continue;
    const a = kecepatan[i - 1];
    const b = kecepatan[i];
    if (a != null && b != null) {
      // Kedua ujung harus bergerak: potongan peralihan (satu ujung berhenti)
      // ikut berisi waktu diam, jadi tidak dihitung.
      if (Math.min(a, b) >= AMBANG_BERGERAK_KMJ) {
        spdKaliMs += ((a + b) / 2) * dt;
        msSpd += dt;
      }
      continue;
    }
    const d = jarakKm(titik[i - 1], titik[i]);
    if (d / (dt / 3_600_000) < AMBANG_BERGERAK_KMJ) continue;
    km += d;
    msJarak += dt;
  }
  const ms = msSpd > 0 ? msSpd : msJarak;
  let rataBergerakKmj: number | null = msSpd > 0 ? spdKaliMs / msSpd : msJarak > 0 ? km / (msJarak / 3_600_000) : null;
  // Provider tanpa cap waktu (Hino): rata-rata kecepatan titik yang bergerak.
  if (rataBergerakKmj == null) {
    const bergerak = tercatat.filter((v) => v >= AMBANG_BERGERAK_KMJ);
    if (bergerak.length) rataBergerakKmj = bergerak.reduce((a, b) => a + b, 0) / bergerak.length;
  }

  if (terakhirKmj == null && rataBergerakKmj == null) return null;
  return {
    terakhirKmj,
    terakhirPada,
    tertinggiKmj,
    rataBergerakKmj,
    menitBergerak: ms > 0 ? Math.round(ms / 60_000) : null,
  };
}
