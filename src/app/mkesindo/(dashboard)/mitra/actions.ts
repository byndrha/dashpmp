"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import {
  updateMitraCapacity,
  deleteMitra,
  setMitraSuspended,
  getMitraDetail,
  getTermOfPaymentOptions,
  getPriceLevelOptions,
  type MitraRow,
  type TermOfPaymentOption,
  type PriceLevelOption,
} from "@/lib/queries/mitra";
import { getMitraLocation } from "@/lib/queries/mitra-location";
import {
  ajukanPerubahanTitik,
  getPengajuanMitra,
  setujuiPengajuan,
  tolakPengajuan,
  kembalikanPengajuan,
  hitungPengajuanMenunggu,
  type PengajuanTitikRow,
} from "@/lib/queries/mitra-titik-pengajuan";
import { setMitraCadangan } from "@/lib/queries/mitra-cadangan";
import { jadikanLokasiUtama } from "@/lib/queries/mitra-lokasi-pengiriman";
import { simpanMitraLengkap, type MitraLengkapInput } from "@/lib/queries/mitra-lengkap";
import { getIdentitasMitra, type IdentitasMitra } from "@/lib/queries/mitra-identitas";
import {
  getKompetitorMitraMap,
  listKompetitor,
  tambahKompetitor,
  type BisnisKompetitor,
  type Kompetitor,
} from "@/lib/queries/kompetitor";
import { aksesIdentitasMitra, canView } from "@/lib/permissions";
import { currentEskristalKode } from "@/lib/tenant-request";
import { saringNikMasukan, type MitraAlamatForm } from "@/lib/mitra-lokasi";
import { mitraKeAlamatForm } from "@/lib/mitra-form";
import {
  getMarketingUsers,
  getDriverUserOptions,
  setMitraPemilik,
  getMitraOptions,
  type MarketingUserOption,
  type MitraOption,
} from "@/lib/queries/marketing-wilayah";
import { WILAYAH_MANAGER_ROLE_IDS } from "@/lib/roles";
import { canAccessAllPT } from "@/lib/require-access";
import { getRiwayatTitik, type RiwayatTitikRow } from "@/lib/queries/mitra-titik-log";
import { getStatusTitikMitra } from "@/lib/queries/status-titik-mitra";
import type { StatusTitik } from "@/lib/titik-mitra";
import { AppError, runAction, type ActionResult } from "@/lib/action-result";

// Same role gate as Cakupan Wilayah's own requireWilayahManager
// (pemasaran/actions.ts) — Supervisor/Accounting/Manager/Super Admin —
// kept as its own local copy rather than a shared export since the two
// call sites were requested independently and shouldn't be forced to
// change together.
async function requireWilayahManager() {
  const session = await auth();
  const user = session?.user;
  if (!user) throw new AppError("Unauthorized");
  if (!canAccessAllPT(user) && !WILAYAH_MANAGER_ROLE_IDS.includes(user.roleId)) {
    throw new AppError("Tidak punya izin mengubah Pemilik mitra.");
  }
  return user;
}

async function requireUser() {
  const session = await auth();
  const user = session?.user;
  if (!user?.id) throw new AppError("Unauthorized");
  return user;
}

// Holding akun (kompetitor dipisah per holding). Diisi session() di
// auth.config.ts; "pmp" hanya jaring pengaman.
function holdingDari(user: { holdingKode?: string | null }): string {
  return user.holdingKode || "pmp";
}

function kunciEsKristal(perusahaanKode: string, partnerId: string) {
  return { perusahaanKode, sumber: "utama" as const, partnerId };
}

// Satu-satunya jalur simpan form Mitra (tambah & edit) sejak form identitas +
// lokasi pengiriman ganda. NIK hanya diteruskan bila sesi punya hak ubah —
// selain itu nik dibuang di sini, apa pun yang dikirim client.
export async function simpanMitraLengkapAction(id: string | null, input: MitraLengkapInput): Promise<ActionResult<string>> {
  return runAction(async () => {
    const user = await requireUser();
    const akses = aksesIdentitasMitra(user);
    const bpId = await simpanMitraLengkap(id, saringNikMasukan(input, akses.ubah), {
      userId: user.id,
      perusahaanKode: await currentEskristalKode(),
      holdingKode: holdingDari(user),
      bolehUbahNik: akses.ubah,
    });
    revalidatePath("/mkesindo/mitra");
    return bpId;
  });
}

