"use server";

import { revalidatePath } from "next/cache";
import {
  createPemesanan,
  reschedulePemesanan,
  deletePemesanan,
  updateSalesOrderTransDate,
  getSalesReturnDetail,
  cariPemesananByNomorDokumen,
  gabungkanPesananGanda,
  idKelompokGandaAktif,
  type SalesOrderListRow,
  type CreatePemesananInput,
  type CreatePemesananResult,
  type ReschedulePemesananInput,
  type SalesReturnDetail,
} from "@/lib/queries/pemesanan";
import {
  getCurrentAssignment,
  getArmadaKetersediaan,
  type CurrentAssignment,
  type ArmadaKetersediaan,
} from "@/lib/queries/pengiriman-jadwal";
import { getArmadaList, type ArmadaRow } from "@/lib/queries/armada";
import { getBusinessDateISO, resolveBusinessDateTimeWib } from "@/lib/business-date";
import { requireModuleAccess } from "@/lib/require-access";
import { createTakeAwayPemesanan, type CreateTakeAwayInput, type CreateTakeAwayResult } from "@/lib/queries/takeaway";
import {
  getEditableSalesOrderQty,
  updateSalesOrderDetailQty,
  updateSalesOrderBonusQty,
  type EditableSalesOrderQty,
  type KantongVariant,
} from "@/lib/queries/sales-order";
import { getMitraPiutangSummary, type MitraPiutangSummary } from "@/lib/queries/mitra-piutang";
import type { AturanBonus } from "@/lib/bonus-otomatis";
import {
  deleteAturanBonus,
  getAllAturanBonus,
  getAturanBonusByBpId,
  upsertAturanBonus,
  type UpsertBonusAturanInput,
} from "@/lib/queries/bonus-aturan";
import { periksaAturanBonus } from "@/lib/bonus-aturan-validasi";
import { AppError, runAction, type ActionResult } from "@/lib/action-result";
import {
  aturUrutanDrop,
  getBarisKelompokGanda,
  getPapanKendaraan,
  pindahkanPesanan,
  ubahDriverPengiriman,
  ubahQtyPesanan,
  type HasilPindah,
  type HasilUbahQty,
  type PapanKendaraan,
} from "@/lib/queries/papan-kendaraan";
import type { TujuanPindah } from "@/lib/papan-kendaraan-edit";
import { simpanBukanGanda } from "@/lib/queries/pemesanan-sumber";

// Dropdown "Pilih armada" di Buat Pemesanan: status armada sekarang + isi
// keberangkatan (batch) yang bentrok dengan jam pengiriman yang dipilih.
// jamJadwalISO dihitung di browser (resolveBusinessDateTime, zona WIB) —
// sama dengan yang dikirim checkArmadaConflictAction — bukan dihitung ulang
// di server yang berzona UTC.
export async function getArmadaKetersediaanAction(
  jamJadwalISO: string,
  candidateQty: number,
  excludeSalesOrderId?: string
): Promise<ArmadaKetersediaan[]> {
  await requireModuleAccess("pemesanan");
  const jamJadwal = new Date(jamJadwalISO);
  if (Number.isNaN(jamJadwal.getTime())) return [];
  const qty = Number.isFinite(candidateQty) && candidateQty > 0 ? candidateQty : 0;
  const armadaIds = (await getArmadaList()).map((a) => a.ArmadaID);
  return getArmadaKetersediaan(armadaIds, jamJadwal, qty, excludeSalesOrderId ? [excludeSalesOrderId] : []);
}

// Panel "Ketersediaan Armada": semua armada + status sekarang + isi batch.
// Tanggal operasional berjalan dilihat pada jam SEKARANG — juga tanggal yang
// sudah lewat, karena halaman yang dibiarkan terbuka melewati pergantian hari
// (14.00 WIB) masih mengirim tanggal lama. Tanggal mendatang pada 07.00 WIB.
// candidateQty 0 — hanya ingin tahu yang sudah terisi.
export async function getRingkasanArmadaAction(
  tanggal: string
): Promise<Array<{ armada: ArmadaRow; ketersediaan: ArmadaKetersediaan }>> {
  await requireModuleAccess("pemesanan");
  const tgl = String(tanggal);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl) || Number.isNaN(Date.parse(tgl))) return [];
  const armadaList = await getArmadaList();
  const mulai = tgl <= getBusinessDateISO() ? new Date() : resolveBusinessDateTimeWib(tgl, "07:00");
  const daftar = await getArmadaKetersediaan(
    armadaList.map((a) => a.ArmadaID),
    mulai,
    0
  );
  const perArmada = new Map(daftar.map((k) => [k.armadaId, k]));
  return armadaList.map((armada) => ({
    armada,
    ketersediaan: perArmada.get(armada.ArmadaID) ?? { armadaId: armada.ArmadaID, operasional: null, batch: null },
  }));
}

