"use server";

import { requireMarketing } from "@/lib/require-access";
import { hitungBonus, type AturanBonus } from "@/lib/bonus-otomatis";
import { getAturanBonusByBpId } from "@/lib/queries/bonus-aturan";
import { getVisitLogStatusForMarketing } from "@/lib/queries/marketing-visit-log-status";
import { getSalesDayComparisonForMarketing } from "@/lib/queries/sales-overview-marketing";
import { getMarketingVisitLogForDate, type MarketingVisitLogEntry } from "@/lib/queries/marketing-visit-log";
import {
  getMarketingPerformance,
  type MarketingPerformanceData,
  type MarketingScopeAllMitra,
} from "@/lib/queries/marketing-performance";
import { getPemasaranWilayahDelivery, type PemasaranWilayahDeliveryRow } from "@/lib/queries/pemasaran-wilayah-delivery";
import {
  getPengajuanList,
  createPengajuan,
  createPengajuanDariKunjungan,
  type PengajuanRow,
  type PengajuanInput,
} from "@/lib/queries/mitra-pengajuan";
import {
  getMitraList,
  getMitraDetail,
  getPriceLevelOptions,
  type MitraRow,
  type PriceLevelOption,
} from "@/lib/queries/mitra";
import { getMitraLocation } from "@/lib/queries/mitra-location";
import { ajukanPerubahanTitik, adaPengajuanMenungguDariAkun } from "@/lib/queries/mitra-titik-pengajuan";
import { getSemuaPinMitra } from "@/lib/queries/mitra-lokasi-pengiriman";
import { simpanMitraLengkap, type MitraLengkapInput } from "@/lib/queries/mitra-lengkap";
import { getIdentitasMitra, type IdentitasMitra } from "@/lib/queries/mitra-identitas";
import {
  getKompetitorIdsMitra,
  listKompetitor,
  tambahKompetitor,
  type BisnisKompetitor,
  type Kompetitor,
} from "@/lib/queries/kompetitor";
import { aksesIdentitasMitra } from "@/lib/permissions";
import { currentEskristalKode } from "@/lib/tenant-request";
import { pinTerdekat } from "@/lib/pin-mitra";
import { AKURASI_MAKS_M, RADIUS_TIBA_M, gpsCukupAkurat, perluSlideDrop } from "@/lib/titik-mitra";
import { getRiwayatTitik, type RiwayatTitikRow } from "@/lib/queries/mitra-titik-log";
import { getStatusTitikMitra } from "@/lib/queries/status-titik-mitra";
import type { StatusTitik } from "@/lib/titik-mitra";
import { getTopMitraPiutang, type TopMitraPiutangRow } from "@/lib/queries/top-mitra-piutang";
import { setMitraNote } from "@/lib/queries/collection-priority";
import type { SalesDayComparisonResult } from "@/lib/queries/sales-overview";
import { AppError, runAction, type ActionResult } from "@/lib/action-result";
import { getMarketingPerformanceTrend, type MarketingPerformanceTrendData } from "@/lib/queries/marketing-performance-trend";
import { getPangsaPasarTrend, type PangsaPasarTrendData } from "@/lib/queries/pangsa-pasar-trend";
import {
  saveVerifiedKunjungan,
  updateVisitLogSalesOrderId,
  updateVisitLogRingkasan,
  getVisitLogHistoryForMitra,
  getLatestVisitLogSnippets,
  getKunjunganHariIni,
  type KunjunganHariIniRow,
} from "@/lib/queries/marketing-visit-log";
import {
  periksaHasilKunjungan,
  periksaPesanan,
  simpanKunjunganDanPesanan,
  type HasilKunjunganInput,
  type PesananKunjungan,
} from "@/lib/kunjungan-terstruktur";
import { getAkunNamaMap } from "@/lib/queries/akun";
import { tambahLogPenawaran } from "@/lib/queries/mitra-contact-log";
import type { ContactType } from "@/lib/saluran-follow-up";
import { getBusinessDateISO, resolveBusinessDateTimeWib, shiftDateISO } from "@/lib/business-date";
import {
  createSalesOrderManual,
  softDeleteSalesOrder,
  KANTONG_VARIANTS,
  type KantongVariant,
} from "@/lib/queries/sales-order";
import { deletePemesanan, getSalesOrderList } from "@/lib/queries/pemesanan";
import { getCurrentAssignment } from "@/lib/queries/pengiriman-jadwal";
import { catatSumberSo, getSoSumberMilikAkun, getSumberSo } from "@/lib/queries/pemesanan-sumber";
import { getPool } from "@/lib/db";
import { getStokEsRingkasan, type StokEsRingkasan } from "@/lib/queries/stok-es-ringkasan";
import { revalidatePath } from "next/cache";

function ownMitra(all: MitraRow[], marketingName: string): MitraRow[] {
  return all.filter((m) => m.MarketingNama === marketingName);
}

// Holding akun (master kompetitor dipisah per holding); "pmp" hanya jaring
// pengaman untuk token lama — sama dengan mitra/actions.ts dashboard.
function holdingDari(user: { holdingKode?: string | null }): string {
  return user.holdingKode || "pmp";
}

export type TopMitraPiutangRowWithKunjungan = TopMitraPiutangRow & {
  LatestKunjunganText: string | null;
  LatestKunjunganDate: string | null;
};

export async function getBerandaDataAction(): Promise<
  ActionResult<{ sales: SalesDayComparisonResult; topPiutang: TopMitraPiutangRowWithKunjungan[] }>
