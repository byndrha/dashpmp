"use server";

import { getMkesindoPerusahaanId } from "@/lib/queries/perusahaan";
import { revalidatePath } from "next/cache";
import { canAccessAllPT, requireModuleAccess } from "@/lib/require-access";
import { createArmada, updateArmada, deleteArmada, getArmadaList, type ArmadaInput } from "@/lib/queries/armada";
import {
  createJadwalDraft,
  deleteJadwalDraft,
  addSalesOrdersToJadwal,
  removeSalesOrderFromJadwal,
  updateJadwalUrutan,
  setJadwalDetailLokasi,
  updateJadwalDriverTime,
  updateJadwalArmada,
  startMuat,
  selesaiMuat,
  assertJadwalReadyForMuat,
  konfirmasiBerangkat,
  getDriverJadwalStops,
  getStopDeliveryProof,
  getAvailableSalesOrders,
  mergeExternalDeliveriesIntoJadwal,
  getMaxSalesOrderTransDateForDeliveries,
  checkArmadaConflict,
  getArmadaUtilisasiHarian,
  getArmadaUtilisasiPeriode,
  getArmadaNextJadwalStarted,
  getJadwalTotalRetur,
  getArmadaOperationalStatuses,
  getRuteAktifArmada,
  type RuteAktifArmada,
  type DriverStopRow,
  type StopDeliveryProof,
  type AvailableSalesOrder,
  type ArmadaConflictInfo,
  type ArmadaUtilisasiHarian,
  type ArmadaOperationalStatus,
  getHargaPesananJadwal,
  type HargaPesananStop,
} from "@/lib/queries/pengiriman-jadwal";
import { potongStok5KGUntukJadwal } from "@/lib/queries/produksi-muatan";
import { getBusinessDateISO } from "@/lib/business-date";
import { normalizePlate } from "@/lib/gps-providers/types";
import { getLatestDriverPosition, type DriverPosition } from "@/lib/queries/akun-lokasi";
import {
  getArmadaActivities,
  createArmadaActivity,
  updateArmadaActivity,
  deleteArmadaActivity,
  type ArmadaActivity,
  type ArmadaActivityType,
  type UpdateArmadaActivityInput,
} from "@/lib/queries/armada-activity";
import {
  getDriverProfiles,
  saveDriverProfile,
  deleteDriverProfile,
  getSimDriver,
  simpanSimDriver,
  type DriverProfileRow,
  type SaveDriverProfileInput,
} from "@/lib/queries/driver-profile";
import {
  getVehicleChecksForJadwal,
  createVehicleCheck,
  type VehicleCheckRow,
  type VehicleCheckTipe,
  type FuelBar,
  type VehicleCheckPhoto,
} from "@/lib/queries/vehicle-check";
import { jenisFotoWajib, type TekananBan } from "@/lib/vehicle-check-types";
import { getPriceLevelOptions, type PriceLevelOption } from "@/lib/queries/mitra";
import { getIstirahatForJadwal, type IstirahatSession } from "@/lib/queries/driver-istirahat";
import {
  getPendingPrintQueue,
  markPrintQueueDone,
  enqueueManualReprint,
  claimPrintQueueJob,
  incrementPrintQueueFailCount,
  markPrintQueueError,
  revertPrintQueueJobToPending,
  getPrintQueueHistory,
  cancelPrintQueueJob,
  reorderPendingPrintQueue,
  retryPrintQueueJob,
  type PendingPrintJob,
  type PrintQueueHistoryRow,
} from "@/lib/queries/print-queue";
import {
  getPrintFormatSettings,
  setPrintFormatSettings,
  type PrintFormatSettings,
} from "@/lib/queries/print-format-settings";
import { getThermalReceiptData, type ThermalReceiptData } from "@/lib/queries/thermal-receipt";
import { getInvoiceByToken, type PublicInvoice } from "@/lib/queries/invoice-public";
import {
  getSisaReturTersedia,
  jualUlangDalamRute,
  jualUlangLuarRute,
  jualUlangRetail,
  type SisaReturRow,
} from "@/lib/queries/retur-resale";
import { AppError, runAction, type ActionResult } from "@/lib/action-result";
import {
  cariMitraUntukTitik,
  ubahTitikDariValidasiRute,
  ubahTitikMitraLainDariValidasiRute,
  type MitraUntukTitik,
} from "@/lib/queries/mitra-titik-log";
import { jarakMeter } from "@/lib/titik-mitra";
import { ambilJejakPerangkat, JAM_JEJAK } from "@/lib/jejak-perangkat";
import { verifikasiDanPakaiKodeAmbilAlih } from "@/lib/queries/kode-ambil-alih";
import {
  getHealthCheckTerbaru,
  simpanHealthCheck,
  ambilAlihHealthCheck,
  assertDriverJadwalLayakBerangkat,
  type HealthCheckRow,
} from "@/lib/queries/driver-health-check";
import type { MasukanHealthCheck, SimDriver } from "@/lib/health-check-driver";
import { syncVehicleGpsPositions, type ProviderSyncStatus } from "@/lib/gps-providers/sync";
import {
  getLatestVehiclePositions,
  getLatestArmadaPosition,
  getVehicleTrail,
  tetapkanGpsArmada,
  lepasGpsArmada,
  getJejakArmadaSejak,
  type VehiclePositionRow,
  type VehicleTrailPoint,
} from "@/lib/queries/armada-gps";

