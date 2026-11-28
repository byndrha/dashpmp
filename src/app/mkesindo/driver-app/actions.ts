"use server";

import { revalidatePath } from "next/cache";
import { requireDriver } from "@/lib/require-access";
import {
  getDriverJadwalList,
  getDriverJadwalStops,
  getDriverTimeline,
  getStopOrderItems,
  recordStopArrival,
  dropDiLokasiIni,
  confirmStopDelivery,
  assertOwnsJadwal,
  assertOwnsJadwalDetail,
  type DriverJadwalCard,
  type DriverStopRow,
  type DriverTimelineEntry,
  type StopOrderItem,
  type ConfirmStopDeliveryInput,
  type GpsTiba,
} from "@/lib/queries/pengiriman-jadwal";
import {
  getOutstandingInvoicesForMitra,
  recordPayment,
  getInvoiceSalesmanId,
  type RecordPaymentInput,
  type RecordPaymentResult,
} from "@/lib/queries/pelunasan";
import { getDriverProfiles, type DriverProfileRow } from "@/lib/queries/driver-profile";
import { getPabrikLocation, type PabrikLocation } from "@/lib/queries/pabrik-location";
import { recordMasukSpbu, updateFuelLog } from "@/lib/queries/driver-fuel";
import { recordKendala } from "@/lib/queries/driver-kendala";
import { startIstirahat, endIstirahat } from "@/lib/queries/driver-istirahat";
import { reportTerkendala, moveTerkendalaStop } from "@/lib/queries/driver-terkendala";
import type { JenisKendala } from "@/lib/kendala-options";
import { AppError, runAction, type ActionResult } from "@/lib/action-result";
import { getBusinessDateISO } from "@/lib/business-date";
import {
  createPengajuan,
  getPengajuanList,
  type PengajuanInput,
  type PengajuanRow,
} from "@/lib/queries/mitra-pengajuan";
import { getPriceLevelOptions, type PriceLevelOption } from "@/lib/queries/mitra";
import { listKompetitor, tambahKompetitor, type BisnisKompetitor, type Kompetitor } from "@/lib/queries/kompetitor";
import {
  getSisaReturTersedia,
  jualUlangDalamRute,
  jualUlangLuarRute,
  jualUlangRetail,
  type SisaReturRow,
} from "@/lib/queries/retur-resale";

async function requireOwnSalesmanId(): Promise<string> {
  const session = await requireDriver();
  if (!session.user.salesmanId) {
    throw new AppError("Akun ini belum ditautkan ke data Driver, hubungi Admin.");
  }
  return session.user.salesmanId;
}

export async function getDriverJadwalListAction(dateISO: string): Promise<ActionResult<DriverJadwalCard[]>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    return getDriverJadwalList(salesmanId, dateISO);
  });
}

export async function getDriverJadwalStopsAction(jadwalId: number): Promise<ActionResult<DriverStopRow[]>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    await assertOwnsJadwal(jadwalId, salesmanId);
    return getDriverJadwalStops(jadwalId, { tanpaCadangan: true });
  });
}

export async function getStopOrderItemsAction(jadwalDetailId: number): Promise<ActionResult<StopOrderItem[]>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    await assertOwnsJadwalDetail(jadwalDetailId, salesmanId);
    return getStopOrderItems(jadwalDetailId);
  });
}

export async function recordStopArrivalAction(jadwalDetailId: number, gps?: GpsTiba): Promise<ActionResult<number>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    await assertOwnsJadwalDetail(jadwalDetailId, salesmanId);
    const id = await recordStopArrival(jadwalDetailId, gps);
    revalidatePath("/mkesindo/driver-app");
    return id;
  });
}

// "Drop di lokasi ini": driver di luar radius tiba (atau stop tanpa titik)
// memperbarui titik mitra ke posisinya lalu tercatat tiba. Gerbang akses
// sama persis dengan recordStopArrivalAction; validasi akurasi/jarak/belum
// tiba + seluruh penulisan ada di dropDiLokasiIni (satu transaksi).
export async function dropDiLokasiIniAction(input: {
  jadwalDetailId: number;
  lat: number;
  lng: number;
  akurasiM: number;
}): Promise<ActionResult<number>> {
  return runAction(async () => {
    const session = await requireDriver();
    if (!session.user.salesmanId) {
      throw new AppError("Akun ini belum ditautkan ke data Driver, hubungi Admin.");
    }
    await assertOwnsJadwalDetail(input.jadwalDetailId, session.user.salesmanId);
    const id = await dropDiLokasiIni({
      jadwalDetailId: input.jadwalDetailId,
      lat: input.lat,
      lng: input.lng,
      akurasiM: input.akurasiM,
      akunId: session.user.id,
    });
    revalidatePath("/mkesindo/driver-app");
    return id;
  });
}

