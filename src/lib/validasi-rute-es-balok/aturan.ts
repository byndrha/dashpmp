// Aturan murni Validasi Rute Es Balok. Tanpa impor db/server: aman dipakai komponen klien.

export type AksiIsi = "keluarkan" | "pindah" | "tambah";

/** Selesai Muat (tanda manual dashboard) mengunci isi rit. */
export function bolehUbahIsi(selesaiMuat: boolean): boolean {
  return !selesaiMuat;
}

/** Selesai Muat hanya bisa dibatalkan selama rit belum terdeteksi keluar pabrik (GPS). */
export function bolehBatalSelesaiMuat(sudahKeluarPabrik: boolean): boolean {
  return !sudahKeluarPabrik;
}

const idKru = (v: string | null | undefined): string | null => {
  const s = typeof v === "string" ? v.trim() : "";
  return s || null;
};

/**
 * Ubah kru rit: hanya sopir/kernet yang DIGANTI (dibanding kepala rit, setelah
 * trim; kosong = null) yang perlu dicek aktif di PMP_Sopir, dan aturan
 * sopir ≠ kernet hanya berlaku bila salah satunya diganti — kru lama yang
 * sudah nonaktif boleh dibiarkan.
 */
export function rencanaUbahKru(
  lama: { sopirId: string | null; kernetId: string | null },
  baru: { sopirId: string | null; kernetId: string | null }
): { sopirGanti: boolean; kernetGanti: boolean; perluCek: string[]; bentrok: boolean } {
  const sopir = idKru(baru.sopirId);
  const kernet = idKru(baru.kernetId);
  const sopirGanti = sopir !== idKru(lama.sopirId);
  const kernetGanti = kernet !== idKru(lama.kernetId);
  const perluCek = [sopirGanti ? sopir : null, kernetGanti ? kernet : null].filter((v): v is string => !!v);
  const bentrok = (sopirGanti || kernetGanti) && !!sopir && sopir === kernet;
  return { sopirGanti, kernetGanti, perluCek, bentrok };
}

export interface QtyPesanan {
  kecilPesanan: number | null;
  besarPesanan: number | null;
  kecilRealisasi: number | null;
  besarRealisasi: number | null;
  kecilHarga: number | null;
  besarHarga: number | null;
  jumlahTotal: number | null;
  // Opsional (tidak ikut versiPesanan): bila diberikan, ikut menentukan `berubah`.
  jumlahPesanan?: number | null;
  kecilTotal?: number | null;
  besarTotal?: number | null;
}

export interface HasilSamakan {
  kecil: number;
  besar: number;
  jumlah: number;
  kecilTotal: number;
  besarTotal: number;
  jumlahTotal: number;
  totalLama: number;
  /** Kolom *Total ikut ditulis (perluHitungTotal atas JumlahTotal lama). */
  hitungTotal: boolean;
  /** Ada kolom yang akan ditulis berbeda dari nilai sekarang; false = samakan tidak perlu menulis apa pun. */
  berubah: boolean;
}

const n0 = (v: number | null | undefined) => (v == null || Number.isNaN(v) ? 0 : v);
// Kolom ERP decimal(23,4): beda di bawah 4 desimal dianggap sama.
const beda = (a: number, b: number) => Math.abs(a - b) >= 0.00005;

/**
 * Samakan qty pesanan dengan realisasi; total dihitung dari harga. NULL
 * dihitung 0. Total hanya dibandingkan bila akan ditulis (perluHitungTotal).
 */
export function hitungSamakanQty(q: QtyPesanan): HasilSamakan {
  const kecil = n0(q.kecilRealisasi);
  const besar = n0(q.besarRealisasi);
  const jumlah = kecil + besar;
  const kecilTotal = kecil * n0(q.kecilHarga);
  const besarTotal = besar * n0(q.besarHarga);
  const jumlahTotal = kecilTotal + besarTotal;
  const totalLama = n0(q.jumlahTotal);
  const hitungTotal = perluHitungTotal(q.jumlahTotal);
  const qtyBerubah =
    beda(n0(q.kecilPesanan), kecil) ||
    beda(n0(q.besarPesanan), besar) ||
    (q.jumlahPesanan !== undefined && beda(n0(q.jumlahPesanan), jumlah));
  const totalBerubah =
    hitungTotal &&
    (beda(totalLama, jumlahTotal) ||
      (q.kecilTotal !== undefined && beda(n0(q.kecilTotal), kecilTotal)) ||
      (q.besarTotal !== undefined && beda(n0(q.besarTotal), besarTotal)));
  return { kecil, besar, jumlah, kecilTotal, besarTotal, jumlahTotal, totalLama, hitungTotal, berubah: qtyBerubah || totalBerubah };
}