export async function createArmadaAction(input: ArmadaInput): Promise<ActionResult<number>> {
  return runAction(async () => {
    const id = await createArmada(input);
    revalidatePath("/mkesindo/delivery");
    return id;
  });
}

export async function updateArmadaAction(id: number, input: ArmadaInput): Promise<ActionResult<void>> {
  return runAction(async () => {
    await updateArmada(id, input);
    revalidatePath("/mkesindo/delivery");
  });
}

export async function deleteArmadaAction(id: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    await deleteArmada(id);
    revalidatePath("/mkesindo/delivery");
  });
}

export async function createJadwalDraftAction(input: {
  armadaId: number;
  jamJadwal: Date;
  salesOrderIds: string[];
}): Promise<ActionResult<number>> {
  return runAction(async () => {
    const id = await createJadwalDraft(input);
    revalidatePath("/mkesindo/delivery");
    return id;
  });
}

export async function deleteJadwalDraftAction(jadwalId: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    await deleteJadwalDraft(jadwalId);
    revalidatePath("/mkesindo/delivery");
  });
}

export async function addSalesOrdersToJadwalAction(jadwalId: number, salesOrderIds: string[]): Promise<ActionResult<void>> {
  return runAction(async () => {
    await addSalesOrdersToJadwal(jadwalId, salesOrderIds);
    revalidatePath("/mkesindo/delivery");
  });
}

export async function removeSalesOrderFromJadwalAction(jadwalId: number, salesOrderId: string): Promise<ActionResult<void>> {
  return runAction(async () => {
    await removeSalesOrderFromJadwal(jadwalId, salesOrderId);
    revalidatePath("/mkesindo/delivery");
  });
}

export async function updateJadwalUrutanAction(jadwalId: number, orderedDetailIds: number[]): Promise<ActionResult<void>> {
  return runAction(async () => {
    await updateJadwalUrutan(jadwalId, orderedDetailIds);
    revalidatePath("/mkesindo/delivery");
  });
}

// Pemilih lokasi pengiriman per stop (kartu stop Validasi Rute). null =
// lokasi utama. Validasi kepemilikan lokasi + status beku ada di
// setJadwalDetailLokasi.
export async function setJadwalDetailLokasiAction(
  jadwalDetailId: number,
  lokasiPengirimanId: number | null
): Promise<ActionResult<void>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    await setJadwalDetailLokasi(jadwalDetailId, lokasiPengirimanId);
    revalidatePath("/mkesindo/delivery");
  });
}

// Popup "Dugaan lokasi drop" di peta Validasi Rute: titik singgah armada
// dijadikan titik mitra tujuan yang dipilih (tercatat di log titik, sumber
// VALIDASI_RUTE).
export async function perbaruiTitikMitraDariRuteAction(
  jadwalDetailId: number,
  lat: number,
  lng: number
): Promise<ActionResult<{ nama: string; jarakM: number | null }>> {
  return runAction(async () => {
    const session = await requireModuleAccess("delivery");
    const { nama, lama } = await ubahTitikDariValidasiRute({ jadwalDetailId, lat, lng, akunId: String(session.user.id) });
    revalidatePath("/mkesindo/delivery");
    revalidatePath("/mkesindo/mitra");
    return { nama, jarakM: lama ? Math.round(jarakMeter(lama, { lat, lng })) : null };
  });
}

// Pilihan "Mitra lain" di popup yang sama: cari mitra di luar jadwal ini
// lalu pindahkan titik utamanya.
export async function cariMitraUntukTitikAction(kata: string): Promise<ActionResult<MitraUntukTitik[]>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    return cariMitraUntukTitik(kata);
  });
}

export async function perbaruiTitikMitraLainDariRuteAction(
  businessPartnerId: string,
  lat: number,
  lng: number
): Promise<ActionResult<{ nama: string; jarakM: number | null }>> {
  return runAction(async () => {
    const session = await requireModuleAccess("delivery");
    const { nama, lama } = await ubahTitikMitraLainDariValidasiRute({ businessPartnerId, lat, lng, akunId: String(session.user.id) });
    revalidatePath("/mkesindo/delivery");
    revalidatePath("/mkesindo/mitra");
    return { nama, jarakM: lama ? Math.round(jarakMeter(lama, { lat, lng })) : null };
  });
}

// Returns the JadwalID actually holding the data afterwards — may differ
// from the one passed in if the new time merged this Jadwal into another
// Draft (see updateJadwalDriverTime's own comment). Callers must check this
// before chaining any further action onto the original jadwalId.
export async function updateJadwalDriverTimeAction(
  jadwalId: number,
  input: { jamJadwal: Date; salesmanId: string | null },
  options?: { skipOrderTimeCheck?: boolean }
): Promise<ActionResult<number>> {
  return runAction(async () => {
    const resultId = await updateJadwalDriverTime(jadwalId, input, options);
    revalidatePath("/mkesindo/delivery");
    return resultId;
  });
}

// Papan Pengiriman's drag-and-drop-between-armada-rows feature. Returns
// the JadwalID actually holding the data afterwards — may differ from the
// one passed in if the move merged into an existing Draft on the target
// armada (see updateJadwalArmada's own comment).
export async function updateJadwalArmadaAction(jadwalId: number, newArmadaId: number, jamJadwal?: Date): Promise<ActionResult<number>> {
  return runAction(async () => {
    const resultId = await updateJadwalArmada(jadwalId, newArmadaId, jamJadwal);
    revalidatePath("/mkesindo/delivery");
    return resultId;
  });
}