export async function jadikanLokasiUtamaAction(
  bpId: string,
  lokasiPengirimanId: number
): Promise<ActionResult<{ wilayahLama: string | null; wilayahBaru: string | null }>> {
  return runAction(async () => {
    const user = await requireUser();
    const hasil = await jadikanLokasiUtama(bpId, lokasiPengirimanId, user.id);
    revalidatePath("/mkesindo/mitra");
    revalidatePath("/mkesindo/pengiriman");
    return hasil;
  });
}

export async function tambahKompetitorAction(bisnis: BisnisKompetitor, nama: string): Promise<ActionResult<Kompetitor>> {
  return runAction(async () => {
    const user = await requireUser();
    if (bisnis !== "es_kristal" && bisnis !== "es_balok") throw new AppError("Jenis bisnis tidak valid.");
    return tambahKompetitor(holdingDari(user), bisnis, nama, user.id);
  });
}

// Tanpa izin lihat: NIK & info berkas tidak pernah di-SELECT (lihat
// getIdentitasMitra), jadi tidak ikut ke respons action.
export async function getIdentitasMitraAction(bpId: string): Promise<ActionResult<IdentitasMitra>> {
  return runAction(async () => {
    const user = await requireUser();
    const akses = aksesIdentitasMitra(user);
    return getIdentitasMitra(kunciEsKristal(await currentEskristalKode(), bpId), akses.lihat);
  });
}

export interface MitraFormKonteks {
  akses: { lihat: boolean; ubah: boolean };
  perusahaanKode: string; // untuk rute berkas /api/mitra-berkas
  kompetitorOpsi: Kompetitor[];
  kompetitorDipilih: number[];
  identitas: IdentitasMitra | null; // null untuk mitra baru
  // Isian alamat/lokasi SEGAR dari DB (hanya bila diminta & mitra lama) —
  // form edit dibangun dari sini, bukan dari MitraRow props halaman yang
  // bisa sudah berjam-jam.
  alamat: MitraAlamatForm | null;
}

// Semua yang dibutuhkan form/detail Mitra di luar MitraRow, satu round-trip,
// dimuat saat dialog dibuka (tidak lewat props halaman — NIK tidak boleh
// ikut payload RSC). `denganAlamat` → ikut muat isian alamat segar (form edit).
export async function getMitraFormKonteksAction(
  bpId: string | null,
  denganAlamat = false
): Promise<ActionResult<MitraFormKonteks>> {
  return runAction(async () => {
    const user = await requireUser();
    const akses = aksesIdentitasMitra(user);
    const perusahaanKode = await currentEskristalKode();
    const [kompetitorOpsi, kompetitorMap, identitas, detail] = await Promise.all([
      listKompetitor(holdingDari(user), "es_kristal"),
      bpId ? getKompetitorMitraMap(perusahaanKode, "utama") : Promise.resolve(new Map<string, Kompetitor[]>()),
      bpId ? getIdentitasMitra(kunciEsKristal(perusahaanKode, bpId), akses.lihat) : Promise.resolve(null),
      bpId && denganAlamat ? getMitraDetail(bpId) : Promise.resolve(null),
    ]);
    if (bpId && denganAlamat && !detail) throw new AppError("Mitra tidak ditemukan atau sudah dihapus.");
    return {
      akses,
      perusahaanKode,
      kompetitorOpsi,
      kompetitorDipilih: bpId ? (kompetitorMap.get(bpId) ?? []).map((x) => x.id) : [],
      identitas,
      alamat: detail ? mitraKeAlamatForm(detail) : null,
    };
  });
}

export async function updateMitraCapacityAction(id: string, capacity: number | null): Promise<ActionResult<void>> {
  return runAction(async () => {
    await updateMitraCapacity(id, capacity);
    revalidatePath("/mkesindo/mitra");
    revalidatePath("/mkesindo/transaksi");
  });
}

export async function deleteMitraAction(id: string): Promise<ActionResult<void>> {
  return runAction(async () => {
    await deleteMitra(id);
    revalidatePath("/mkesindo/mitra");
  });
}