> {
  return runAction(async () => {
    const session = await requireMarketing();
    const marketingName = session.user.name ?? session.user.username;
    const [sales, allPiutang, ownMitraList] = await Promise.all([
      getSalesDayComparisonForMarketing(session.user.id),
      getTopMitraPiutang(),
      getMitraList(),
    ]);
    const ownIds = new Set(ownMitra(ownMitraList, marketingName).map((m) => m.BusinessPartnerID));
    const ownPiutang = allPiutang.filter((r) => ownIds.has(r.BusinessPartnerID));
    const snippets = await getLatestVisitLogSnippets(ownPiutang.map((r) => r.BusinessPartnerID));
    const topPiutang: TopMitraPiutangRowWithKunjungan[] = ownPiutang.map((r) => {
      const snippet = snippets.get(r.BusinessPartnerID);
      return { ...r, LatestKunjunganText: snippet?.hasilKunjungan ?? null, LatestKunjunganDate: snippet?.logDate ?? null };
    });
    return { sales, topPiutang };
  });
}

// Adds Harga (Rupiah, resolved from PriceLevel) onto each roster row —
// resolved server-side here (one hargaByLevel lookup) rather than threading
// PriceLevelOption[] through every RosterCard on the client.
export type MarketingScopeAllMitraWithHarga = MarketingScopeAllMitra & { Harga: number | null };

export type KinerjaMarketingData = Omit<MarketingPerformanceData, "allMitraByMarketing"> & {
  allMitraByMarketing: Record<string, MarketingScopeAllMitraWithHarga[]>;
};

export async function getKinerjaMarketingAction(): Promise<ActionResult<KinerjaMarketingData>> {
  return runAction(async () => {
    const session = await requireMarketing();
    const [data, priceLevels] = await Promise.all([getMarketingPerformance(), getPriceLevelOptions()]);
    const priceByLevel = new Map(priceLevels.map((p) => [p.Level, p.Price]));
    // data.mitraDailyQty and data.allMitraByMarketing cover every marketing's
    // resolved mitra, not just the caller's — must be narrowed to the
    // caller's own roster before leaving this action, same as cells below.
    const ownMitraRoster: MarketingScopeAllMitraWithHarga[] = (data.allMitraByMarketing[session.user.id] ?? []).map((m) => ({
      ...m,
      Harga: m.PriceLevel != null ? (priceByLevel.get(m.PriceLevel) ?? null) : null,
    }));
    const mitraDailyQty: Record<string, number[]> = {};
    const mitraTerverifikasiByDay: Record<string, boolean[]> = {};
    for (const m of ownMitraRoster) {
      const qty = data.mitraDailyQty[m.BusinessPartnerID];
      if (qty) mitraDailyQty[m.BusinessPartnerID] = qty;
      const terverifikasi = data.mitraTerverifikasiByDay[m.BusinessPartnerID];
      if (terverifikasi) mitraTerverifikasiByDay[m.BusinessPartnerID] = terverifikasi;
    }
    return {
      ...data,
      cells: data.cells.filter((c) => c.MarketingUserID === session.user.id),
      allMitraByMarketing: { [session.user.id]: ownMitraRoster },
      mitraDailyQty,
      mitraTerverifikasiByDay,
    };
  });
}

export async function getKinerjaMarketingTrendAction(
  monthsBack: 3 | 12
): Promise<ActionResult<{ performance: MarketingPerformanceTrendData; pangsaPasar: PangsaPasarTrendData }>> {
  return runAction(async () => {
    const session = await requireMarketing();
    const performanceFull = await getMarketingPerformanceTrend(monthsBack);
    const pangsaPasarFull = await getPangsaPasarTrend(monthsBack, performanceFull);
    // Mobile never shows the combined/company-wide view — only the caller's
    // own row, same cross-marketing isolation rule as getKinerjaMarketingAction.
    return {
      performance: { ...performanceFull, rows: performanceFull.rows.filter((r) => r.MarketingUserID === session.user.id) },
      pangsaPasar: { ...pangsaPasarFull, rows: pangsaPasarFull.rows.filter((r) => r.MarketingUserID === session.user.id) },
    };
  });
}

export async function getVisitLogDetailAction(
  businessPartnerId: string,
  dateISO: string
): Promise<ActionResult<MarketingVisitLogEntry | null>> {
  return runAction(async () => {
    const session = await requireMarketing();
    // Same roster resolution getVisitLogStatusAction already uses — reused
    // here so a marketing rep can't read a colleague's visit-log note by
    // passing a businessPartnerId outside their own resolved coverage.
    const roster = await getVisitLogStatusForMarketing(session.user.id, dateISO);
    if (!roster.some((r) => r.BusinessPartnerID === businessPartnerId)) {
      throw new AppError("Anda tidak memiliki akses ke mitra ini.");
    }
    return getMarketingVisitLogForDate(businessPartnerId, dateISO);
  });
}

export async function getWilayahDeliveryAction(): Promise<ActionResult<PemasaranWilayahDeliveryRow[]>> {
  return runAction(async () => {
    await requireMarketing();
    return getPemasaranWilayahDelivery();
  });
}

export async function getPengajuanListAction(): Promise<ActionResult<PengajuanRow[]>> {
  return runAction(async () => {
    const session = await requireMarketing();
    const all = await getPengajuanList();
    return all.filter((r) => r.MarketingUserID === session.user.id);
  });
}

export async function createPengajuanAction(input: PengajuanInput): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireMarketing();
    await createPengajuan(input, session.user.id, { holdingKode: holdingDari(session.user) });
  });
}

export async function getPriceLevelOptionsAction(): Promise<ActionResult<PriceLevelOption[]>> {
  return runAction(async () => {
    await requireMarketing();
    return getPriceLevelOptions();
  });
}

export async function getMitraListAction(): Promise<ActionResult<MitraRow[]>> {
  return runAction(async () => {
    const session = await requireMarketing();
    const all = await getMitraList();
    return ownMitra(all, session.user.name ?? session.user.username);
  });
}

export async function getMitraDetailAction(businessPartnerId: string): Promise<ActionResult<MitraRow | null>> {
  return runAction(async () => {
    await requireMarketing();
    return getMitraDetail(businessPartnerId);
  });
}