// Returns an ISO string (not a Date) — kept as plain serializable data
// across the server action boundary, same reasoning as the other
// read-only actions below.
export async function getMaxSalesOrderTransDateForDeliveriesAction(deliveryOrderIds: string[]): Promise<string | null> {
  const date = await getMaxSalesOrderTransDateForDeliveries(deliveryOrderIds);
  return date ? date.toISOString() : null;
}

export async function checkArmadaConflictAction(
  armadaId: number,
  candidateStart: Date,
  candidateQty: number,
  excludeJadwalId: number | null
): Promise<ArmadaConflictInfo | null> {
  return checkArmadaConflict(armadaId, candidateStart, candidateQty, excludeJadwalId);
}

export async function mergeExternalDeliveriesAction(
  armadaId: number,
  deliveryOrderIds: string[],
  jamJadwal: Date
): Promise<ActionResult<number>> {
  return runAction(async () => {
    const id = await mergeExternalDeliveriesIntoJadwal(armadaId, deliveryOrderIds, jamJadwal);
    revalidatePath("/mkesindo/delivery");
    return id;
  });
}

export async function startMuatAction(jadwalId: number, kode: string): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireModuleAccess("delivery");
    await verifikasiDanPakaiKodeAmbilAlih(kode, Number(session.user.id), jadwalId, "MULAI_MUAT");
    await startMuat(jadwalId);
    revalidatePath("/mkesindo/delivery");
  });
}

export async function selesaiMuatAction(
  jadwalId: number,
  kode: string
): Promise<ActionResult<{ jadwalDetailId: number; invoiceToken: string }[]>> {
  return runAction(async () => {
    const session = await requireModuleAccess("delivery");
    // Gerbang Health Check lebih dulu supaya penolakan tidak membakar kode
    // SELESAI_MUAT; selesaiMuat() tetap menjalankan gerbangnya sendiri.
    await assertDriverJadwalLayakBerangkat(jadwalId);
    // Rute/tujuan juga dicek dulu: stok 5kg di bawah dipotong dalam transaksi
    // tersendiri, sebelum selesaiMuat() menjalankan validasinya.
    await assertJadwalReadyForMuat(jadwalId);
    await verifikasiDanPakaiKodeAmbilAlih(kode, Number(session.user.id), jadwalId, "SELESAI_MUAT");
    await potongStok5KGUntukJadwal(jadwalId);
    const result = await selesaiMuat(jadwalId);
    revalidatePath("/mkesindo/delivery");
    return result;
  });
}

export async function konfirmasiBerangkatAction(jadwalId: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    await konfirmasiBerangkat(jadwalId);
    revalidatePath("/mkesindo/delivery");
  });
}

// Read-only — no revalidatePath needed, these just fetch data on demand
// when a dialog opens. Switched from getJadwalDetail to getDriverJadwalStops
// so RouteValidationDialog gets each stop's JamSelesai (drives the
// print-icon → checkmark swap) alongside the same customer/qty/address data
// it already had.
export async function getJadwalDetailAction(jadwalId: number): Promise<DriverStopRow[]> {
  return getDriverJadwalStops(jadwalId);
}

// Live driver position for the RouteMap's rotating truck marker — null
// when the driver has no linked account or hasn't sent a ping yet.
export async function getDriverPositionAction(salesmanId: string): Promise<DriverPosition | null> {
  return getLatestDriverPosition(salesmanId);
}

// For Validasi Rute's Riwayat Status time summary (Task 11) — every
// istirahat session logged against this Jadwal, in-progress ones included
// (see getIstirahatForJadwal's own comment on live duration).
export async function getIstirahatForJadwalAction(jadwalId: number): Promise<IstirahatSession[]> {
  return getIstirahatForJadwal(jadwalId);
}

// Harga pesanan per tujuan untuk kartu Validasi Rute (setelah Selesai Muat).
export async function getHargaPesananJadwalAction(jadwalId: number): Promise<ActionResult<Record<number, HargaPesananStop>>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    return getHargaPesananJadwal(jadwalId);
  });
}

// Proof-of-delivery popup data for one completed stop — null if the stop
// isn't actually done yet.
export async function getStopDeliveryProofAction(jadwalDetailId: number): Promise<StopDeliveryProof | null> {
  return getStopDeliveryProof(jadwalDetailId);
}

// For Efektifitas Armada's weighted-average selling price — same
// "Es Tube Jual" price-level lookup used across the app (mitra-list.tsx,
// mitra-do-panel.tsx).
export async function getPriceLevelOptionsAction(): Promise<PriceLevelOption[]> {
  return getPriceLevelOptions();
}

export async function getAvailableSalesOrdersAction(businessDate: string): Promise<AvailableSalesOrder[]> {
  return getAvailableSalesOrders(businessDate);
}

export async function getArmadaActivitiesAction(businessDate: string): Promise<ArmadaActivity[]> {
  return getArmadaActivities(businessDate);
}

export async function getArmadaUtilisasiHarianAction(armadaId: number, businessDate: string): Promise<ArmadaUtilisasiHarian> {
  return getArmadaUtilisasiHarian(armadaId, businessDate);
}