// Kotak pencarian: nomor dokumen berperiode (mis. MKE/SI/003449/2026-11/…)
// dicari di semua tanggal — lihat cariPemesananByNomorDokumen.
export async function cariPemesananDokumenAction(teks: string): Promise<ActionResult<SalesOrderListRow[]>> {
  await requireModuleAccess("pemesanan");
  return runAction(() => cariPemesananByNomorDokumen(String(teks).slice(0, 80)));
}

// Tampilan Kendaraan: pilihan tampilan disimpan di localStorage (tidak
// diketahui server), jadi datanya dimuat dari klien lewat action ini hanya
// saat tampilan Kendaraan aktif — Papan/Daftar tidak ikut melambat.
export async function getPapanKendaraanAction(businessDate: string): Promise<ActionResult<PapanKendaraan>> {
  await requireModuleAccess("pemesanan");
  return runAction(async () => {
    const tgl = String(businessDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl) || Number.isNaN(Date.parse(tgl))) throw new AppError("Tanggal tidak valid.");
    return getPapanKendaraan(tgl);
  });
}

// Edit langsung Papan Kendaraan. Input dari klien disaring bentuknya di
// sini; semua aturan (Draf saja, kapasitas memblokir, SO terkunci) diperiksa
// ulang di server (lib/queries/papan-kendaraan.ts).
function tujuanSah(t: unknown): TujuanPindah {
  if (t === "belum") return "belum";
  if (t && typeof t === "object") {
    const o = t as Record<string, unknown>;
    if (Number.isInteger(o.jadwalId)) return { jadwalId: o.jadwalId as number };
    if (
      Number.isInteger(o.armadaId) &&
      typeof o.jam === "string" &&
      !Number.isNaN(Date.parse(o.jam)) &&
      typeof o.tanggal === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(o.tanggal)
    ) {
      return { armadaId: o.armadaId as number, jam: o.jam, tanggal: o.tanggal };
    }
  }
  throw new AppError("Tujuan pemindahan tidak valid.");
}

function revalidatePemesananPengiriman() {
  revalidatePath("/mkesindo/pemesanan");
  revalidatePath("/mkesindo/delivery");
}

export async function pindahkanPesananAction(input: {
  salesOrderId: string;
  tujuan: { jadwalId: number } | { armadaId: number; jam: string; tanggal: string } | "belum";
}): Promise<ActionResult<HasilPindah>> {
  await requireModuleAccess("pemesanan");
  return runAction(async () => {
    try {
      const hasil = await pindahkanPesanan(String(input.salesOrderId), tujuanSah(input.tujuan));
      if (hasil.hasil === "dipindah") revalidatePemesananPengiriman();
      return hasil;
    } catch (err) {
      // Galat bisa terjadi setelah sebagian tulis (masuk tujuan/kompensasi).
      revalidatePemesananPengiriman();
      throw err;
    }
  });
}

export async function ubahQtyPesananAction(input: {
  salesOrderId: string;
  variant: KantongVariant;
  qty: number;
}): Promise<ActionResult<HasilUbahQty>> {
  await requireModuleAccess("pemesanan");
  return runAction(async () => {
    const hasil = await ubahQtyPesanan(String(input.salesOrderId), input.variant, Number(input.qty));
    if (hasil.hasil === "diubah") revalidatePemesananPengiriman();
    return hasil;
  });
}

export async function aturUrutanDropAction(jadwalId: number, urutanJadwalDetailIds: number[]): Promise<ActionResult<void>> {
  await requireModuleAccess("pemesanan");
  return runAction(async () => {
    if (!Number.isInteger(jadwalId)) throw new AppError("Pengiriman tidak valid.");
    if (!Array.isArray(urutanJadwalDetailIds) || !urutanJadwalDetailIds.every((id) => Number.isInteger(id))) {
      throw new AppError("Urutan drop tidak valid.");
    }
    try {
      await aturUrutanDrop(jadwalId, urutanJadwalDetailIds);
    } finally {
      // updateJadwalUrutan menulis per baris — bisa berhenti di tengah.
      revalidatePemesananPengiriman();
    }
  });
}