export interface MitraKonteksPemasaran {
  // Hak NIK sesi ini (aksesIdentitasMitra). Aplikasi Pemasaran tidak pernah
  // MENGUBAH NIK; `lihat` hanya menentukan NIK tampil atau "Tersembunyi".
  akses: { lihat: boolean; ubah: boolean };
  identitas: IdentitasMitra;
  kompetitorOpsi: Kompetitor[];
  kompetitorDipilih: Kompetitor[];
}

// Identitas (NIK hanya bila boleh lihat — getIdentitasMitra tidak men-SELECT
// kolom sensitif tanpa izin) + kompetitor mitra, untuk detail & edit mitra.
export async function getMitraKonteksPemasaranAction(businessPartnerId: string): Promise<ActionResult<MitraKonteksPemasaran>> {
  return runAction(async () => {
    const session = await requireMarketing();
    const akses = aksesIdentitasMitra(session.user);
    const perusahaanKode = await currentEskristalKode();
    const kunci = { perusahaanKode, sumber: "utama" as const, partnerId: businessPartnerId };
    const [identitas, kompetitorOpsi, idsDipilih] = await Promise.all([
      getIdentitasMitra(kunci, akses.lihat),
      listKompetitor(holdingDari(session.user), "es_kristal"),
      getKompetitorIdsMitra(kunci),
    ]);
    const dipilih = new Set(idsDipilih);
    return { akses, identitas, kompetitorOpsi, kompetitorDipilih: kompetitorOpsi.filter((k) => dipilih.has(k.id)) };
  });
}

// Edit mitra dari Aplikasi Pemasaran — inti simpan yang sama dengan form
// Mitra dashboard (simpanMitraLengkap: kolom ERP = lokasi utama, alamat
// mitra, lokasi tambahan, penanggung jawab, kompetitor). NIK TIDAK PERNAH
// diubah dari sini: field `nik` dibuang apa pun isinya, bolehUbahNik=false.
// Hanya untuk mitra yang sudah ada (pemasaran-app tidak membuat mitra
// langsung; mitra baru lewat pengajuan).
export async function simpanMitraPemasaranAction(
  businessPartnerId: string,
  input: Omit<MitraLengkapInput, "nik">
): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireMarketing();
    if (!businessPartnerId) throw new AppError("Mitra tidak ditemukan.");
    const tanpaNik: MitraLengkapInput = { ...input };
    delete tanpaNik.nik;
    await simpanMitraLengkap(businessPartnerId, tanpaNik, {
      userId: session.user.id,
      perusahaanKode: await currentEskristalKode(),
      holdingKode: holdingDari(session.user),
      bolehUbahNik: false,
    });
    revalidatePath(`/mkesindo/pemasaran-app/mitra/${businessPartnerId}`);
    revalidatePath("/mkesindo/mitra");
  });
}

// Opsi KompetitorPicker untuk form pengajuan (master es_kristal holding ini).
export async function getKompetitorOpsiAction(): Promise<ActionResult<Kompetitor[]>> {
  return runAction(async () => {
    const session = await requireMarketing();
    return listKompetitor(holdingDari(session.user), "es_kristal");
  });
}

// [+] di KompetitorPicker — menambah nama baru ke master es_kristal holding ini.
export async function tambahKompetitorAction(bisnis: BisnisKompetitor, nama: string): Promise<ActionResult<Kompetitor>> {
  return runAction(async () => {
    const session = await requireMarketing();
    if (bisnis !== "es_kristal") throw new AppError("Jenis bisnis tidak valid.");
    return tambahKompetitor(holdingDari(session.user), "es_kristal", nama, session.user.id);
  });
}

// Koordinat dari client: finit & dalam rentang, bukan 0,0 (GPS belum dapat fix).
function validasiKoordinat(latitude: number, longitude: number): void {
  if (
    typeof latitude !== "number" ||
    typeof longitude !== "number" ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180 ||
    (latitude === 0 && longitude === 0)
  ) {
    throw new AppError("Posisi GPS tidak valid. Coba ambil ulang posisi Anda.");
  }
}

// Validasi ulang posisi GPS dari client (jangan percaya client): koordinat
// sah dan akurasi ≤ 50 m.
function validasiPosisiGps(latitude: number, longitude: number, akurasiM: number): void {
  validasiKoordinat(latitude, longitude);
  if (!gpsCukupAkurat(akurasiM)) {
    throw new AppError(`Akurasi GPS kurang baik (harus ±${AKURASI_MAKS_M} m atau lebih baik). Coba lagi di tempat terbuka.`);
  }
}

// Kepemilikan mitra — sama dengan confirmKunjunganAction (roster marketing
// yang login, "hari ini" WIB dari server).
async function pastikanMitraMilikMarketing(userId: string, businessPartnerId: string): Promise<void> {
  const roster = await getVisitLogStatusForMarketing(userId, getBusinessDateISO());
  if (!roster.some((r) => r.BusinessPartnerID === businessPartnerId)) {
    throw new AppError("Anda tidak memiliki akses ke mitra ini.");
  }
}

// Pasang titik mitra yang belum punya titik — posisi dari GPS marketing
// (tombol "Pakai posisi saya"), bukan geser pin manual.
export async function setMitraLocationAction(input: {
  businessPartnerId: string;
  latitude: number;
  longitude: number;
  alamat: string | null;
  akurasiM: number;
}): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireMarketing();
    validasiPosisiGps(input.latitude, input.longitude, input.akurasiM);
    await pastikanMitraMilikMarketing(session.user.id, input.businessPartnerId);
    const lama = await getMitraLocation(input.businessPartnerId);
    await ajukanPerubahanTitik({
      businessPartnerId: input.businessPartnerId,
      lokasiPengirimanId: null,
      latLama: lama ? Number(lama.Latitude) : null,
      lngLama: lama ? Number(lama.Longitude) : null,
      latBaru: input.latitude,
      lngBaru: input.longitude,
      sumber: "MARKETING_PIN",
      akurasiM: input.akurasiM,
      olehAkunId: session.user.id,
    });
    revalidatePath(`/mkesindo/pemasaran-app/mitra/${input.businessPartnerId}`);
  });
}