export async function getArmadaUtilisasiPeriodeAction(armadaId: number, businessDate: string): Promise<ArmadaUtilisasiHarian> {
  return getArmadaUtilisasiPeriode(armadaId, businessDate);
}

export async function getArmadaNextJadwalStartedAction(jadwalId: number): Promise<boolean> {
  return getArmadaNextJadwalStarted(jadwalId);
}

export async function getJadwalTotalReturAction(jadwalId: number): Promise<number> {
  return getJadwalTotalRetur(jadwalId);
}

export async function createArmadaActivityAction(input: {
  armadaId: number;
  activityType: ArmadaActivityType;
  startTime: Date;
  endTime: Date;
  notes: string | null;
}): Promise<ActionResult<number>> {
  return runAction(async () => {
    const session = await requireModuleAccess("delivery");
    const id = await createArmadaActivity({ ...input, createdByUserId: String(session.user.id) });
    revalidatePath("/mkesindo/delivery");
    return id;
  });
}

export async function updateArmadaActivityAction(activityId: number, input: UpdateArmadaActivityInput): Promise<ActionResult<void>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    await updateArmadaActivity(activityId, input);
    revalidatePath("/mkesindo/delivery");
  });
}

export async function deleteArmadaActivityAction(activityId: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    await deleteArmadaActivity(activityId);
    revalidatePath("/mkesindo/delivery");
  });
}

export async function getDriverProfilesAction(): Promise<DriverProfileRow[]> {
  await requireModuleAccess("delivery");
  return getDriverProfiles();
}

export async function saveDriverProfileAction(input: SaveDriverProfileInput): Promise<ActionResult<void>> {
  await requireModuleAccess("delivery");
  return runAction(async () => {
    await saveDriverProfile({ ...input, sims: validasiSims(input.sims) });
    revalidatePath("/mkesindo/delivery");
  });
}

export async function deleteDriverProfileAction(salesmanId: string): Promise<ActionResult<void>> {
  await requireModuleAccess("delivery");
  return runAction(async () => {
    await deleteDriverProfile(salesmanId);
    revalidatePath("/mkesindo/delivery");
  });
}

// ---- Driver Health Check ----
// Validasi di batas server: aksi bisa dipanggil langsung tanpa UI.

function validasiJadwalId(jadwalId: unknown): number {
  if (typeof jadwalId !== "number" || !Number.isInteger(jadwalId) || jadwalId <= 0) {
    throw new AppError("Keberangkatan tidak valid.");
  }
  return jadwalId;
}

function validasiSalesmanId(salesmanId: unknown): string {
  if (typeof salesmanId !== "string" || salesmanId.trim() === "") throw new AppError("Driver wajib dipilih.");
  return salesmanId.trim();
}

function validasiAngka(nilai: unknown, label: string): number | null {
  if (nilai == null) return null;
  if (typeof nilai !== "number" || !Number.isFinite(nilai)) throw new AppError(`${label} harus berupa angka.`);
  return nilai;
}

function validasiSims(sims: unknown): SimDriver[] {
  if (!Array.isArray(sims)) throw new AppError("Data SIM tidak valid.");
  const hasil: SimDriver[] = [];
  const jenisTerpakai = new Set<string>();
  for (const s of sims as Partial<SimDriver>[]) {
    const jenisSim = typeof s?.jenisSim === "string" ? s.jenisSim.trim().toUpperCase() : "";
    if (!jenisSim) throw new AppError("Jenis SIM wajib diisi.");
    if (jenisSim.length > 10) throw new AppError(`Jenis SIM "${jenisSim}" terlalu panjang (maks. 10 karakter).`);
    if (jenisTerpakai.has(jenisSim)) throw new AppError(`SIM ${jenisSim} tercantum lebih dari sekali.`);
    jenisTerpakai.add(jenisSim);
    const nomorSim = typeof s.nomorSim === "string" && s.nomorSim.trim() !== "" ? s.nomorSim.trim() : null;
    if (nomorSim && nomorSim.length > 30) throw new AppError(`Nomor SIM ${jenisSim} terlalu panjang (maks. 30 karakter).`);
    const berlakuHingga = s.berlakuHingga ?? null;
    if (berlakuHingga !== null && (typeof berlakuHingga !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(berlakuHingga))) {
      throw new AppError(`Tanggal berlaku SIM ${jenisSim} tidak valid.`);
    }
    hasil.push({ jenisSim, nomorSim, berlakuHingga });
  }
  return hasil;
}

export async function getHealthCheckTerbaruAction(
  jadwalId: number,
  salesmanId: string
): Promise<ActionResult<HealthCheckRow | null>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    return getHealthCheckTerbaru(validasiJadwalId(jadwalId), validasiSalesmanId(salesmanId));
  });
}

export async function getSimDriverAction(salesmanId: string): Promise<ActionResult<SimDriver[]>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    return getSimDriver(validasiSalesmanId(salesmanId));
  });
}

export async function simpanSimDriverAction(salesmanId: string, sims: SimDriver[]): Promise<ActionResult<void>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    await simpanSimDriver(validasiSalesmanId(salesmanId), validasiSims(sims));
    revalidatePath("/mkesindo/delivery");
  });
}