export async function confirmStopDeliveryAction(
  input: ConfirmStopDeliveryInput
): Promise<ActionResult<{ stopDeliveryId: number; salesInvoiceId: string | null }>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    await assertOwnsJadwalDetail(input.jadwalDetailId, salesmanId);
    const result = await confirmStopDelivery(input);
    revalidatePath("/mkesindo/driver-app");
    return result;
  });
}

// konteks and perusahaanId are deliberately excluded from the
// caller-supplied input (Omit) and pinned below from the session instead
// of trusted from the client — see the pin site.
export async function recordDriverPaymentAction(
  input: Omit<RecordPaymentInput, "konteks" | "perusahaanId">
): Promise<ActionResult<RecordPaymentResult>> {
  return runAction(async () => {
    const session = await requireDriver();
    if (!session.user.salesmanId) {
      throw new AppError("Akun ini belum ditautkan ke data Driver, hubungi Admin.");
    }
    if (!session.user.perusahaanId) {
      throw new AppError("Akun ini belum ditautkan ke perusahaan, hubungi Admin.");
    }
    const salesmanId = session.user.salesmanId;
    const perusahaanId = session.user.perusahaanId;
    // Real current outstanding for every invoice of this mitra, fetched
    // once and reused for every allocation below — the Tunai flow is
    // "pay this invoice in full", so the submitted amount must match the
    // server-computed Outstanding exactly (within rounding tolerance).
    // This closes an under-reporting gap: without it, a caller bypassing
    // the Pembayaran UI (direct action call, modified client) could submit
    // an artificially low amount and have it recorded as a legitimate
    // partial payment, with no server-side check catching the mismatch.
    const outstandingInvoices = await getOutstandingInvoicesForMitra(input.businessPartnerId);
    for (const alloc of input.allocations) {
      const invoiceSalesmanId = await getInvoiceSalesmanId(alloc.salesInvoiceId);
      if (invoiceSalesmanId !== salesmanId) {
        throw new AppError("Anda tidak memiliki akses ke salah satu invoice ini.");
      }
      const invoice = outstandingInvoices.find((i) => i.SalesInvoiceID === alloc.salesInvoiceId);
      if (!invoice) {
        throw new AppError("Invoice ini sudah lunas atau tidak ditemukan.");
      }
      if (Math.abs(alloc.amount - invoice.Outstanding) > 1) {
        throw new AppError("Jumlah pembayaran tidak sesuai dengan sisa tagihan invoice ini.");
      }
    }
    // konteks and perusahaanId are pinned here, never trusted from the
    // client — mirrors salesmanId above (derived from the session, not
    // the request body). Without this, a forged request could claim
    // konteks:"kasir" and reach a kasir-only channel (e.g. Kas Besar)
    // through this driver action despite the konteks check inside
    // recordPayment() itself.
    return recordPayment({ ...input, konteks: "driver", perusahaanId });
  });
}

// Real current Outstanding for one invoice (post-retur-adjustment, since
// confirmStopDelivery already updated SalesInvoice.Netto by the time this
// is called from the Pembayaran screen) — reuses the same
// vCustomerStatement-backed query the dashboard's own Pelunasan dialog
// uses, just narrowed to one SalesInvoiceID instead of listing every
// outstanding invoice for the mitra.
export async function getInvoiceOutstandingAction(
  businessPartnerId: string,
  salesInvoiceId: string
): Promise<ActionResult<number>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    const invoiceSalesmanId = await getInvoiceSalesmanId(salesInvoiceId);
    if (invoiceSalesmanId !== salesmanId) {
      throw new AppError("Anda tidak memiliki akses ke invoice ini.");
    }
    const invoices = await getOutstandingInvoicesForMitra(businessPartnerId);
    const invoice = invoices.find((i) => i.SalesInvoiceID === salesInvoiceId);
    if (!invoice) throw new AppError("Invoice ini sudah lunas atau tidak ditemukan.");
    return invoice.Outstanding;
  });
}

// Client-callable versions of what the 4 tab pages used to fetch only in
// their own Server Component — needed now that DriverTabShell lazily
// fetches a tab's data client-side the first time it's switched to
// (every tab except whichever route the driver actually landed on still
// starts with no data at all).

export async function getDriverTimelineAction(): Promise<ActionResult<DriverTimelineEntry[]>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    return getDriverTimeline(salesmanId, getBusinessDateISO());
  });
}