export async function setMitraSuspendedAction(id: string, suspended: boolean): Promise<ActionResult<void>> {
  return runAction(async () => {
    await setMitraSuspended(id, suspended);
    revalidatePath("/mkesindo/mitra");
    revalidatePath("/mkesindo/pemesanan");
  });
}

// Checklist "Mitra Cadangan" di form Edit Mitra — langsung diterapkan.
// Tandai = pin & lokasi pengiriman dihapus (pin lama disimpan untuk
// pemulihan); lepas = pin lama dipulihkan bila belum ada pin baru.
export async function setMitraCadanganAction(id: string, cadangan: boolean): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) throw new AppError("Unauthorized");
    await setMitraCadangan(id, cadangan, Number(userId));
    revalidatePath("/mkesindo/mitra");
    revalidatePath("/mkesindo/delivery");
  });
}

export async function setMitraLocationAction(input: {
  businessPartnerId: string;
  latitude: number;
  longitude: number;
  alamat: string | null;
}): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) throw new AppError("Unauthorized");

    const lama = await getMitraLocation(input.businessPartnerId);
    await ajukanPerubahanTitik({
      businessPartnerId: input.businessPartnerId,
      lokasiPengirimanId: null,
      latLama: lama ? Number(lama.Latitude) : null,
      lngLama: lama ? Number(lama.Longitude) : null,
      latBaru: input.latitude,
      lngBaru: input.longitude,
      sumber: "MITRA_FORM",
      olehAkunId: userId,
    });
    revalidatePath("/mkesindo/mitra");
  });
}

// Read-only, fetched on demand (e.g. clicking a mitra name in Kinerja
// Marketing) — same isAuthenticated-only baseline as the rest of this
// already-gated mkesindo route tree, no extra role check needed.
export async function getMitraDetailAction(businessPartnerId: string): Promise<ActionResult<MitraRow | null>> {
  return runAction(async () => {
    const session = await auth();
    if (!session?.user?.id) throw new AppError("Unauthorized");

    return getMitraDetail(businessPartnerId);
  });
}

// Lightweight mitra picker list (BusinessPartnerID/Name/Wilayah only, active
// mitra only) for MitraSelect — fetched on demand here rather than plumbed
// through page props, since callers like JualUlangReturDialog
// (jual-ulang-retur-dialog.tsx, Papan Pengiriman's "Jual Ulang Retur" jalur
// LUAR_RUTE picker) sit several component layers below a page that doesn't
// otherwise fetch a mitra list. Same getMitraOptions() query Cakupan Wilayah
// already uses for its own mitra search.
export async function getMitraOptionsAction(): Promise<ActionResult<MitraOption[]>> {
  return runAction(async () => {
    const session = await auth();
    if (!session?.user?.id) throw new AppError("Unauthorized");

    return getMitraOptions();
  });
}

// Bundled in one round-trip for MitraEditDialog (mitra-edit-dialog.tsx) —
// both are needed to render MitraFormDialog's Harga/Tenggat Bayar selects,
// same two queries MitraPage already fetches server-side for MitraList's
// own inline edit flow.
export async function getMitraEditOptionsAction(): Promise<
  ActionResult<{ termOptions: TermOfPaymentOption[]; priceLevels: PriceLevelOption[] }>
> {
  return runAction(async () => {
    const session = await auth();
    if (!session?.user?.id) throw new AppError("Unauthorized");

    const [termOptions, priceLevels] = await Promise.all([getTermOfPaymentOptions(), getPriceLevelOptions()]);
    return { termOptions, priceLevels };
  });
}

// Gated the same as setMitraPemilikAction below — no point handing out the
// Marketing/Driver picker list to a session that isn't allowed to act on it.
export async function getMitraPemilikOptionsAction(): Promise<
  ActionResult<{ marketing: MarketingUserOption[]; driver: MarketingUserOption[] }>
> {
  return runAction(async () => {
    await requireWilayahManager();
    const [marketing, driver] = await Promise.all([getMarketingUsers(), getDriverUserOptions()]);
    return { marketing, driver };
  });
}