export async function simpanHealthCheckAction(input: {
  jadwalId: number;
  salesmanId: string;
  masukan: Omit<MasukanHealthCheck, "sims">;
  catatan: string | null;
}): Promise<ActionResult<HealthCheckRow>> {
  return runAction(async () => {
    const session = await requireModuleAccess("delivery");
    const m = input?.masukan;
    if (!m || typeof m !== "object") throw new AppError("Data Health Check tidak valid.");
    const sistolik = validasiAngka(m.sistolik, "Sistolik");
    const diastolik = validasiAngka(m.diastolik, "Diastolik");
    // Dibulatkan ke 3 desimal SEBELUM dinilai & disimpan, supaya penilaian
    // memakai angka yang sama persis dengan yang tersimpan di DECIMAL(6,3).
    const kadarAlkoholMentah = validasiAngka(m.kadarAlkohol, "Kadar alkohol");
    const kadarAlkohol = kadarAlkoholMentah == null ? null : Math.round(kadarAlkoholMentah * 1000) / 1000;
    if ((sistolik != null && !Number.isInteger(sistolik)) || (diastolik != null && !Number.isInteger(diastolik))) {
      throw new AppError("Tekanan darah harus berupa bilangan bulat.");
    }
    if ((sistolik != null && (sistolik < 0 || sistolik > 400)) || (diastolik != null && (diastolik < 0 || diastolik > 400))) {
      throw new AppError("Tekanan darah di luar rentang yang masuk akal.");
    }
    if (kadarAlkohol != null && (kadarAlkohol < 0 || kadarAlkohol >= 1000)) {
      throw new AppError("Kadar alkohol di luar rentang yang masuk akal.");
    }
    if (m.pandanganLolos !== null && typeof m.pandanganLolos !== "boolean") {
      throw new AppError("Hasil tes pandangan tidak valid.");
    }
    if (typeof m.simDibawa !== "boolean") throw new AppError("Isian SIM fisik dibawa tidak valid.");
    const catatan = typeof input.catatan === "string" && input.catatan.trim() !== "" ? input.catatan.trim() : null;
    if (catatan && catatan.length > 400) throw new AppError("Catatan maksimal 400 karakter.");

    const row = await simpanHealthCheck({
      jadwalId: validasiJadwalId(input.jadwalId),
      salesmanId: validasiSalesmanId(input.salesmanId),
      masukan: { sistolik, diastolik, kadarAlkohol, pandanganLolos: m.pandanganLolos, simDibawa: m.simDibawa },
      catatan,
      akunId: Number(session.user.id),
    });
    revalidatePath("/mkesindo/delivery");
    return row;
  });
}

export async function ambilAlihHealthCheckAction(input: {
  jadwalId: number;
  salesmanId: string;
  kode: string;
  alasan: string;
}): Promise<ActionResult<HealthCheckRow>> {
  return runAction(async () => {
    const session = await requireModuleAccess("delivery");
    if (typeof input?.kode !== "string" || input.kode.trim() === "") throw new AppError("Kode ambil alih wajib diisi.");
    if (typeof input.alasan !== "string") throw new AppError("Alasan ambil alih wajib diisi.");
    const row = await ambilAlihHealthCheck({
      jadwalId: validasiJadwalId(input.jadwalId),
      salesmanId: validasiSalesmanId(input.salesmanId),
      kode: input.kode.trim(),
      alasan: input.alasan,
      akunId: Number(session.user.id),
    });
    revalidatePath("/mkesindo/delivery");
    return row;
  });
}

export async function getVehicleChecksForJadwalAction(jadwalId: number): Promise<VehicleCheckRow[]> {
  await requireModuleAccess("delivery");
  return getVehicleChecksForJadwal(jadwalId);
}

export async function createVehicleCheckAction(input: {
  jadwalId: number;
  tipe: VehicleCheckTipe;
  odometerKM: number;
  fuelBar: FuelBar;
  muatanQty: number;
  remark: string | null;
  photos: VehicleCheckPhoto[];
  // Tekanan per ban (PSI) — wajib untuk Cek Berangkat, diabaikan untuk Cek Datang.
  tekananBan?: TekananBan[];
}): Promise<ActionResult<void>> {
  const session = await requireModuleAccess("delivery");
  return runAction(async () => {
    // Deliberately NOT bypassed by isSuperAdmin — see the design spec's "Deliberately
    // not bypassed by isSuperAdmin" note. A gate-check record is a physical-presence
    // claim, not a general permission.
    if (!session.user.isSatpam) {
      throw new AppError("Hanya Satpam yang dapat mengisi Cek Berangkat/Cek Datang.");
    }
    // Cek Berangkat: 6 foto sisi + 1 foto tekanan ban; Cek Datang: 6 foto.
    const fotoWajib = jenisFotoWajib(input.tipe);
    const fotoMasuk = new Set(input.photos.map((p) => p.jenisFoto));
    if (input.photos.length !== fotoWajib.length || fotoWajib.some((j) => !fotoMasuk.has(j))) {
      throw new AppError(
        input.tipe === "BERANGKAT"
          ? "Semua 6 foto kendaraan dan foto tekanan ban wajib diisi."
          : "Semua 6 foto kendaraan wajib diisi."
      );
    }
    if (!(input.odometerKM > 0)) {
      throw new AppError("Odometer wajib diisi dengan angka yang valid.");
    }
    if (!(Number.isInteger(input.fuelBar) && input.fuelBar >= 0 && input.fuelBar <= 4)) {
      throw new AppError("Fuel Meter wajib diisi.");
    }
    if (!(input.muatanQty >= 0)) {
      throw new AppError("Jumlah muatan wajib diisi dengan angka 0 atau lebih.");
    }
    await createVehicleCheck({
      ...input,
      userId: session.user.id,
      tekananBan: input.tipe === "BERANGKAT" ? (input.tekananBan ?? []) : [],
    });

    // Satpam completing Cek Berangkat IS the real-world moment of
    // departure — they're physically at the gate watching the truck
    // leave. Without this, JamAktualBerangkat stayed null until someone
    // separately opened desktop Validasi Rute and clicked "Berangkat",
    // which nothing in satpam-app's own flow ever prompted anyone to do —
    // confirmed live (JadwalID 360/TRUK 98): Cek Berangkat done, Status
    // already Terbit, but JamAktualBerangkat null over an hour later. That
    // in turn broke the Kedatangan card's estimated-arrival time (falls
    // back to the original schedule with no real departure to compute
    // from) and driver-app's own status badge (stuck on "Menunggu
    // Keberangkatan" instead of "Dalam Pengiriman").
    //
    // Best-effort, not load-bearing: the vehicle check above already
    // succeeded regardless of what happens here. If departure was somehow
    // already confirmed by someone else in the meantime, konfirmasiBerangkat
    // throws ("sudah berangkat...") — that's the desired end state already
    // holding, not a real failure, so it's swallowed rather than surfaced
    // as an error on top of a check that genuinely did succeed.
    if (input.tipe === "BERANGKAT") {
      try {
        await konfirmasiBerangkat(input.jadwalId);
      } catch (err) {
        console.error("[createVehicleCheckAction] auto-konfirmasiBerangkat failed:", err);
      }
    }

    revalidatePath("/mkesindo/delivery");
    revalidatePath("/mkesindo/satpam-app");
    revalidatePath("/mkesindo/driver-app");
  });
}