/**
 * Kolom *Total pesanan ikut dihitung ulang saat samakan qty hanya bila
 * JumlahTotal lama sudah terisi (bukan NULL/0). ERP mengisi total di tahap
 * belakangan; total 0 dibiarkan apa adanya.
 */
export function perluHitungTotal(jumlahTotalLama: number | null): boolean {
  return jumlahTotalLama != null && !Number.isNaN(jumlahTotalLama) && jumlahTotalLama !== 0;
}

/** Qty pesanan berbeda dari realisasi (NULL dihitung 0). */
export function bedaRealisasi(q: QtyPesanan): boolean {
  return n0(q.kecilPesanan) !== n0(q.kecilRealisasi) || n0(q.besarPesanan) !== n0(q.besarRealisasi);
}

/** ID PMP_PenjadwalanDetail berikutnya: '01' + (maks + 1). Aritmetika BigInt agar tak kehilangan presisi. */
export function idDetailBerikut(maks: bigint | number | null): string {
  const dasar = BigInt(maks == null ? 0 : maks);
  return "01" + String(dasar + BigInt(1));
}

/** Jalankan ulang `coba` bila terjadi bentrok PK (mssql error 2627); galat lain langsung dilempar. */
export async function denganUlangBentrok<T>(coba: () => Promise<T>, maks = 3): Promise<T> {
  let galatTerakhir: unknown;
  for (let i = 0; i < maks; i++) {
    try {
      return await coba();
    } catch (e) {
      if ((e as { number?: number } | null)?.number !== 2627) throw e;
      galatTerakhir = e;
    }
  }
  throw galatTerakhir;
}

export interface BarisVersi {
  id: string;
  aktif: boolean;
  ritId: string | null;
  stempel: string;
}

/** Versi opak rit: berubah bila rit atau salah satu detailnya berubah; stabil terhadap urutan masukan. */
export function versiRit(ritModified: string | null, detail: BarisVersi[]): string {
  const isi = [...detail]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((d) => `${d.id}:${d.aktif ? 1 : 0}:${d.ritId ?? ""}:${d.stempel}`);
  return [ritModified ?? "", ...isi].join("|");
}

/** Versi opak pesanan: berubah bila modified atau qty/harga/total berubah. */
export function versiPesanan(p: { modified: string | null } & QtyPesanan): string {
  return [
    p.modified ?? "",
    p.kecilPesanan, p.besarPesanan, p.kecilRealisasi, p.besarRealisasi,
    p.kecilHarga, p.besarHarga, p.jumlahTotal,
  ].map((v) => (v == null ? "" : String(v))).join("|");
}

export interface UrutanSimpan {
  pemesananId: string;
  urutan: number;
  terkunci: boolean;
  urutanSebelum: number | null;
}

/** Yang punya urutan tersimpan di depan (menurut urutan); sisanya di belakang dengan urutan asal (sudah menurut nama). */
export function terapkanUrutan<T extends { id: string }>(pesanan: T[], simpan: UrutanSimpan[]): T[] {
  const peta = new Map(simpan.map((s) => [s.pemesananId, s.urutan]));
  const tersimpan = pesanan
    .filter((p) => peta.has(p.id))
    .sort((a, b) => (peta.get(a.id) as number) - (peta.get(b.id) as number));
  const sisa = pesanan.filter((p) => !peta.has(p.id));
  return [...tersimpan, ...sisa];
}

type Titik = { lat: number; lng: number };

/** Titik rute rencana: pabrik, pin tujuan..., pabrik. Kosong bila pabrik null atau tak ada satu pun pin. */
export function titikRencana(pabrik: Titik | null, tujuan: (Titik | null)[]): Titik[] {
  if (!pabrik) return [];
  const pin = tujuan.filter((t): t is Titik => t != null);
  if (pin.length === 0) return [];
  return [pabrik, ...pin, pabrik];
}

/** Rit ke-i berpasangan dengan perjalanan GPS ke-i (sama dengan susunBlok); null bila tak ada. */
export function perjalananRit<P>(perjalanan: P[], ritIds: string[], ritId: string): P | null {
  const i = ritIds.indexOf(ritId);
  if (i < 0) return null;
  return perjalanan[i] ?? null;
}
