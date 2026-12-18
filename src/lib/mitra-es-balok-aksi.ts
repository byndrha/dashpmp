// Inti server action form Mitra Es Balok, dipakai bersama oleh
// src/app/{pmputra,pmpersada,pmpakis}/…/mitra/actions.ts. Tiap actions.ts
// tetap memegang gerbang halamannya sendiri (requirePmputra/…) lalu
// memanggil fungsi di sini dengan KODE-nya. Bukan berkas "use server".
import type { Session } from "next-auth";
import { AppError } from "@/lib/action-result";
import { aksesIdentitasMitra } from "@/lib/permissions";
import { saringNikMasukan } from "@/lib/mitra-lokasi";
import {
  deleteMitra,
  getMitraCard,
  pastikanWilayahStandar,
  setMitraSuspended,
  type MitraCard,
  type SumberAgen,
} from "@/lib/queries/mitra-es-balok";
import { namaDariNilai } from "@/lib/wilayah-standar";
import { cariWilayahStandar } from "@/lib/wilayah-standar-server";
import {
  jadikanLokasiUtamaAgen,
  muatKonteksFormEsBalok,
  simpanMitraLengkapEsBalok,
  validasiKartuAgen,
  type MitraFormKonteksEsBalok,
  type MitraLengkapEsBalokInput,
} from "@/lib/queries/mitra-es-balok-lokasi";
import { tambahKompetitor, type Kompetitor } from "@/lib/queries/kompetitor";

type User = Session["user"];

// Holding akun (kompetitor dipisah per holding). "pmp" hanya jaring pengaman,
// sama dengan actions Mitra Es Kristal.
function holdingDari(user: { holdingKode?: string | null }): string {
  return user.holdingKode || "pmp";
}

/** Path halaman Mitra yang ikut berubah: logistik pmpersada/pmpakis = DB bersama. */
export function pathMitraTerdampak(kode: string, sumber: string): string[] {
  if (sumber === "logistik" && (kode === "pmpersada" || kode === "pmpakis")) return ["/pmpersada/mitra", "/pmpakis/mitra"];
  return [`/${kode}/mitra`];
}

export async function aksiSimpanMitraEsBalok(
  kode: string,
  user: User,
  sumber: unknown,
  agenId: string | null,
  agenDetailId: string | null,
  input: MitraLengkapEsBalokInput
): Promise<string> {
  const s = validasiKartuAgen(kode, sumber, agenId, agenDetailId);
  if (!agenId && agenDetailId) throw new AppError("ID alamat mitra tidak valid.");
  // Selalu lewat aksesIdentitasMitra (Direktur: peta izin kosong, tetap boleh).
  const akses = aksesIdentitasMitra(user);
  input = await petakanWilayahStandar(kode, s, input);
  return simpanMitraLengkapEsBalok(kode, s, agenId, agenDetailId, saringNikMasukan(input, akses.ubah), {
    userId: String(user.id),
    holdingKode: holdingDari(user),
    bolehUbahNik: akses.ubah,
  });
}

/**
 * Isian Wilayah "std:<Nama>" (kabupaten/kota baku dari dropdown) → WilayahID
 * ERP bernama sama, dibuat bila belum ada. Isian WilayahID biasa dibiarkan.
 * Dijalankan sebelum transaksi simpan: Wilayah baru yang sempat dibuat tetap
 * sah walau simpan mitra gagal (dipakai lagi pada simpan berikutnya).
 */
async function petakanWilayahStandar(
  kode: string,
  sumber: SumberAgen,
  input: MitraLengkapEsBalokInput
): Promise<MitraLengkapEsBalokInput> {
  const hasil = new Map<string, string>();
  async function peta<T extends { wilayah: string | null }>(a: T): Promise<T> {
    const nama = namaDariNilai(a.wilayah);
    if (nama == null) return a;
    const baku = cariWilayahStandar(nama);
    if (!baku) throw new AppError(`Wilayah "${nama}" bukan kabupaten/kota baku.`);
    let id = hasil.get(baku);
    if (!id) {
      id = await pastikanWilayahStandar(kode, sumber, baku);
      hasil.set(baku, id);
    }
    return { ...a, wilayah: id };
  }
  return {
    ...input,
    alamatMitra: await peta(input.alamatMitra),
    lokasiUtama: await peta(input.lokasiUtama),
    lokasiTambahan: await Promise.all((input.lokasiTambahan ?? []).map(peta)),
  };
}