export async function getPendingPrintQueueAction(): Promise<ActionResult<PendingPrintJob[]>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    return getPendingPrintQueue();
  });
}

export async function markPrintQueueDoneAction(printQueueId: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    await markPrintQueueDone(printQueueId);
  });
}

// Atomic claim-before-print (Finding 1 of the final review): the poller
// calls this before fetching receipt data / sending to the printer. A
// `false` result means another poller (e.g. a second open tab) already
// claimed this job — the caller should skip it silently, not toast an
// error.
export async function claimPrintQueueJobAction(printQueueId: number): Promise<ActionResult<boolean>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    return claimPrintQueueJob(printQueueId);
  });
}

// Dead-letter/retry-limit support (Finding 2 of the final review): called
// on a failed print attempt. Un-claims the row back to 'Pending' so the
// next poll tick can retry it, unless the caller escalates to 'Error' via
// markPrintQueueErrorAction once the returned failCount reaches the limit.
export async function incrementPrintQueueFailCountAction(printQueueId: number): Promise<ActionResult<{ failCount: number }>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    return incrementPrintQueueFailCount(printQueueId);
  });
}

// Marks a job permanently failed after it has exhausted its retry limit —
// excluded from getPendingPrintQueue's WHERE Status = 'Pending' so it can
// no longer wedge the FIFO queue for everyone.
export async function markPrintQueueErrorAction(printQueueId: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    await markPrintQueueError(printQueueId);
  });
}

// Un-sticks a claimed job back to 'Pending' when the physical print
// succeeded but the follow-up "mark done" write failed — see
// revertPrintQueueJobToPending's own comment for why this is needed now
// that claimPrintQueueJobAction moves a row out of 'Pending' up front.
export async function revertPrintQueueJobToPendingAction(printQueueId: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    await revertPrintQueueJobToPending(printQueueId);
  });
}

export async function getPrintQueueHistoryAction(filters: {
  dateFrom: string;
  dateTo: string;
  status?: PrintQueueHistoryRow["status"];
}): Promise<ActionResult<PrintQueueHistoryRow[]>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    return getPrintQueueHistory(filters);
  });
}

export async function cancelPrintQueueJobAction(printQueueId: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    const cancelled = await cancelPrintQueueJob(printQueueId);
    if (!cancelled) throw new AppError("Job ini sudah tidak bisa dibatalkan (statusnya sudah berubah).");
  });
}

export async function reorderPendingPrintQueueAction(orderedIds: number[]): Promise<ActionResult<void>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    await reorderPendingPrintQueue(orderedIds);
  });
}

export async function retryPrintQueueJobAction(printQueueId: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    await retryPrintQueueJob(printQueueId);
  });
}

export async function getPrintFormatSettingsAction(): Promise<ActionResult<PrintFormatSettings>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    return getPrintFormatSettings();
  });
}

export async function setPrintFormatSettingsAction(input: PrintFormatSettings): Promise<ActionResult<void>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    await setPrintFormatSettings(input);
  });
}

export async function enqueueManualReprintAction(jadwalDetailId: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    await enqueueManualReprint(jadwalDetailId);
  });
}

export async function getSalesInvoiceForViewAction(invoiceToken: string): Promise<ActionResult<PublicInvoice | null>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    return getInvoiceByToken(invoiceToken);
  });
}

export async function getThermalReceiptDataAction(salesInvoiceId: string): Promise<ActionResult<ThermalReceiptData>> {
  return runAction(async () => {
    const session = await requireModuleAccess("delivery");
    return getThermalReceiptData(salesInvoiceId, session.user.name ?? "-");
  });
}