// Kunjungan di luar radius: marketing mengonfirmasi posisinya sekarang adalah
// lokasi mitra yang benar → pin TERDEKAT (pin yang dipakai validasi jarak
// kunjungan) dipindah ke posisi ini, tercatat di log titik (sumber KUNJUNGAN).
// Sesudahnya confirmKunjunganAction lolos karena jarak ke titik baru ≈ 0.
export async function perbaruiTitikKunjunganAction(input: {
  businessPartnerId: string;
  latitude: number;
  longitude: number;
  akurasiM: number;
}): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireMarketing();
    validasiPosisiGps(input.latitude, input.longitude, input.akurasiM);
    await pastikanMitraMilikMarketing(session.user.id, input.businessPartnerId);
    const terdekat = pinTerdekat(await getSemuaPinMitra(input.businessPartnerId), {
      lat: input.latitude,
      lng: input.longitude,
    });
    if (!terdekat) {
      throw new AppError("Lokasi mitra belum tersimpan. Silakan pasang titik mitra terlebih dahulu.");
    }
    // Pembetulan titik hanya untuk posisi DI LUAR radius; di dalam radius
    // kunjungan bisa langsung dikonfirmasi tanpa memindah titik.
    if (!perluSlideDrop(terdekat.jarakMeter)) {
      throw new AppError(`Anda sudah dalam radius ${RADIUS_TIBA_M} m dari titik mitra — titik tidak perlu diperbarui.`);
    }
    await ajukanPerubahanTitik({
      businessPartnerId: input.businessPartnerId,
      lokasiPengirimanId: terdekat.pin.lokasiPengirimanId ?? null,
      latLama: terdekat.pin.lat,
      lngLama: terdekat.pin.lng,
      latBaru: input.latitude,
      lngBaru: input.longitude,
      sumber: "KUNJUNGAN",
      akurasiM: input.akurasiM,
      olehAkunId: session.user.id,
    });
    revalidatePath(`/mkesindo/pemasaran-app/mitra/${input.businessPartnerId}`);
    revalidatePath("/mkesindo/mitra");
  });
}

// Status titik utama seluruh mitra milik marketing yang login (chip di tab
// Mitra + daftar "Perlu dicek") — satu kueri agregat.
export async function getStatusTitikMitraSayaAction(): Promise<ActionResult<Record<string, StatusTitik>>> {
  return runAction(async () => {
    const session = await requireMarketing();
    const milik = ownMitra(await getMitraList(), session.user.name ?? session.user.username);
    return Object.fromEntries(await getStatusTitikMitra(milik.map((m) => m.BusinessPartnerID)));
  });
}

// Akses BACA-SAJA (status & Riwayat Titik di detail): mitra milik marketing
// menurut daftar Mitra (ownMitra, sumber yang sama dengan tab Mitra & "Perlu
// dicek") ATAU roster kunjungan hari ini. Aksi tulis tetap memakai
// pastikanMitraMilikMarketing saja.
async function pastikanBolehLihatMitra(
  user: { id: string; name?: string | null; username: string },
  businessPartnerId: string
): Promise<void> {
  const milik = ownMitra(await getMitraList(), user.name ?? user.username);
  if (milik.some((m) => m.BusinessPartnerID === businessPartnerId)) return;
  await pastikanMitraMilikMarketing(user.id, businessPartnerId);
}

// Status titik satu mitra (halaman detail) — hanya mitra milik marketing ini.
export async function getStatusTitikMitraAction(businessPartnerId: string): Promise<ActionResult<StatusTitik>> {
  return runAction(async () => {
    const session = await requireMarketing();
    await pastikanBolehLihatMitra(session.user, businessPartnerId);
    const status = (await getStatusTitikMitra([businessPartnerId])).get(businessPartnerId);
    if (!status) throw new AppError("Mitra tidak ditemukan.");
    return status;
  });
}

// Riwayat Titik di detail mitra — hanya mitra milik marketing ini.
export async function getRiwayatTitikAction(businessPartnerId: string): Promise<ActionResult<RiwayatTitikRow[]>> {
  return runAction(async () => {
    const session = await requireMarketing();
    await pastikanBolehLihatMitra(session.user, businessPartnerId);
    return getRiwayatTitik(businessPartnerId);
  });
}

export async function setMitraNoteAction(input: { businessPartnerId: string; note: string | null }): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireMarketing();
    await setMitraNote(input.businessPartnerId, input.note, session.user.id);
  });
}

// Sumber dropdown "Tambah Kunjungan" — mitra milik marketing yang login,
// apa adanya (termasuk Latitude/Longitude/GeoAlamat kalau sudah pernah
// dipin) — reuse getMitraList() yang sudah JOIN DashboardMitraLocation,
// tidak perlu query baru.
export async function getKunjunganMitraOptionsAction(): Promise<ActionResult<MitraRow[]>> {
  return runAction(async () => {
    const session = await requireMarketing();
    const all = await getMitraList();
    return ownMitra(all, session.user.name ?? session.user.username);
  });
}

const KUNJUNGAN_RADIUS_METERS = 100;