export async function getOwnDriverProfileAction(): Promise<ActionResult<DriverProfileRow | null>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    const all = await getDriverProfiles();
    return all.find((d) => d.SalesmanID === salesmanId) ?? null;
  });
}

// Pabrik location is a single global setting, not per-driver data, but the
// existing getPabrikLocationAction (src/app/grup/akun/actions.ts) is gated
// by requireGrupAccess() and unusable by a driver session — this is the
// same read, just behind requireDriver() instead.
export async function getPabrikLocationForDriverAction(): Promise<ActionResult<PabrikLocation>> {
  return runAction(async () => {
    await requireOwnSalesmanId();
    return getPabrikLocation();
  });
}

export async function recordMasukSpbuAction(jadwalId: number): Promise<ActionResult<number>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    await assertOwnsJadwal(jadwalId, salesmanId);
    return recordMasukSpbu(jadwalId, salesmanId);
  });
}

export async function updateFuelLogAction(
  bbmId: number,
  liter: number,
  nominalAsli: number,
  nominalEkstra: number
): Promise<ActionResult<void>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    if (!(liter > 0)) throw new AppError("Jumlah liter harus lebih dari 0.");
    await updateFuelLog(bbmId, salesmanId, liter, nominalAsli, nominalEkstra);
  });
}

// Persists the SOS dialog's report (Task per user's live-testing feedback
// on the Pengiriman screen) — the driver-app screen stops its own ETA
// countdown locally once this succeeds; an admin-facing viewer for these
// reports is a separate, not-yet-built follow-up.
export async function reportKendalaAction(
  jadwalId: number,
  jadwalDetailId: number,
  jenisKendala: JenisKendala,
  hubungiTeknisi: boolean
): Promise<ActionResult<void>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    await assertOwnsJadwalDetail(jadwalDetailId, salesmanId);
    await recordKendala(jadwalId, jadwalDetailId, salesmanId, jenisKendala, hubungiTeknisi);
  });
}

export async function startIstirahatAction(jadwalId: number, keterangan: string): Promise<ActionResult<number>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    await assertOwnsJadwal(jadwalId, salesmanId);
    const id = await startIstirahat(jadwalId, salesmanId, keterangan);
    revalidatePath("/mkesindo/driver-app");
    return id;
  });
}

// endIstirahat scopes its own UPDATE by SalesmanID in the WHERE clause
// (0 rows affected throws) rather than a separate ownership lookup, so no
// assertOwnsJadwal/assertOwnsJadwalDetail call is needed here.
export async function endIstirahatAction(istirahatId: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    await endIstirahat(istirahatId, salesmanId);
    revalidatePath("/mkesindo/driver-app");
  });
}

export async function reportTerkendalaAction(jadwalDetailId: number, alasan: string): Promise<ActionResult<void>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    await assertOwnsJadwalDetail(jadwalDetailId, salesmanId);
    await reportTerkendala(jadwalDetailId, salesmanId, alasan);
    revalidatePath("/mkesindo/driver-app");
  });
}

// moveTerkendalaStop already performs its own ownership check internally
// (both detail ids must resolve to the same Jadwal, owned by salesmanId),
// so no separate assertOwnsJadwal/assertOwnsJadwalDetail call is needed
// here either.
export async function moveTerkendalaStopAction(
  jadwalDetailId: number,
  direction: "up" | "down",
  remainingDetailIdsInOrder: number[]
): Promise<ActionResult<void>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    await moveTerkendalaStop(jadwalDetailId, salesmanId, direction, remainingDetailIdsInOrder);
    revalidatePath("/mkesindo/driver-app");
  });
}

// Driver's own "NOO khusus Driver" onboarding flow — reuses the exact same
// createPengajuan/approval pipeline pemasaran-app's Marketing users go
// through (DashboardMitraPengajuan, reviewed from the same admin queue at
// /mkesindo/pemasaran). No new attribution logic needed: MarketingUserID is
// stored as this driver's own akun.id (session.user.id, same convention as
// every other akun.id stored there), and getCrossWilayahProposalOverrides()
// (marketing-wilayah.ts) already credits whoever's akun.id is on an
// approved Pengajuan when that akun has no Wilayah/Kecamatan coverage of
// its own — true for every Driver, never true for Marketing — so an
// approved Driver pengajuan is automatically "cross-wilayah" and the
// resulting Mitra's performance counts for the Driver, not whichever
// Marketing covers that area.
export async function createPengajuanAction(input: PengajuanInput): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireDriver();
    await createPengajuan(input, session.user.id, { holdingKode: session.user.holdingKode || "pmp" });
    revalidatePath("/mkesindo/driver-app/pengajuan");
  });
}