// Jual Ulang Es Retur di Rute — dispatcher (desktop) surface. Gated with
// requireModuleAccess("delivery"), the same guard every other
// mutation/data-writing action in this file already uses (e.g.
// createArmadaActivityAction, saveDriverProfileAction, createVehicleCheckAction,
// the print-queue actions below). getStopDeliveryProofAction just above is
// read-only and, like several other read-only actions in this file
// (getJadwalDetailAction, getDriverPositionAction, getIstirahatForJadwalAction),
// carries no explicit gate of its own — but the three jualUlang* actions below
// create/mutate real SO/DO/SI financial documents, so they follow the
// requireModuleAccess("delivery") convention used by every other
// state-changing action here rather than that no-guard read-only pattern.
export async function getSisaReturTersediaAction(jadwalId: number): Promise<ActionResult<SisaReturRow[]>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    return getSisaReturTersedia(jadwalId);
  });
}

export async function jualUlangDalamRuteAction(
  stopDeliveryItemId: number,
  targetJadwalDetailId: number,
  qty: number
): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireModuleAccess("delivery");
    await jualUlangDalamRute(stopDeliveryItemId, targetJadwalDetailId, qty, Number(session.user.id), "DISPATCHER");
    revalidatePath("/mkesindo/delivery");
  });
}

export async function jualUlangLuarRuteAction(
  stopDeliveryItemId: number,
  businessPartnerId: string,
  qty: number,
  jadwalId: number
): Promise<ActionResult<{ salesOrderId: string }>> {
  return runAction(async () => {
    const session = await requireModuleAccess("delivery");
    const result = await jualUlangLuarRute(stopDeliveryItemId, businessPartnerId, qty, jadwalId, Number(session.user.id), "DISPATCHER");
    revalidatePath("/mkesindo/delivery");
    return result;
  });
}

export async function jualUlangRetailAction(
  stopDeliveryItemId: number,
  qty: number,
  lokasiLat: number,
  lokasiLng: number,
  jadwalId: number
): Promise<ActionResult<{ salesOrderId: string }>> {
  return runAction(async () => {
    const session = await requireModuleAccess("delivery");
    const result = await jualUlangRetail(stopDeliveryItemId, qty, lokasiLat, lokasiLng, jadwalId, Number(session.user.id), "DISPATCHER");
    revalidatePath("/mkesindo/delivery");
    return result;
  });
}

// GPS Kendaraan (Hino Connect / SoloFleet) — read/sync actions for the
// vehicle-position panel (Task 12) and the delivery page's initial fetch
// (Task 13). Follows the requireModuleAccess("delivery") convention used by
// every other action in this file.
//
// Client-side polling only — this project has no server cron.
// TODO(user, reminder requested 2026-09-26): migrate to a server-side
// scheduled sync (API route + external scheduler) so positions keep
// updating when no one has the tab open.
export async function syncVehicleGpsPositionsAction(): Promise<ActionResult<ProviderSyncStatus[]>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    return syncVehicleGpsPositions();
  });
}

export async function getVehiclePositionsAction(): Promise<ActionResult<VehiclePositionRow[]>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    return getLatestVehiclePositions(await getMkesindoPerusahaanId());
  });
}

// Validasi Rute's fallback truck position for a Jadwal en route when the
// driver app has sent no ping — see getLatestArmadaPosition. Also pulls fresh
// pings from the GPS providers first, so the dialog no longer depends on the
// GPS Kendaraan tab being open to stay current. Throttled process-wide: many
// open dialogs (or the GPS tab polling too) trigger at most one provider
// sync per GPS_SYNC_MIN_INTERVAL_MS.
const GPS_SYNC_MIN_INTERVAL_MS = 25_000;
let lastGpsSyncStartedAt = 0;

export async function getLatestArmadaPositionAction(armadaId: number): Promise<ActionResult<VehiclePositionRow | null>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    if (Date.now() - lastGpsSyncStartedAt >= GPS_SYNC_MIN_INTERVAL_MS) {
      lastGpsSyncStartedAt = Date.now();
      try {
        await syncVehicleGpsPositions();
      } catch (err) {
        console.warn("[armada-gps] Sinkron dari Validasi Rute gagal:", err instanceof Error ? err.message : err);
      }
    }
    return getLatestArmadaPosition(await getMkesindoPerusahaanId(), armadaId);
  });
}

export async function getVehicleTrailAction(armadaId: number, hoursBack: number): Promise<ActionResult<VehicleTrailPoint[]>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    return getVehicleTrail(await getMkesindoPerusahaanId(), armadaId, hoursBack);
  });
}

// Jejak per perangkat (bukan per armada) untuk panel info GPS Kendaraan —
// juga jalan untuk alat yang belum terhubung ke Armada, dan SoloFleet dibaca
// dari riwayat provider (lengkap) alih-alih ping tersimpan.
export async function getDeviceTrailAction(
  provider: string,
  externalVehicleId: string,
  hoursBack: number
): Promise<ActionResult<VehicleTrailPoint[]>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    if (!(JAM_JEJAK as readonly number[]).includes(hoursBack)) throw new AppError("Rentang riwayat tidak valid");
    const perusahaanId = await getMkesindoPerusahaanId();
    const v = (await getLatestVehiclePositions(perusahaanId)).find(
      (p) => p.provider === provider && p.externalVehicleId === externalVehicleId
    );
    if (!v) throw new AppError("Kendaraan tidak ditemukan");
    return ambilJejakPerangkat(perusahaanId, v, hoursBack);
  });
}