// Terbitkan SO bersumber MARKETING. Input harus sudah lewat periksaPesanan, dan
// kepemilikan + status aktif mitra sudah dicek pemanggil.
async function terbitkanSoMarketing(
  businessPartnerId: string,
  pesanan: PesananKunjungan,
  bonusQty: number,
  akunId: string
): Promise<string> {
  // `tanggalKirim` = label tanggal operasional (rollover 14.00 WIB, seperti di
  // seluruh aplikasi): jam ≥ 14.00 jatuh di hari kalender sebelumnya, jadi
  // tanggalOperasionalSo(DueDate) === tanggalKirim. Dihitung tanpa bergantung
  // zona proses server (resolveBusinessDateTimeWib).
  const deliveryDateTime = resolveBusinessDateTimeWib(pesanan.tanggalKirim, pesanan.jamKirim);

  const salesOrderId = await createSalesOrderManual({
    businessPartnerId,
    variant: pesanan.variant,
    qtyKantong: pesanan.qtyKantong,
    bonusQty,
    deliveryDateTime,
  });
  // createSalesOrderManual memakai pool-nya sendiri (tanpa transaksi yang
  // bisa dibagi), jadi sumber dicatat tepat sesudahnya — pola sama dengan
  // createPemesanan: bila gagal, SO di-soft-delete agar tidak ada SO
  // marketing tanpa sumber (tidak akan muncul di "Pesanan saya").
  try {
    await catatSumberSo(await getPool(), salesOrderId, "MARKETING", akunId);
  } catch (err) {
    await softDeleteSalesOrder(salesOrderId);
    throw err;
  }
  return salesOrderId;
}

export type ConfirmKunjunganInput = HasilKunjunganInput & {
  businessPartnerId: string;
  fotoTampakDepanPath: string;
  fotoPenagihanPath: string;
  latitude: number;
  longitude: number;
  // Terisi = calon mitra yang belum terdaftar (businessPartnerId diabaikan).
  mitraBaru?: {
    nama: string;
    noHP?: string;
    namaPJ?: string;
    nik?: string;
    fotoNIKPath?: string;
    wilayah?: string;
    kecamatan?: string;
    alamat?: string;
    priceLevel?: number;
    segmentasi?: string;
    kompetitorIds?: number[];
  };
};

// Kunjungan ke calon mitra: belum ada BusinessPartnerID maupun pin, jadi tanpa
// cek roster/jarak, tanpa VisitLog dan SO — hanya pengajuan mitra untuk
// disetujui admin. Batas panjang mengikuti kolom DashboardMitraPengajuan.
async function ajukanMitraBaruDariKunjungan(
  input: ConfirmKunjunganInput,
  mitraBaru: NonNullable<ConfirmKunjunganInput["mitraBaru"]>,
  marketingUserId: string,
  holdingKode: string
): Promise<void> {
  const namaCalon = String(mitraBaru.nama ?? "").trim();
  if (!namaCalon) throw new AppError("Nama calon mitra wajib diisi.");
  if (namaCalon.length > 128) throw new AppError("Nama calon mitra maksimal 128 karakter.");
  const noHP = String(mitraBaru.noHP ?? "").trim();
  if (noHP.length > 50) throw new AppError("No. HP maksimal 50 karakter.");
  const namaPJ = String(mitraBaru.namaPJ ?? "").trim();
  if (namaPJ.length > 200) throw new AppError("Nama penanggung jawab maksimal 200 karakter.");
  const nik = String(mitraBaru.nik ?? "").trim();
  if (nik.length > 20) throw new AppError("NIK maksimal 20 karakter.");
  const fotoNIKPath = String(mitraBaru.fotoNIKPath ?? "");
  const wilayah = String(mitraBaru.wilayah ?? "").trim();
  const kecamatan = String(mitraBaru.kecamatan ?? "").trim();
  const alamat = String(mitraBaru.alamat ?? "").trim();
  const priceLevel = mitraBaru.priceLevel ?? null;
  const segmentasi = String(mitraBaru.segmentasi ?? "").trim();
  const kompetitorIds = mitraBaru.kompetitorIds ?? [];
  validasiKoordinat(input.latitude, input.longitude);
  if ([input.fotoTampakDepanPath, input.fotoPenagihanPath, fotoNIKPath].some((path) => (path?.length ?? 0) > 512)) {
    throw new AppError("Path foto tidak valid.");
  }
  const hasil = periksaHasilKunjungan(input);
  const dateISO = getBusinessDateISO();
  if (hasil.pemesanan) hasil.pemesanan = periksaPesanan(hasil.pemesanan, dateISO);

  let kompetitorTeks: string | null = null;
  if (kompetitorIds.length > 0) {
    const master = await listKompetitor(holdingKode, "es_kristal");
    const idSet = new Set(kompetitorIds);
    kompetitorTeks = master.filter((k) => idSet.has(k.id)).map((k) => k.nama).join(", ").slice(0, 1024) || null;
  }

  await createPengajuanDariKunjungan(
    {
      namaCalon,
      noHP: noHP || null,
      latitude: input.latitude,
      longitude: input.longitude,
      fotoDepanPath: input.fotoTampakDepanPath,
      fotoPenagihanPath: input.fotoPenagihanPath,
      subJenisLainnya: hasil.subJenisLainnya?.join(","),
      catatanKunjungan: hasil.catatan,
      namaPJ: namaPJ || null,
      nik: nik || null,
      fotoNIKPath: fotoNIKPath || null,
      wilayah: wilayah || null,
      kecamatan: kecamatan || null,
      alamat: alamat || null,
      priceLevel: priceLevel,
      segmentasi: segmentasi || null,
      kompetitorIds,
      kompetitorTeks,
      qtyKantong: hasil.pemesanan?.qtyKantong ?? null,
      waktuPermintaanSampai: hasil.pemesanan
        ? resolveBusinessDateTimeWib(hasil.pemesanan.tanggalKirim, hasil.pemesanan.jamKirim)
        : null,
    },
    marketingUserId
  );
}