export async function aksiJadikanLokasiUtamaEsBalok(
  kode: string,
  user: User,
  sumber: unknown,
  agenId: string,
  agenDetailId: string | null,
  lokasiPengirimanId: number
): Promise<{ wilayahLama: string | null; wilayahBaru: string | null }> {
  const s = validasiKartuAgen(kode, sumber, agenId, agenDetailId);
  if (!Number.isInteger(lokasiPengirimanId) || lokasiPengirimanId <= 0) throw new AppError("Lokasi pengiriman tidak valid.");
  return jadikanLokasiUtamaAgen(kode, s, agenId, lokasiPengirimanId, String(user.id), agenDetailId);
}

export async function aksiTambahKompetitorEsBalok(user: User, bisnis: unknown, nama: string): Promise<Kompetitor> {
  if (bisnis !== "es_balok") throw new AppError("Jenis bisnis tidak valid.");
  return tambahKompetitor(holdingDari(user), "es_balok", nama, String(user.id));
}

export async function aksiKonteksFormEsBalok(
  kode: string,
  user: User,
  sumber: unknown,
  agenId: string | null
): Promise<MitraFormKonteksEsBalok> {
  const s = validasiKartuAgen(kode, sumber, agenId);
  return muatKonteksFormEsBalok(kode, s, agenId, aksesIdentitasMitra(user), holdingDari(user));
}

export async function aksiMuatKartuEsBalok(
  kode: string,
  sumber: unknown,
  agenId: string,
  agenDetailId: string | null
): Promise<MitraCard | null> {
  const s = validasiKartuAgen(kode, sumber, agenId, agenDetailId);
  return getMitraCard(kode, s, agenId, agenDetailId);
}

export type AksiBatchMitra = "aktifkan" | "nonaktifkan" | "hapus";

export interface HasilBatchMitra {
  berhasil: number;
  gagal: { agenId: string; pesan: string }[];
  /** Sumber yang tersentuh — pemanggil menyegarkan path Mitra-nya. */
  sumber: SumberAgen[];
}

const MAKS_BATCH = 1000;

/**
 * Aksi batch Mitra (Aktifkan / Nonaktifkan / Hapus) — tiap Agen diproses
 * dengan aturan yang sama dengan tombol per mitra (setMitraSuspended /
 * deleteMitra = soft delete), satu per satu; yang gagal dilaporkan per
 * AgenID, sisanya tetap diproses. Kartu ganda Agen yang sama cukup sekali.
 */
export async function aksiBatchMitraEsBalok(
  kode: string,
  items: unknown,
  aksi: unknown
): Promise<HasilBatchMitra> {
  if (aksi !== "aktifkan" && aksi !== "nonaktifkan" && aksi !== "hapus") throw new AppError("Aksi tidak valid.");
  if (!Array.isArray(items) || items.length === 0) throw new AppError("Tidak ada mitra yang dipilih.");
  if (items.length > MAKS_BATCH) throw new AppError(`Maksimal ${MAKS_BATCH} mitra sekali proses.`);
  const unik = new Map<string, { sumber: SumberAgen; agenId: string }>();
  for (const it of items) {
    const { sumber, agenId } = (it ?? {}) as { sumber?: unknown; agenId?: unknown };
    const s = validasiKartuAgen(kode, sumber, agenId ?? null);
    if (typeof agenId !== "string") throw new AppError("ID mitra tidak valid.");
    unik.set(`${s}:${agenId}`, { sumber: s, agenId });
  }
  const hasil: HasilBatchMitra = { berhasil: 0, gagal: [], sumber: [] };
  const sumber = new Set<SumberAgen>();
  for (const { sumber: s, agenId } of unik.values()) {
    try {
      if (aksi === "hapus") await deleteMitra(kode, s, agenId);
      else await setMitraSuspended(kode, s, agenId, aksi === "aktifkan");
      hasil.berhasil++;
      sumber.add(s);
    } catch (err) {
      hasil.gagal.push({ agenId, pesan: err instanceof Error ? err.message : String(err) });
    }
  }
  hasil.sumber = [...sumber];
  return hasil;
}