// ownerAkunId is a Postgres akun.id (either a Marketing or a Driver
// account) — null clears the override, reverting this Mitra to whatever
// Wilayah/Kecamatan coverage or cross-wilayah proposal would otherwise
// resolve it to.
export async function setMitraPemilikAction(businessPartnerId: string, ownerAkunId: string | null): Promise<ActionResult<void>> {
  return runAction(async () => {
    const user = await requireWilayahManager();
    await setMitraPemilik(businessPartnerId, ownerAkunId, user.id);
    revalidatePath("/mkesindo/mitra");
    revalidatePath("/mkesindo/pemasaran");
    revalidatePath("/mkesindo/transaksi");
  });
}

// Hak lihat modul Mitra TANPA redirect — MitraFormDialog juga dibuka dari
// Transaksi (mitra-do-panel), jadi sesi tanpa modul Mitra cukup ditolak
// dengan pesan, bukan dipindah halaman dari form yang sedang terbuka.
async function requireLihatMitra() {
  const user = await requireUser();
  if (!canAccessAllPT(user) && !canView(user.permissions, "mitra")) {
    throw new AppError("Tidak punya akses ke modul Mitra.");
  }
  return user;
}

// Status titik utama untuk daftar Mitra (dimuat klien setelah daftar tampil
// agar halaman tidak menunggu) — satu kueri agregat untuk semua id.
export async function getStatusTitikMitraAction(bpIds: string[]): Promise<ActionResult<Record<string, StatusTitik>>> {
  return runAction(async () => {
    await requireLihatMitra();
    if (!Array.isArray(bpIds) || bpIds.length > 5000) throw new AppError("Daftar mitra tidak valid.");
    const ids = bpIds.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 16);
    return Object.fromEntries(await getStatusTitikMitra(ids));
  });
}

// Riwayat Titik di form Edit Mitra.
export async function getRiwayatTitikAction(bpId: string): Promise<ActionResult<RiwayatTitikRow[]>> {
  return runAction(async () => {
    await requireLihatMitra();
    if (!bpId) throw new AppError("Mitra tidak ditemukan.");
    return getRiwayatTitik(bpId);
  });
}

// --- Pengajuan Perubahan Titik ---

export async function getPengajuanMitraAction(bpId: string): Promise<ActionResult<PengajuanTitikRow[]>> {
  return runAction(async () => {
    await requireLihatMitra();
    if (!bpId) throw new AppError("Mitra tidak ditemukan.");
    return getPengajuanMitra(bpId);
  });
}

async function requirePengajuanManager() {
  const session = await auth();
  const user = session?.user;
  if (!user) throw new AppError("Unauthorized");
  if (!canAccessAllPT(user) && !WILAYAH_MANAGER_ROLE_IDS.includes(user.roleId)) {
    throw new AppError("Anda tidak memiliki akses untuk menyetujui/menolak pengajuan.");
  }
  return user;
}

export async function setujuiPengajuanAction(pengajuanId: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    const user = await requirePengajuanManager();
    await setujuiPengajuan(pengajuanId, user.id);
    revalidatePath("/mkesindo/mitra");
    revalidatePath("/mkesindo/delivery");
  });
}

export async function tolakPengajuanAction(pengajuanId: number, catatan?: string): Promise<ActionResult<void>> {
  return runAction(async () => {
    const user = await requirePengajuanManager();
    await tolakPengajuan(pengajuanId, user.id, catatan);
    revalidatePath("/mkesindo/mitra");
    revalidatePath("/mkesindo/delivery");
  });
}

export async function kembalikanPengajuanAction(pengajuanId: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    const user = await requirePengajuanManager();
    await kembalikanPengajuan(pengajuanId, user.id);
    revalidatePath("/mkesindo/mitra");
    revalidatePath("/mkesindo/delivery");
  });
}

export async function hitungPengajuanMenungguAction(bpIds: string[]): Promise<ActionResult<Record<string, number>>> {
  return runAction(async () => {
    await requireLihatMitra();
    if (!Array.isArray(bpIds) || bpIds.length > 5000) throw new AppError("Daftar mitra tidak valid.");
    const ids = bpIds.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 16);
    return Object.fromEntries(await hitungPengajuanMenunggu(ids));
  });
}