export async function confirmKunjunganAction(input: ConfirmKunjunganInput): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireMarketing();
    if (input.mitraBaru) {
      await ajukanMitraBaruDariKunjungan(input, input.mitraBaru, session.user.id, holdingDari(session.user));
      return;
    }
    // "Hari ini" (LogDate) dihitung SERVER-SIDE via getBusinessDateISO (WIB,
    // rollover 14:00 — konvensi "today" yang sama persis dipakai
    // getMarketingPerformance()'s todayISO), bukan dari input client seperti
    // sebelumnya. dateISO dulu diterima dari client, dihitung lewat
    // `new Date().toISOString().slice(0,10)` di tambah-kunjungan-sheet.tsx —
    // itu tanggal kalender UTC, salah untuk WIB 00:00-06:59 (kembalikan
    // tanggal KEMARIN), reinkarnasi bug WIB/UTC yang sudah diperbaiki di 8
    // jalur tulis SO/DO/SI/SR lain (lihat getNaiveWibTransDate) tapi belum
    // dibawa ke kunjungan ini (final review Finding 3). Menghitungnya di
    // server juga menutup celah manipulasi jam device lewat DevTools, sama
    // alasannya dengan validasi jarak di bawah.
    const dateISO = getBusinessDateISO();
    // Ownership check sama seperti saveVisitLogAction — mencegah konfirmasi
    // kunjungan ke mitra di luar cakupan marketing yang login.
    const roster = await getVisitLogStatusForMarketing(session.user.id, dateISO);
    if (!roster.some((r) => r.BusinessPartnerID === input.businessPartnerId)) {
      throw new AppError("Anda tidak memiliki akses ke mitra ini.");
    }

    // Validasi jarak DIULANG di server — tidak boleh hanya percaya validasi
    // sisi client, mencegah manipulasi koordinat lewat DevTools (Review
    // Focus plan ini). Jarak = jarak ke pin TERDEKAT milik mitra (utama +
    // lokasi pengiriman tambahan aktif, spec §9.4), sama dengan hitungan
    // client di tambah-kunjungan-sheet.tsx.
    const posisi = { lat: input.latitude, lng: input.longitude };
    const terdekat = pinTerdekat(await getSemuaPinMitra(input.businessPartnerId), posisi);
    // Pengajuan titik yang masih menunggu hanya meloloskan kunjungan bila posisi
    // sekarang dalam radius kunjungan dari titik yang diajukan.
    const lolosPengajuan = () =>
      adaPengajuanMenungguDariAkun(input.businessPartnerId, session.user.id, posisi, KUNJUNGAN_RADIUS_METERS);
    if (!terdekat) {
      if (!(await lolosPengajuan())) {
        throw new AppError("Lokasi mitra belum tersimpan. Silakan pin lokasi mitra terlebih dahulu.");
      }
    } else if (terdekat.jarakMeter > KUNJUNGAN_RADIUS_METERS) {
      if (!(await lolosPengajuan())) {
        throw new AppError(
          `Anda berada ${Math.round(terdekat.jarakMeter)}m dari lokasi mitra terdekat (${terdekat.pin.label}) — kunjungan hanya bisa dikonfirmasi dalam radius ${KUNJUNGAN_RADIUS_METERS}m.`
        );
      }
    }

    const hasil = periksaHasilKunjungan(input);
    // Isian pesanan diperiksa sebelum apa pun disimpan (salah isi = perbaiki
    // lalu kirim ulang). Status mitra TIDAK menahan kunjungan.
    if (hasil.pemesanan) hasil.pemesanan = periksaPesanan(hasil.pemesanan, dateISO);

    await simpanKunjunganDanPesanan(hasil, {
      simpanKunjungan: async (ringkasan) => {
        const logId = await saveVerifiedKunjungan({
          businessPartnerId: input.businessPartnerId,
          dateISO,
          hasilKunjungan: ringkasan,
          jenisKunjungan: hasil.jenisKunjungan.join(","),
          hasilPenagihan: hasil.hasilPenagihan,
          jumlahBayar: hasil.jumlahBayar,
          metodeBayar: hasil.metodeBayar,
          fotoBuktiTransferPath: hasil.fotoBuktiTransferPath,
          catatan: hasil.catatan,
          subJenisLainnya: hasil.subJenisLainnya?.join(","),
          fotoTampakDepanPath: input.fotoTampakDepanPath,
          fotoPenagihanPath: input.fotoPenagihanPath,
          latitude: input.latitude,
          longitude: input.longitude,
          userId: session.user.id,
        });

        // Task shell (pemasaran-app-tab-shell.tsx) keeps Beranda/Kinerja
        // Marketing mounted client-side after first visit and they fetch their
        // data via Server Actions straight from useEffect on mount — not via
        // page-level RSC props — so revalidatePath alone does NOT reach their
        // already-rendered state (it only invalidates the Router Cache for a
        // path; nothing here re-triggers those effects). Kept anyway for the
        // codebase-wide convention (every sibling mutating action in this file's
        // family calls it — see produksi/actions.ts) and in case a full
        // reload/direct navigation to these paths happens. The actual fix for
        // the keep-alive staleness (final review Finding 2) is
        // notifyKunjunganConfirmed() below, a small in-page pub/sub that Beranda
        // and Kinerja Marketing subscribe to and refetch on.
        revalidatePath("/mkesindo/pemasaran-app");
        revalidatePath("/mkesindo/pemasaran-app/pemasaran");
        return logId;
      },
      ambilMitra: () => getMitraDetail(input.businessPartnerId),
      buatPesanan: async (pesanan) => {
        // Form kunjungan tidak mengirim bonus — dihitung di server.
        const bonusQty = hitungBonus(pesanan.qtyKantong, await getAturanBonusByBpId(input.businessPartnerId));
        const salesOrderId = await terbitkanSoMarketing(input.businessPartnerId, pesanan, bonusQty, String(session.user.id));
        revalidatePath("/mkesindo/pemesanan");
        return salesOrderId;
      },
      tautkanPesanan: updateVisitLogSalesOrderId,
      perbaruiRingkasan: updateVisitLogRingkasan,
    });
  });
}

export type VisitLogHistoryEntry = MarketingVisitLogEntry & { dicatatOlehNama: string };