// Ganti driver pengiriman dari kartu Papan Kendaraan (sampai Selesai Muat).
// salesmanId null = tanpa driver.
export async function ubahDriverPengirimanAction(jadwalId: number, salesmanId: string | null): Promise<ActionResult<void>> {
  await requireModuleAccess("pemesanan");
  return runAction(async () => {
    if (!Number.isInteger(jadwalId)) throw new AppError("Pengiriman tidak valid.");
    if (salesmanId != null && (typeof salesmanId !== "string" || salesmanId.length === 0 || salesmanId.length > 16)) {
      throw new AppError("Driver tidak valid.");
    }
    await ubahDriverPengiriman(jadwalId, salesmanId);
    revalidatePemesananPengiriman();
  });
}

// Baris lengkap kelompok ganda untuk popup perbandingan dari Papan Kendaraan.
export async function getBarisGandaAction(kunci: string): Promise<ActionResult<SalesOrderListRow[]>> {
  await requireModuleAccess("pemesanan");
  return runAction(() => getBarisKelompokGanda(String(kunci).slice(0, 64)));
}

// Powers the mitra-info card in the "Buat Pemesanan" dialog — fetched
// on-demand once an operator picks a mitra, not with the initial page load
// (this dialog's mitra list can be long, and most selections never need it).
export async function getMitraPiutangSummaryAction(businessPartnerId: string): Promise<MitraPiutangSummary> {
  await requireModuleAccess("pemesanan");
  return getMitraPiutangSummary(businessPartnerId);
}

// Aturan bonus mitra untuk mengisi saran bonus di dialog "Buat Pemesanan" —
// null bila mitra belum punya aturan. Hanya saran: OO boleh mengubahnya.
export async function getAturanBonusMitraOoAction(
  businessPartnerId: string
): Promise<ActionResult<AturanBonus | null>> {
  await requireModuleAccess("pemesanan");
  return runAction(() => getAturanBonusByBpId(String(businessPartnerId)));
}

// Panel "Aturan Bonus" di halaman Pemesanan.
export async function getAllAturanBonusAction(): Promise<ActionResult<AturanBonus[]>> {
  await requireModuleAccess("pemesanan");
  return runAction(() => getAllAturanBonus());
}

export async function upsertAturanBonusAction(input: UpsertBonusAturanInput): Promise<ActionResult<void>> {
  await requireModuleAccess("pemesanan");
  return runAction(async () => {
    const hasil = periksaAturanBonus(input);
    if ("galat" in hasil) throw new AppError(hasil.galat);
    await upsertAturanBonus(hasil.aturan);
  });
}

export async function deleteAturanBonusAction(kunci: string): Promise<ActionResult<void>> {
  await requireModuleAccess("pemesanan");
  return runAction(() => deleteAturanBonus(String(kunci)));
}

export async function createPemesananAction(input: CreatePemesananInput): Promise<ActionResult<CreatePemesananResult>> {
  const session = await requireModuleAccess("pemesanan");
  return runAction(async () => {
    const result = await createPemesanan(input, String(session.user.id));
    revalidatePath("/mkesindo/pemesanan");
    revalidatePath("/mkesindo/delivery");
    return result;
  });
}

export async function deletePemesananAction(salesOrderId: string): Promise<ActionResult<void>> {
  await requireModuleAccess("pemesanan");
  return runAction(async () => {
    await deletePemesanan(salesOrderId);
    revalidatePath("/mkesindo/pemesanan");
    revalidatePath("/mkesindo/delivery");
  });
}

export async function createTakeAwayPemesananAction(input: CreateTakeAwayInput): Promise<ActionResult<CreateTakeAwayResult>> {
  const session = await requireModuleAccess("pemesanan");
  return runAction(async () => {
    const result = await createTakeAwayPemesanan(input, String(session.user.id));
    revalidatePath("/mkesindo/pemesanan");
    revalidatePath("/mkesindo/delivery");
    revalidatePath("/mkesindo/produksi-app");
    return result;
  });
}

export async function reschedulePemesananAction(input: ReschedulePemesananInput): Promise<ActionResult<{ jadwalId: number }>> {
  return runAction(async () => {
    const result = await reschedulePemesanan(input);
    revalidatePath("/mkesindo/pemesanan");
    revalidatePath("/mkesindo/delivery");
    return result;
  });
}