// Powers the GPS Kendaraan tooltip's operational-status line ("Dalam
// Pengiriman ke: <mitra>", dsb) — returned as a plain array (not a Map)
// since that's what crosses the server action boundary cleanly; the client
// rebuilds a Map keyed by armadaId.
export async function getArmadaOperationalStatusesAction(
  armadaIds: number[]
): Promise<ActionResult<{ armadaId: number; status: ArmadaOperationalStatus }[]>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    const statuses = await getArmadaOperationalStatuses(armadaIds, getBusinessDateISO());
    return [...statuses.entries()].map(([armadaId, status]) => ({ armadaId, status }));
  });
}

// Rute rencana Jadwal aktif tiap armada untuk peta GPS Kendaraan — semua
// digambar sekaligus (warna per armada) di samping jejak GPS supaya
// penyimpangan jalur terlihat. Armada tanpa Jadwal Terbit yang belum
// kembali tidak ikut dikembalikan. Satu armada gagal tidak menggagalkan
// yang lain.
export async function getRuteAktifArmadaListAction(
  armadaIds: number[]
): Promise<ActionResult<{ armadaId: number; rute: RuteAktifArmada }[]>> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    const ids = [...new Set(armadaIds)].filter((id) => Number.isInteger(id) && id > 0);
    if (ids.length > 60) throw new AppError("Terlalu banyak armada");
    const businessDate = getBusinessDateISO();
    const hasil = await Promise.all(
      ids.map(async (armadaId) => {
        try {
          const rute = await getRuteAktifArmada(armadaId, businessDate);
          return rute ? { armadaId, rute } : null;
        } catch (err) {
          console.warn(`[rute-aktif-armada] armada ${armadaId} gagal:`, err instanceof Error ? err.message : err);
          return null;
        }
      })
    );
    return hasil.filter((h): h is { armadaId: number; rute: RuteAktifArmada } => h != null);
  });
}

// Penetapan manual perangkat GPS → Armada dashpmp dari halaman GPS
// Kendaraan (mengalahkan cocok plat; lihat armada_gps_penetapan). Butuh hak
// ubah modul Pengiriman.
async function requireUbahPengiriman() {
  const session = await requireModuleAccess("delivery");
  if (!canAccessAllPT(session.user) && session.user.permissions?.delivery?.canEdit !== true) {
    throw new AppError("Anda tidak punya hak ubah modul Pengiriman.");
  }
  return session;
}

function cekProvider(provider: string): VehiclePositionRow["provider"] {
  if (provider !== "hino" && provider !== "solofleet") throw new AppError("Provider GPS tidak dikenal.");
  return provider;
}

export async function tetapkanGpsArmadaAction(input: {
  provider: string;
  externalVehicleId: string;
  armadaId: number;
}): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireUbahPengiriman();
    const provider = cekProvider(input.provider);
    if (!input.externalVehicleId) throw new AppError("Perangkat GPS tidak valid.");
    const armada = (await getArmadaList()).find((a) => a.ArmadaID === input.armadaId);
    if (!armada) throw new AppError("Armada tidak ditemukan.");
    await tetapkanGpsArmada(
      await getMkesindoPerusahaanId(),
      provider,
      input.externalVehicleId,
      armada.ArmadaID,
      session.user.name ?? session.user.email ?? null
    );
    revalidatePath("/mkesindo/delivery");
  });
}

export async function lepasGpsArmadaAction(input: {
  provider: string;
  externalVehicleId: string;
}): Promise<ActionResult<void>> {
  return runAction(async () => {
    await requireUbahPengiriman();
    const provider = cekProvider(input.provider);
    const byPlate = new Map(
      (await getArmadaList()).filter((a) => a.PlatNomor).map((a) => [normalizePlate(a.PlatNomor ?? ""), a.ArmadaID])
    );
    await lepasGpsArmada(
      await getMkesindoPerusahaanId(),
      provider,
      input.externalVehicleId,
      (plat) => byPlate.get(plat) ?? null
    );
    revalidatePath("/mkesindo/delivery");
  });
}

// Jejak aktual GPS tiap armada sejak jam berangkat Jadwal aktifnya — untuk
// melihat di peta GPS Kendaraan ke mana saja armada melenceng dari rute
// rencana. `sejak` dibatasi maksimal 24 jam ke belakang.
export async function getJejakAktualArmadaListAction(
  items: { armadaId: number; sejak: string }[]
): Promise<
  ActionResult<{ armadaId: number; titik: [number, number][]; waktu: number[]; kecepatan: (number | null)[] }[]>
> {
  return runAction(async () => {
    await requireModuleAccess("delivery");
    if (items.length > 60) throw new AppError("Terlalu banyak armada");
    const perusahaanId = await getMkesindoPerusahaanId();
    const batasBawah = Date.now() - 24 * 60 * 60 * 1000;
    return Promise.all(
      items
        .filter((it) => Number.isInteger(it.armadaId) && it.armadaId > 0 && !Number.isNaN(Date.parse(it.sejak)))
        .map(async (it) => ({
          armadaId: it.armadaId,
          ...(await getJejakArmadaSejak(perusahaanId, it.armadaId, new Date(Math.max(Date.parse(it.sejak), batasBawah)))),
        }))
    );
  });
}