export async function getVisitLogHistoryForMitraAction(businessPartnerId: string): Promise<ActionResult<VisitLogHistoryEntry[]>> {
  return runAction(async () => {
    const session = await requireMarketing();
    // Ownership check sama seperti getVisitLogDetailAction — hanya boleh
    // lihat riwayat mitra milik sendiri. dateISO di sini dipakai
    // getVisitLogStatusForMarketing hanya untuk resolusi roster (bukan
    // filter riwayat itu sendiri), tapi tetap harus WIB-aware — bukan
    // `new Date().toISOString().slice(0,10)` (tanggal kalender UTC, salah
    // untuk WIB 00:00-06:59, final review Finding 3) — biar konsisten
    // dengan getBusinessDateISO's "today" di seluruh permukaan pemasaran-app
    // ini (lihat todayISO field di getMarketingPerformance()).
    const roster = await getVisitLogStatusForMarketing(session.user.id, getBusinessDateISO());
    if (!roster.some((r) => r.BusinessPartnerID === businessPartnerId)) {
      throw new AppError("Anda tidak memiliki akses ke mitra ini.");
    }
    const history = await getVisitLogHistoryForMitra(businessPartnerId);
    // CreatedByUserID -> nama akun, resolusi lintas-DB (Postgres akun,
    // bukan MSSQL) — pola identik produksi-riwayat-detail.ts.
    const akunIds = [...new Set(history.map((h) => Number(h.CreatedByUserID)))].filter((id) => !Number.isNaN(id));
    const namaMap = await getAkunNamaMap(akunIds);
    return history.map((h) => ({ ...h, dicatatOlehNama: namaMap.get(Number(h.CreatedByUserID)) ?? "Tidak diketahui" }));
  });
}

// ─── Pesanan langsung dari Aplikasi Marketing ───────────────────────────────
// Spec: docs/superpowers/specs/2026-11-30-pemesanan-marketing-ganda-papan-kendaraan-design.md
// bagian "A. SO dari Aplikasi Marketing" & "Keputusan kecil". SO langsung
// terbit lewat createSalesOrderManual (harga dari PriceLevel mitra, bonus
// otomatis dari aturan bonus mitra, tanpa draf pengiriman) → muncul di
// "Belum Dijadwalkan" Pemesanan.
// Kepemilikan mitra memakai pastikanBolehLihatMitra (daftar Mitra milik
// marketing ATAU roster hari ini): marketing tidak pernah boleh membuat SO
// untuk mitra marketing lain.

export type TahapPesananSaya = "Belum Dijadwalkan" | "Dijadwalkan" | "Dikirim" | "Terfaktur";

export interface PesananSayaRow {
  salesOrderId: string;
  voucherNo: string;
  mitraNama: string;
  qty10KG: number;
  qty5KG: number;
  amount: number;
  // Waktu kirim yang diminta (SalesOrder.DueDate) — instan UTC sungguhan
  // (lihat buatPesananMarketingAction), tampilkan dengan zona Asia/Jakarta.
  dueDate: string | null;
  dibuatPada: string;
  tahap: TahapPesananSaya;
}

const PESANAN_SAYA_HARI = 30;

// Harga info per varian (PriceLevel mitra) untuk sheet "Buat Pesanan" —
// null bila PriceLevel/harga varian belum diatur (createSalesOrderManual
// akan menolak dengan pesan yang jelas).
export async function getHargaPesananMitraAction(
  businessPartnerId: string
): Promise<ActionResult<Record<KantongVariant, number | null>>> {
  return runAction(async () => {
    const session = await requireMarketing();
    await pastikanBolehLihatMitra(session.user, businessPartnerId);
    const mitra = await getMitraDetail(businessPartnerId);
    if (!mitra) throw new AppError("Mitra tidak ditemukan.");
    const level = mitra.PriceLevel;
    if (level == null) return { "10kg": null, "5kg": null };
    const [harga10, harga5] = await Promise.all([
      getPriceLevelOptions(KANTONG_VARIANTS["10kg"].name),
      getPriceLevelOptions(KANTONG_VARIANTS["5kg"].name),
    ]);
    return {
      "10kg": harga10.find((p) => p.Level === level)?.Price ?? null,
      "5kg": harga5.find((p) => p.Level === level)?.Price ?? null,
    };
  });
}

// Aturan bonus mitra untuk pratinjau di sheet "Buat Pesanan" — null bila
// mitra belum punya aturan.
export async function getAturanBonusMitraAction(
  businessPartnerId: string
): Promise<ActionResult<AturanBonus | null>> {
  return runAction(async () => {
    const session = await requireMarketing();
    await pastikanBolehLihatMitra(session.user, businessPartnerId);
    return getAturanBonusByBpId(businessPartnerId);
  });
}

export async function buatPesananMarketingAction(input: {
  businessPartnerId: string;
  variant: KantongVariant;
  qtyKantong: number;
  bonusQty: number;
  tanggalKirim: string;
  jamKirim: string;
}): Promise<ActionResult<{ salesOrderId: string }>> {
  return runAction(async () => {
    const session = await requireMarketing();
    const akunId = String(session.user.id);

    if (!input.businessPartnerId) throw new AppError("Mitra belum dipilih.");
    // Order bonus saja hanya boleh lewat OO.
    if (input.qtyKantong === 0 && input.bonusQty > 0) {
      throw new AppError("Pesanan bonus tanpa qty hanya bisa dibuat oleh OO.");
    }
    // Tidak boleh di masa lalu — dibanding tanggal operasional hari ini
    // (WIB, rollover 14.00, dihitung di server).
    const pesanan = periksaPesanan(input, getBusinessDateISO());

    await pastikanBolehLihatMitra(session.user, input.businessPartnerId);
    const mitra = await getMitraDetail(input.businessPartnerId);
    if (!mitra) throw new AppError("Mitra tidak ditemukan.");
    if (mitra.IsSuspended) throw new AppError("Mitra nonaktif — pesanan tidak bisa dibuat.");

    // Dihitung ulang di server: marketing tidak bisa mengubah bonus.
    const bonusQty = hitungBonus(pesanan.qtyKantong, await getAturanBonusByBpId(input.businessPartnerId));
    if (input.bonusQty !== bonusQty) {
      throw new AppError("Bonus tidak sesuai perhitungan — muat ulang halaman.");
    }

    const salesOrderId = await terbitkanSoMarketing(input.businessPartnerId, pesanan, bonusQty, akunId);

    revalidatePath("/mkesindo/pemesanan");
    revalidatePath("/mkesindo/pemasaran-app/pemasaran");
    return { salesOrderId };
  });
}

