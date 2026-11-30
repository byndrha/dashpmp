// Logika murni deteksi & penggabungan pesanan ganda (mitra sama, tanggal operasional sama).
// Tanpa import "@/..." agar bisa diuji langsung dengan node --test.
import { getBusinessDateISO } from "./business-date";

/**
 * Tanggal operasional (rollover 14.00 WIB) pengiriman satu SO.
 * DueDate = instan UTC sebenarnya (dibuat dari jam WIB di peramban, lihat
 * pemesanan-form-dialog.tsx) → getBusinessDateISO, jendela yang sama dengan
 * getAvailableSalesOrders ((d-1) 14.00 s/d d 14.00 WIB). Tanpa DueDate:
 * tanggal TransDate (naive WIB yang tanggalnya sudah label rollover).
 */
export function tanggalOperasionalSo(dueDate: string | Date | null, transDate: string | Date): string {
  if (dueDate) {
    const d = new Date(dueDate);
    if (!Number.isNaN(d.getTime())) return getBusinessDateISO(d);
  }
  return new Date(transDate).toISOString().slice(0, 10);
}

/** Pecah kunci "bpId|YYYY-MM-DD"; null bila bentuknya tidak sah. */
export function uraiKunciGanda(kunci: string): { businessPartnerId: string; tanggalOperasional: string } | null {
  const i = kunci.lastIndexOf("|");
  if (i <= 0) return null;
  const businessPartnerId = kunci.slice(0, i);
  const tanggalOperasional = kunci.slice(i + 1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggalOperasional) || businessPartnerId.length > 16) return null;
  return { businessPartnerId, tanggalOperasional };
}

/** Dua daftar id berisi himpunan yang sama (urutan & duplikat diabaikan). */
export function himpunanIdSama(a: readonly string[], b: readonly string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size !== sb.size) return false;
  for (const x of sa) if (!sb.has(x)) return false;
  return true;
}

export interface SoUntukGanda {
  salesOrderId: string;
  businessPartnerId: string;
  /** YYYY-MM-DD */
  tanggalOperasional: string;
  /** Sudah dijadwalkan */
  berjalan: boolean;
  punyaDO: boolean;
}

export function kunciGanda(bpId: string, tanggalOperasional: string): string {
  return `${bpId}|${tanggalOperasional}`;
}

/**
 * Kelompokkan SO per mitra+tanggal. Hanya kelompok berisi ≥ 2 SO yang dikembalikan.
 * Kelompok disembunyikan bila semua SO-nya sudah ada di daftar diabaikan untuk kunci itu
 * (ada SO baru → muncul lagi berisi semuanya).
 */
export function kelompokGanda(
  sos: SoUntukGanda[],
  diabaikan: Map<string, string[]>,
): Map<string, string[]> {
  const semua = new Map<string, string[]>();
  for (const s of sos) {
    const kunci = kunciGanda(s.businessPartnerId, s.tanggalOperasional);
    const daftar = semua.get(kunci);
    if (daftar) daftar.push(s.salesOrderId);
    else semua.set(kunci, [s.salesOrderId]);
  }
  const hasil = new Map<string, string[]>();
  for (const [kunci, ids] of semua) {
    if (ids.length < 2) continue;
    const abaikan = new Set(diabaikan.get(kunci) ?? []);
    if (ids.every((id) => abaikan.has(id))) continue;
    hasil.set(kunci, ids);
  }
  return hasil;
}

/**
 * Hanya kelompok yang masih bisa dibereskan: minimal satu SO belum ber-DO.
 * Diukur live 2026-11-30 (November, 4.951 SO): tanpa saringan ini 756
 * kelompok / 1.837 SO "ganda" — 746 di antaranya semua SO-nya sudah ber-DO
 * (mitra memang dikirim >1 kali sehari, sudah selesai, tidak ada tindakan
 * yang mungkin). Dengan saringan: 10 kelompok. Dipakai Daftar/Papan
 * Pemesanan dan Papan Kendaraan supaya chip Ganda-nya sama.
 */
export function kelompokTerbuka(
  kelompok: Map<string, string[]>,
  per: Map<string, SoUntukGanda>,
): Map<string, string[]> {
  const hasil = new Map<string, string[]>();
  for (const [kunci, ids] of kelompok) if (ids.some((id) => !per.get(id)?.punyaDO)) hasil.set(kunci, ids);
  return hasil;
}

/** kelompokGanda + kelompokTerbuka → kunci ganda per SalesOrderID (satu baris per SO). */
export function kunciGandaPerSo(sos: SoUntukGanda[], diabaikan: Map<string, string[]>): Map<string, string> {
  const per = new Map<string, SoUntukGanda>();
  for (const s of sos) if (!per.has(s.salesOrderId)) per.set(s.salesOrderId, s);
  const kelompok = kelompokTerbuka(kelompokGanda([...per.values()], diabaikan), per);
  const hasil = new Map<string, string>();
  for (const [kunci, ids] of kelompok) for (const id of ids) hasil.set(id, kunci);
  return hasil;
}

export const ALASAN_LEBIH_DARI_SATU_BERJALAN =
  "Lebih dari satu pesanan sudah berjalan — bereskan lewat Ubah Pemesanan";

/**
 * Rencana menggabungkan kelompok ganda ke satu SO tujuan. SO lain dihapus.
 * Bila ada SO yang berjalan/ber-DO: hanya boleh satu, dan itulah yang wajib jadi tujuan.
 * SO ber-DO tidak pernah masuk daftar dihapus.
 */
export function rencanaGabung(
  kelompok: SoUntukGanda[],
  tujuanId: string,
): { ok: true; dihapus: string[] } | { ok: false; alasan: string } {
  if (!kelompok.some((s) => s.salesOrderId === tujuanId)) {
    return { ok: false, alasan: "Pesanan tujuan bukan anggota kelompok ganda" };
  }
  const berjalan = kelompok.filter((s) => s.berjalan || s.punyaDO);
  if (berjalan.length > 1) {
    return { ok: false, alasan: ALASAN_LEBIH_DARI_SATU_BERJALAN };
  }
  if (berjalan.length === 1 && berjalan[0].salesOrderId !== tujuanId) {
    return {
      ok: false,
      alasan: "Pesanan tujuan harus pesanan yang sudah berjalan",
    };
  }
  const dihapus = kelompok
    .filter((s) => s.salesOrderId !== tujuanId && !s.punyaDO)
    .map((s) => s.salesOrderId);
  return { ok: true, dihapus };
}