// Opsi KompetitorPicker form pengajuan driver — master es_kristal holding
// akun ini (sama dengan form Mitra dashboard).
export async function getKompetitorOpsiDriverAction(): Promise<ActionResult<Kompetitor[]>> {
  return runAction(async () => {
    const session = await requireDriver();
    return listKompetitor(session.user.holdingKode || "pmp", "es_kristal");
  });
}

// [+] di KompetitorPicker: menambah nama baru ke master es_kristal holding
// akun ini (nama yang sudah ada dikembalikan apa adanya).
export async function tambahKompetitorDriverAction(bisnis: BisnisKompetitor, nama: string): Promise<ActionResult<Kompetitor>> {
  return runAction(async () => {
    const session = await requireDriver();
    if (bisnis !== "es_kristal") throw new AppError("Jenis bisnis tidak valid.");
    return tambahKompetitor(session.user.holdingKode || "pmp", "es_kristal", nama, session.user.id);
  });
}

// Scoped to the logged-in driver's own submissions — getPengajuanList()
// itself returns every Pengajuan regardless of submitter (that's the admin
// queue's job at /mkesindo/pemasaran), so the filter happens here rather
// than exposing a second, unfiltered query function.
export async function getOwnPengajuanListAction(): Promise<ActionResult<PengajuanRow[]>> {
  return runAction(async () => {
    const session = await requireDriver();
    const all = await getPengajuanList();
    return all.filter((r) => r.MarketingUserID === session.user.id);
  });
}

// Thin driver-gated wrapper — same pattern as getPabrikLocationForDriverAction
// above (the existing getPriceLevelOptionsAction in pemasaran-app's actions
// is gated by requireMarketing() and unusable by a driver session).
export async function getPriceLevelOptionsForDriverAction(): Promise<ActionResult<PriceLevelOption[]>> {
  return runAction(async () => {
    await requireDriver();
    return getPriceLevelOptions();
  });
}

// Jual Ulang Es Retur di Rute — driver (mobile) surface. Same
// requireOwnSalesmanId() + assertOwnsJadwal/assertOwnsJadwalDetail guard
// shape as confirmStopDeliveryAction/getDriverJadwalStopsAction above; the
// three mutating actions additionally call requireDriver() to get
// session.user.id for DicatatOlehAkunID (akunId). Suffixed "Driver" so these
// never collide by name with the desktop dispatcher's own
// getSisaReturTersediaAction/jualUlang*Action in delivery/actions.ts.
export async function getSisaReturTersediaDriverAction(jadwalId: number): Promise<ActionResult<SisaReturRow[]>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    await assertOwnsJadwal(jadwalId, salesmanId);
    return getSisaReturTersedia(jadwalId);
  });
}

export async function jualUlangDalamRuteDriverAction(
  stopDeliveryItemId: number,
  targetJadwalDetailId: number,
  qty: number,
  jadwalId: number
): Promise<ActionResult<void>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    await assertOwnsJadwal(jadwalId, salesmanId);
    const session = await requireDriver();
    await jualUlangDalamRute(stopDeliveryItemId, targetJadwalDetailId, qty, Number(session.user.id), "DRIVER");
    revalidatePath("/mkesindo/driver-app");
  });
}

export async function jualUlangLuarRuteDriverAction(
  stopDeliveryItemId: number,
  businessPartnerId: string,
  qty: number,
  jadwalId: number
): Promise<ActionResult<{ salesOrderId: string }>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    await assertOwnsJadwal(jadwalId, salesmanId);
    const session = await requireDriver();
    const result = await jualUlangLuarRute(stopDeliveryItemId, businessPartnerId, qty, jadwalId, Number(session.user.id), "DRIVER");
    revalidatePath("/mkesindo/driver-app");
    return result;
  });
}

export async function jualUlangRetailDriverAction(
  stopDeliveryItemId: number,
  qty: number,
  lokasiLat: number,
  lokasiLng: number,
  jadwalId: number
): Promise<ActionResult<{ salesOrderId: string }>> {
  return runAction(async () => {
    const salesmanId = await requireOwnSalesmanId();
    await assertOwnsJadwal(jadwalId, salesmanId);
    const session = await requireDriver();
    const result = await jualUlangRetail(stopDeliveryItemId, qty, lokasiLat, lokasiLng, jadwalId, Number(session.user.id), "DRIVER");
    revalidatePath("/mkesindo/driver-app");
    return result;
  });
}
