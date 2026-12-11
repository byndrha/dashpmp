// Ringkasan gerak satu kendaraan dari jejak GPS-nya, untuk panel info
// melayang GPS Kendaraan: sudah berhenti berapa lama / bergerak sejak kapan,
// jarak tempuh, kecepatan maksimum, jumlah berhenti. Murni — aman di klien.
import { haversineKm } from "@/lib/route-estimate";

export interface TitikGerak {
  latitude: number;
  longitude: number;
  recordedAt: string; // ISO
  speedKmh: number | null;
}

export interface RingkasanGerak {
  keadaan: "bergerak" | "berhenti";
  // Awal keadaan sekarang (mulai berhenti / mulai bergerak). Null bila jejak
  // tidak cukup untuk menentukan.
  sejak: string | null;
  // true = keadaan sekarang sudah berlangsung sejak sebelum awal jejak,
  // jadi `sejak` hanya batas bawah ("≥ …").
  sejakLebihAwal: boolean;
  jarakKm: number;
  kecepatanMaksKmh: number | null;
  menitBergerak: number;
  jumlahBerhenti: number; // berhenti ≥ BERHENTI_MIN_MENIT dalam rentang
}

export const DIAM_KMH = 3; // ≤ ini dianggap diam (GPS jarang benar-benar 0)
const RADIUS_DIAM_M = 150; // titik diam yang bergeser > ini = tempat lain
export const BERHENTI_MIN_MENIT = 5;
const CELAH_MAKS_MS = 30 * 60_000; // celah data lebih lama tidak dihitung jarak/gerak
const KECEPATAN_WAJAR_KMH = 150; // lompatan posisi lebih cepat = galat GPS

const waktu = (t: TitikGerak) => Date.parse(t.recordedAt);
const jarakM = (a: TitikGerak, b: TitikGerak) =>
  haversineKm({ lat: a.latitude, lng: a.longitude }, { lat: b.latitude, lng: b.longitude }) * 1000;

function diam(t: TitikGerak, sebelum: TitikGerak | undefined): boolean {
  if (t.speedKmh != null) return t.speedKmh <= DIAM_KMH;
  // Tanpa kecepatan (Hino tersimpan): diam bila hampir tidak berpindah.
  return sebelum ? jarakM(sebelum, t) < 30 : true;
}

/**
 * `jejak` boleh tidak urut; `sekarang` = posisi terakhir kendaraan (ikut
 * dihitung sebagai titik paling akhir bila lebih baru dari jejak).
 */
export function ringkasGerak(jejak: TitikGerak[], sekarang: TitikGerak): RingkasanGerak {
  const titik = [...jejak].sort((a, b) => waktu(a) - waktu(b));
  if (!titik.length || waktu(titik[titik.length - 1]) < waktu(sekarang)) titik.push(sekarang);

  const statusDiam = titik.map((t, i) => diam(t, titik[i - 1]));
  const akhir = titik.length - 1;
  const keadaan = statusDiam[akhir] ? "berhenti" : "bergerak";

  // Mundur dari titik terakhir selama keadaannya sama (dan, untuk berhenti,
  // masih di tempat yang sama).
  let awal = akhir;
  while (awal > 0) {
    const p = titik[awal - 1];
    if (statusDiam[awal - 1] !== statusDiam[akhir]) break;
    if (statusDiam[akhir] && jarakM(p, titik[akhir]) > RADIUS_DIAM_M) break;
    if (waktu(titik[awal]) - waktu(p) > CELAH_MAKS_MS && !statusDiam[akhir]) break;
    awal--;
  }
  const sejakLebihAwal = awal === 0 && titik.length > 1;
  // Berhenti: mulai di titik diam pertama. Bergerak: mulai di titik gerak
  // pertama setelah diam terakhir.
  const sejak = titik.length > 1 ? titik[awal].recordedAt : null;

  let jarakKm = 0;
  let msBergerak = 0;
  let kecepatanMaksKmh: number | null = null;
  let jumlahBerhenti = 0;
  let mulaiDiam: number | null = null;
  for (let i = 0; i < titik.length; i++) {
    const t = titik[i];
    if (t.speedKmh != null) kecepatanMaksKmh = Math.max(kecepatanMaksKmh ?? 0, t.speedKmh);
    if (statusDiam[i]) {
      mulaiDiam ??= waktu(t);
    } else if (mulaiDiam != null) {
      if (waktu(t) - mulaiDiam >= BERHENTI_MIN_MENIT * 60_000) jumlahBerhenti++;
      mulaiDiam = null;
    }
    if (i === 0) continue;
    const p = titik[i - 1];
    const dt = waktu(t) - waktu(p);
    if (dt <= 0 || dt > CELAH_MAKS_MS) continue;
    const m = jarakM(p, t);
    if (m / 1000 / (dt / 3_600_000) <= KECEPATAN_WAJAR_KMH) jarakKm += m / 1000;
    if (!statusDiam[i] || !statusDiam[i - 1]) msBergerak += dt;
  }
  if (mulaiDiam != null && waktu(titik[akhir]) - mulaiDiam >= BERHENTI_MIN_MENIT * 60_000) jumlahBerhenti++;

  return {
    keadaan,
    sejak,
    sejakLebihAwal,
    jarakKm,
    kecepatanMaksKmh,
    menitBergerak: Math.round(msBergerak / 60_000),
    jumlahBerhenti,
  };
}

/** "12 mnt", "1 j 05 mnt", "2 hr 3 j". */
export function formatDurasi(ms: number): string {
  const menit = Math.max(0, Math.round(ms / 60_000));
  if (menit < 60) return `${menit} mnt`;
  const jam = Math.floor(menit / 60);
  if (jam < 24) return `${jam} j ${String(menit % 60).padStart(2, "0")} mnt`;
  return `${Math.floor(jam / 24)} hr ${jam % 24} j`;
}