// Log penawaran tanpa kunjungan (chat/telepon). Kunjungan punya alur sendiri
// (confirmKunjunganAction, dengan GPS & foto), jadi ditolak di sini. Tanggal dan
// pelaku ditentukan server: marketing tidak bisa mencatat atas nama orang lain.
export async function tambahLogPenawaranMarketingAction(input: {
  businessPartnerId: string;
  contactType: ContactType;
  hasilPenawaran: string | null;
  angkaPemesanan: number | null;
}): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireMarketing();
    const akunId = String(session.user.id);
    if (!input.businessPartnerId) throw new AppError("Mitra belum dipilih.");
    if (input.contactType === "Kunjungan") throw new AppError("Gunakan menu Kunjungan untuk log kunjungan.");
    if (input.contactType !== "Chat" && input.contactType !== "Telepon") throw new AppError("Pilih saluran follow-up.");
    const hasilPenawaran = input.hasilPenawaran?.trim().slice(0, 500) || null;
    if (!hasilPenawaran && input.angkaPemesanan == null) {
      throw new AppError("Isi hasil penawaran atau angka pemesanan.");
    }
    if (input.angkaPemesanan != null && (!Number.isFinite(input.angkaPemesanan) || input.angkaPemesanan < 0)) {
      throw new AppError("Angka pemesanan harus angka positif.");
    }
    await pastikanBolehLihatMitra(session.user, input.businessPartnerId);
    const nama = (await getAkunNamaMap([Number(akunId)])).get(Number(akunId)) ?? session.user.name ?? session.user.username;
    await tambahLogPenawaran({
      businessPartnerId: input.businessPartnerId,
      dateISO: getBusinessDateISO(),
      contactType: input.contactType,
      dilakukanOleh: nama.slice(0, 100),
      hasilPenawaran,
      angkaPemesanan: input.angkaPemesanan,
      alasanTidakSesuai: null,
      userId: akunId,
    });
  });
}

// Tahap sama dengan tahapPesanan (pemesanan-papan.tsx — modul klien, tidak
// bisa dipanggil di server), tanpa kolom Retur: pesanan ber-SR tetap tampil
// sebagai Dikirim/Terfaktur menurut SI-nya.
function tahapDari(row: { Status: string; InvoiceToken: string | null }): TahapPesananSaya {
  if (row.Status === "Belum Dijadwalkan") return "Belum Dijadwalkan";
  if (row.Status === "Draft") return "Dijadwalkan";
  return row.InvoiceToken ? "Terfaktur" : "Dikirim";
}

export async function getPesananSayaAction(): Promise<ActionResult<PesananSayaRow[]>> {
  return runAction(async () => {
    const session = await requireMarketing();
    const milik = await getSoSumberMilikAkun("MARKETING", String(session.user.id), PESANAN_SAYA_HARI);
    if (milik.length === 0) return [];
    const dibuat = new Map(milik.map((m) => [m.salesOrderId, m.createdAt]));
    // Rentang TransDate (wajib di getSalesOrderList) dilebarkan 2 hari di
    // kedua sisi jendela CreatedAt agar selisih zona/rollover aman.
    const hariIni = getBusinessDateISO();
    const rows = await getSalesOrderList({
      from: shiftDateISO(hariIni, -(PESANAN_SAYA_HARI + 2)),
      to: shiftDateISO(hariIni, 2),
      salesOrderIds: milik.map((m) => m.salesOrderId),
    });
    return rows
      .map((r) => ({
        salesOrderId: r.SalesOrderID,
        voucherNo: r.VoucherNo,
        mitraNama: r.CustomerName,
        qty10KG: Number(r.Qty10KG) || 0,
        qty5KG: Number(r.Qty5KG) || 0,
        amount: Number(r.Amount) || 0,
        dueDate: r.DueDate ? new Date(r.DueDate).toISOString() : null,
        dibuatPada: dibuat.get(r.SalesOrderID) ?? new Date(r.TransDate).toISOString(),
        tahap: tahapDari(r),
      }))
      .sort((a, b) => b.dibuatPada.localeCompare(a.dibuatPada));
  });
}

// Batalkan pesanan sendiri — hanya SO bersumber MARKETING milik akun ini dan
// masih Belum Dijadwalkan; setelah dijadwalkan perubahan lewat OO.
export async function batalkanPesananSayaAction(salesOrderId: string): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireMarketing();
    if (!salesOrderId) throw new AppError("Pesanan tidak ditemukan.");
    const sumber = (await getSumberSo([salesOrderId])).get(salesOrderId);
    if (!sumber || sumber.sumber !== "MARKETING" || sumber.akunId !== String(session.user.id)) {
      throw new AppError("Pesanan ini bukan pesanan Anda.");
    }
    // Belum Dijadwalkan = tanpa jadwal Draft (dicek di sini) dan tanpa DO
    // (deletePemesanan sendiri menolak SO ber-DO; jadwal Terbit selalu
    // disertai DO).
    if (await getCurrentAssignment(salesOrderId)) {
      throw new AppError("Pesanan sudah dijadwalkan — hubungi OO untuk mengubah atau membatalkan.");
    }
    await deletePemesanan(salesOrderId);
    revalidatePath("/mkesindo/pemesanan");
    revalidatePath("/mkesindo/pemasaran-app/pemasaran");
  });
}

export async function getKunjunganHariIniAction(): Promise<KunjunganHariIniRow[]> {
  const session = await requireMarketing();
  return getKunjunganHariIni(session.user.id, getBusinessDateISO());
}

export async function getStokEsAction(): Promise<StokEsRingkasan> {
  await requireMarketing();
  return getStokEsRingkasan();
}