// Read-only — no revalidatePath needed, fetched on demand when the "Ubah
// Pemesanan" dialog opens.
export async function getCurrentAssignmentAction(salesOrderId: string): Promise<CurrentAssignment | null> {
  return getCurrentAssignment(salesOrderId);
}

export async function updateSalesOrderTransDateAction(salesOrderId: string, transDate: Date): Promise<ActionResult<void>> {
  return runAction(async () => {
    await updateSalesOrderTransDate(salesOrderId, transDate);
    revalidatePath("/mkesindo/pemesanan");
    revalidatePath("/mkesindo/delivery");
  });
}

// Read-only — no revalidatePath needed, fetched on demand when "Ubah
// Pemesanan" opens, same shape as getCurrentAssignmentAction above.
export async function getEditableSalesOrderQtyAction(salesOrderId: string): Promise<EditableSalesOrderQty> {
  return getEditableSalesOrderQty(salesOrderId);
}

export async function updateSalesOrderQtyAction(
  salesOrderId: string,
  variant: KantongVariant,
  newQty: number
): Promise<ActionResult<void>> {
  return runAction(async () => {
    await updateSalesOrderDetailQty(salesOrderId, variant, newQty);
    revalidatePath("/mkesindo/pemesanan");
    revalidatePath("/mkesindo/delivery");
  });
}

export async function updateSalesOrderBonusQtyAction(
  salesOrderId: string,
  variant: KantongVariant,
  newQty: number
): Promise<ActionResult<void>> {
  return runAction(async () => {
    await updateSalesOrderBonusQty(salesOrderId, variant, newQty);
    revalidatePath("/mkesindo/pemesanan");
    revalidatePath("/mkesindo/delivery");
  });
}

// Id SO yang dilihat pengguna di popup ganda (bentuk saja; isinya dicocokkan
// dengan kelompok di DB oleh server).
function daftarIdDilihat(ids: unknown): string[] {
  if (!Array.isArray(ids) || ids.length > 400 || !ids.every((x) => typeof x === "string")) {
    throw new AppError("Daftar pesanan tidak valid.");
  }
  return ids as string[];
}

// Peringatan Ganda — kelompok selalu dimuat ulang dari DB di server
// (gabungkanPesananGanda/idKelompokGandaAktif), id dari klien tidak dipercaya.
// Hasil: peringatan kapasitas (warn-only) bila draf pengiriman tujuan kini
// melebihi kapasitas armada.
export async function gabungkanPesananAction(input: {
  kunci: string;
  tujuanSalesOrderId: string;
  salesOrderIds: string[];
}): Promise<ActionResult<{ peringatan: string | null }>> {
  await requireModuleAccess("pemesanan");
  return runAction(async () => {
    const { peringatan } = await gabungkanPesananGanda(
      String(input.kunci),
      String(input.tujuanSalesOrderId),
      daftarIdDilihat(input.salesOrderIds)
    );
    revalidatePath("/mkesindo/pemesanan");
    revalidatePath("/mkesindo/delivery");
    return { peringatan };
  });
}

export async function hapusPesananGandaAction(salesOrderId: string): Promise<ActionResult<void>> {
  await requireModuleAccess("pemesanan");
  return runAction(async () => {
    // deletePemesanan sendiri menolak SO ber-DO / TakeAway yang sedang dimuat.
    await deletePemesanan(String(salesOrderId));
    revalidatePath("/mkesindo/pemesanan");
    revalidatePath("/mkesindo/delivery");
  });
}

export async function abaikanGandaAction(kunci: string, salesOrderIds: string[]): Promise<ActionResult<void>> {
  const session = await requireModuleAccess("pemesanan");
  return runAction(async () => {
    const ids = await idKelompokGandaAktif(String(kunci), daftarIdDilihat(salesOrderIds));
    await simpanBukanGanda(String(kunci), ids, String(session.user.id));
    revalidatePath("/mkesindo/pemesanan");
  });
}

// Read-only — no revalidatePath needed, fetched on demand when "Lihat SR"
// opens, same shape as getCurrentAssignmentAction above.
export async function getSalesReturnDetailAction(salesReturnId: string): Promise<SalesReturnDetail | null> {
  return getSalesReturnDetail(salesReturnId);
}
