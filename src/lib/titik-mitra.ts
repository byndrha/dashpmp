// Modul murni titik mitra: jarak, akurasi GPS & status titik.
// Dipakai aplikasi driver, aplikasi marketing, dan query server.
// Jangan pakai import "@/..." — hanya import relatif agar bisa diuji dengan node --test.

/** Radius (meter) driver dianggap sudah tiba di titik mitra. */
export const RADIUS_TIBA_M = 100;
/** Akurasi GPS maksimum (meter) yang dianggap layak dipakai. */
export const AKURASI_MAKS_M = 50;
/** Titik dianggap "baru dipindah" selama sekian hari sejak log pindah terakhir. */
export const HARI_BARU_DIPINDAH = 14;
/** Verifikasi berlaku selama sekian hari. */
export const HARI_TERVERIFIKASI = 60;

const HARI_MS = 24 * 60 * 60 * 1000;
const JARI_JARI_BUMI_M = 6_371_000;

export type SumberTitik =
  | "DRIVER_DROP"
  | "KUNJUNGAN"
  | "MARKETING_PIN"
  | "MITRA_FORM"
  | "LOKASI_PENGIRIMAN"
  | "JADIKAN_UTAMA"
  | "CADANGAN"
  | "PENGAJUAN"
  | "VALIDASI_RUTE"
  | "REVERT";

export const LABEL_SUMBER_TITIK: Record<SumberTitik, string> = {
  DRIVER_DROP: "Drop driver",
  KUNJUNGAN: "Kunjungan marketing",
  MARKETING_PIN: "Pin marketing",
  MITRA_FORM: "Form mitra",
  LOKASI_PENGIRIMAN: "Lokasi pengiriman",
  JADIKAN_UTAMA: "Jadikan utama",
  CADANGAN: "Stok cadangan",
  PENGAJUAN: "Pengajuan",
  VALIDASI_RUTE: "Validasi Rute",
  REVERT: "Kembalikan",
};

export interface Koordinat {
  lat: number;
  lng: number;
}

/** Jarak dua koordinat dalam meter (rumus haversine). */
export function jarakMeter(a: Koordinat, b: Koordinat): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * JARI_JARI_BUMI_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** True hanya bila akurasi berupa angka finit, ≥ 0, dan ≤ AKURASI_MAKS_M. */
export function gpsCukupAkurat(akurasiM: number | null | undefined): boolean {
  return typeof akurasiM === "number" && Number.isFinite(akurasiM) && akurasiM >= 0 && akurasiM <= AKURASI_MAKS_M;
}

/** Driver wajib slide konfirmasi drop bila mitra belum punya titik atau posisi di luar radius tiba. */
export function perluSlideDrop(jarakKeTitikM: number | null): boolean {
  return jarakKeTitikM === null || jarakKeTitikM > RADIUS_TIBA_M;
}

export type StatusTitik = "belum_ada" | "baru_dipindah" | "terverifikasi" | "belum_terverifikasi";

export const LABEL_STATUS_TITIK: Record<StatusTitik, string> = {
  belum_ada: "Belum ada titik",
  baru_dipindah: "Baru dipindah",
  terverifikasi: "Terverifikasi",
  belum_terverifikasi: "Belum terverifikasi",
};

/** Urutan prioritas daftar "perlu dicek". */
export const URUTAN_PERLU_DICEK: StatusTitik[] = ["baru_dipindah", "belum_ada", "belum_terverifikasi"];

export interface DataStatusTitik {
  titik: Koordinat | null;
  /** ISO waktu log pindah titik terakhir. */
  dipindahPada: string | null;
  verifikasi: { pada: string; lat: number; lng: number }[];
}

/**
 * Status titik mitra. Verifikasi dihitung hanya bila terjadi setelah/bersamaan pindah terakhir
 * (bila ada), tidak lebih dari HARI_TERVERIFIKASI hari lalu, dan ≤ RADIUS_TIBA_M dari titik saat ini.
 */
export function statusTitikMitra(m: DataStatusTitik, sekarang: Date): StatusTitik {
  if (!m.titik) return "belum_ada";
  const titik = m.titik;
  const kini = sekarang.getTime();
  const pindahMs = m.dipindahPada ? Date.parse(m.dipindahPada) : NaN;
  const adaPindah = Number.isFinite(pindahMs);

  const sah = m.verifikasi.some((v) => {
    const t = Date.parse(v.pada);
    if (!Number.isFinite(t)) return false;
    if (adaPindah && t < pindahMs) return false;
    if (kini - t > HARI_TERVERIFIKASI * HARI_MS) return false;
    return jarakMeter(titik, v) <= RADIUS_TIBA_M;
  });
  if (sah) return "terverifikasi";

  if (adaPindah && kini - pindahMs <= HARI_BARU_DIPINDAH * HARI_MS) return "baru_dipindah";
  return "belum_terverifikasi";
}

/** Pergeseran di bawah ini (meter) tidak dicatat di log titik (derau pembulatan). */
export const AMBANG_CATAT_LOG_M = 1;

/**
 * Perlu INSERT DashboardMitraTitikLog? False bila keduanya kosong atau titik
 * bergeser kurang dari AMBANG_CATAT_LOG_M; titik muncul / dihapus selalu dicatat.
 */
export function perluCatat(lama: Koordinat | null, baru: Koordinat | null): boolean {
  if (lama === null && baru === null) return false;
  if (lama === null || baru === null) return true;
  return jarakMeter(lama, baru) >= AMBANG_CATAT_LOG_M;
}

/** Kolom JarakM log: meter dibulatkan, null bila titik lama/baru tidak ada. */
export function jarakLogM(lama: Koordinat | null, baru: Koordinat | null): number | null {
  if (lama === null || baru === null) return null;
  return Math.round(jarakMeter(lama, baru));
}
