"use server";

import { revalidatePath } from "next/cache";
import { requireSatpam } from "@/lib/require-access";
import { AppError, runAction, type ActionResult } from "@/lib/action-result";
import {
  PATROLI_TITIK_LIST,
  getActivePatroliSesi,
  getPatroliRiwayat,
  createPatroliSesi,
  addPatroliFoto,
  selesaiPatroliSesi,
  type PatroliSesiDetail,
  type PatroliSesiRingkas,
} from "@/lib/queries/satpam-patroli";
import { getSatpamOnDutyNowAction } from "@/app/mkesindo/(dashboard)/keamanan/actions";
import { ptBalokUntukSatpam } from "@/lib/satpam-antrean-gabungan";
import { currentEskristalKode } from "@/lib/tenant-request";
import { eskristalKode } from "@/lib/tenant";
import { perusahaanIdDari } from "@/lib/gps-es-balok-handlers";
import { syncEsBalokGps, syncVehicleGpsPositions } from "@/lib/gps-providers/sync";
import { normalizePlate } from "@/lib/gps-providers/types";
import { getLatestVehiclePositions } from "@/lib/queries/armada-gps";
import { getCekBalok, getKepalaRitBalok, simpanCekBalok } from "@/lib/queries/satpam-inspeksi-balok";
import {
  jenisFotoWajib,
  PSI_MAKS,
  PSI_MIN,
  type FuelBar,
  type TekananBan,
  type VehicleCheckPhoto,
  type VehicleCheckRow,
  type VehicleCheckTipe,
} from "@/lib/vehicle-check-types";
import {
  getTamuDiDalam,
  getTamuRiwayat,
  getTamuById,
  createTamuMasuk,
  recordTamuKeluar,
  type TamuKunjunganRow,
} from "@/lib/queries/satpam-tamu";

export async function startPatroliSesiAction(): Promise<ActionResult<{ sesiId: number }>> {
  return runAction(async () => {
    const session = await requireSatpam();
    const akunId = Number(session.user.id);

    const existing = await getActivePatroliSesi(akunId);
    if (existing) {
      throw new AppError("Anda sudah punya sesi Patroli yang sedang berjalan.");
    }

    const onDutyResult = await getSatpamOnDutyNowAction();
    const onDutyRow = onDutyResult.success ? onDutyResult.data.find((r) => r.satpamAkunId === akunId) : undefined;

    const sesiId = await createPatroliSesi({
      satpamAkunId: akunId,
      shiftType: onDutyRow?.shiftType ?? null,
      tanggalUsahaShift: onDutyRow?.tanggalUsaha ?? null,
    });
    revalidatePath("/mkesindo/satpam-app/patroli");
    return { sesiId };
  });
}

export async function getActivePatroliSesiAction(): Promise<ActionResult<PatroliSesiDetail | null>> {
  return runAction(async () => {
    const session = await requireSatpam();
    return getActivePatroliSesi(Number(session.user.id));
  });
}

export async function getPatroliRiwayatAction(): Promise<ActionResult<PatroliSesiRingkas[]>> {
  return runAction(async () => {
    const session = await requireSatpam();
    return getPatroliRiwayat(Number(session.user.id));
  });
}

export async function addPatroliFotoAction(input: {
  sesiId: number;
  titikPatroli: string | null;
  keterangan: string | null;
  fotoPath: string;
  latitude: number | null;
  longitude: number | null;
}): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireSatpam();
    const sesi = await getActivePatroliSesi(Number(session.user.id));
    if (!sesi || sesi.sesiId !== input.sesiId) {
      throw new AppError("Sesi Patroli tidak ditemukan atau sudah selesai.");
    }
    if (input.titikPatroli === null && !input.keterangan?.trim()) {
      throw new AppError("Foto Tambahan wajib diberi keterangan.");
    }
    await addPatroliFoto(input);
    revalidatePath("/mkesindo/satpam-app/patroli");
  });
}

export async function selesaiPatroliSesiAction(sesiId: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireSatpam();
    const sesi = await getActivePatroliSesi(Number(session.user.id));
    if (!sesi || sesi.sesiId !== sesiId) {
      throw new AppError("Sesi Patroli tidak ditemukan atau sudah selesai.");
    }
    const titikTerisi = new Set(sesi.fotos.map((f) => f.titikPatroli).filter((t): t is string => t !== null));
    const belumLengkap = PATROLI_TITIK_LIST.filter((t) => !titikTerisi.has(t));
    if (belumLengkap.length > 0) {
      throw new AppError(`Masih ada ${belumLengkap.length} titik yang belum difoto: ${belumLengkap.join(", ")}.`);
    }
    await selesaiPatroliSesi(sesiId);
    revalidatePath("/mkesindo/satpam-app/patroli");
  });
}

export async function createTamuMasukAction(input: {
  namaTamu: string;
  asalInstansi: string | null;
  tujuanKunjungan: string;
  dikunjungi: string;
  nomorKendaraan: string | null;
  fotoPath: string;
  latitude: number | null;
  longitude: number | null;
}): Promise<ActionResult<{ kunjunganId: number }>> {
  return runAction(async () => {
    await requireSatpam();
    const namaTamu = input.namaTamu.trim();
    const tujuanKunjungan = input.tujuanKunjungan.trim();
    const dikunjungi = input.dikunjungi.trim();
    if (!namaTamu || !tujuanKunjungan || !dikunjungi) {
      throw new AppError("Nama Tamu, Tujuan Kunjungan, dan Dikunjungi wajib diisi.");
    }
    const kunjunganId = await createTamuMasuk({
      namaTamu,
      asalInstansi: input.asalInstansi?.trim() || null,
      tujuanKunjungan,
      dikunjungi,
      nomorKendaraan: input.nomorKendaraan?.trim() || null,
      fotoMasukPath: input.fotoPath,
      latitude: input.latitude,
      longitude: input.longitude,
    });
    revalidatePath("/mkesindo/satpam-app/tamu");
    return { kunjunganId };
  });
}

export async function getTamuDiDalamAction(): Promise<ActionResult<TamuKunjunganRow[]>> {
  return runAction(async () => {
    await requireSatpam();
    return getTamuDiDalam();
  });
}

export async function getTamuRiwayatAction(): Promise<ActionResult<TamuKunjunganRow[]>> {
  return runAction(async () => {
    await requireSatpam();
    return getTamuRiwayat();
  });
}

export async function getTamuByIdAction(kunjunganId: number): Promise<ActionResult<TamuKunjunganRow | null>> {
  return runAction(async () => {
    await requireSatpam();
    return getTamuById(kunjunganId);
  });
}

export async function recordTamuKeluarAction(input: {
  kunjunganId: number;
  fotoPath: string;
  latitude: number | null;
  longitude: number | null;
}): Promise<ActionResult<void>> {
  return runAction(async () => {
    await requireSatpam();
    await recordTamuKeluar(input.kunjunganId, input.fotoPath, input.latitude, input.longitude);
    revalidatePath("/mkesindo/satpam-app/tamu");
  });
}

// ---- Inspeksi kendaraan Es Balok (antrean gabungan lintas PT) ----
// PT hanya boleh salah satu PT_BALOK_SATPAM yang dijaga tenant ini — tidak
// bisa dipilih bebas dari klien.
async function ptBalokSah(pt: string) {
  const daftar = await ptBalokUntukSatpam();
  const cocok = daftar.find((p) => p.kode === pt);
  if (!cocok) throw new AppError("PT ini tidak termasuk gerbang yang dijaga Satpam.");
  return cocok.kode;
}

export async function createVehicleCheckBalokAction(
  pt: string,
  input: {
    ritId: string;
    tipe: VehicleCheckTipe;
    odometerKM: number;
    fuelBar: FuelBar;
    muatanQty: number;
    remark: string | null;
    photos: VehicleCheckPhoto[];
    tekananBan?: TekananBan[];
  }
): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await requireSatpam();
    const kode = await ptBalokSah(pt);
    const fotoWajib = jenisFotoWajib(input.tipe);
    const fotoMasuk = new Set(input.photos.map((p) => p.jenisFoto));
    if (input.photos.length !== fotoWajib.length || fotoWajib.some((j) => !fotoMasuk.has(j))) {
      throw new AppError(
        input.tipe === "BERANGKAT" ? "Semua 6 foto kendaraan dan foto tekanan ban wajib diisi." : "Semua 6 foto kendaraan wajib diisi."
      );
    }
    if (!(input.odometerKM > 0)) throw new AppError("Odometer wajib diisi dengan angka yang valid.");
    if (!(Number.isInteger(input.fuelBar) && input.fuelBar >= 0 && input.fuelBar <= 4)) throw new AppError("Fuel Meter wajib diisi.");
    if (!(input.muatanQty >= 0)) throw new AppError("Jumlah muatan wajib diisi dengan angka 0 atau lebih.");
    const ban = input.tipe === "BERANGKAT" ? (input.tekananBan ?? []) : [];
    if (input.tipe === "BERANGKAT" && (ban.length === 0 || ban.some((b) => !(b.psi >= PSI_MIN && b.psi <= PSI_MAKS)))) {
      throw new AppError(`Tekanan semua ban wajib diisi (${PSI_MIN}–${PSI_MAKS} PSI).`);
    }

    const rit = await getKepalaRitBalok(kode, input.ritId);
    if (!rit) throw new AppError("Pengiriman tidak ditemukan atau sudah dihapus di ERP.");
    if (rit.sudahCek.includes(input.tipe)) {
      throw new AppError(input.tipe === "BERANGKAT" ? "Cek Berangkat rit ini sudah dicatat." : "Cek Datang rit ini sudah dicatat.");
    }
    if (input.tipe === "BERANGKAT" && rit.hangus) {
      throw new AppError("Armada pengiriman ini sudah berangkat tanpa inspeksi — inspeksi dianggap hangus.");
    }
    if (input.tipe === "DATANG" && !rit.sudahCek.includes("BERANGKAT")) {
      throw new AppError("Cek Datang hanya bisa setelah Cek Berangkat.");
    }
    try {
      await simpanCekBalok(kode, {
        ...input,
        kendaraanId: rit.kendaraanId || null,
        tekananBan: ban,
        userId: String(session.user.id),
        userNama: session.user.name ?? session.user.username ?? null,
      });
    } catch (err) {
      // Dua satpam menyimpan bersamaan → UNIQUE (PenjadwalanID, Tipe).
      if (err instanceof Error && /UQ_DashboardVehicleCheckBalok/.test(err.message)) {
        throw new AppError("Cek ini baru saja dicatat oleh satpam lain.");
      }
      throw err;
    }
    revalidatePath("/mkesindo/satpam-app");
  });
}

export async function getCekBalokSatpamAction(pt: string, vehicleCheckId: number): Promise<ActionResult<VehicleCheckRow | null>> {
  return runAction(async () => {
    await requireSatpam();
    return getCekBalok(await ptBalokSah(pt), vehicleCheckId);
  });
}

// ---- Posisi armada saat ini (tombol Posisi di kartu antrean) ----
// Dicocokkan lewat plat nomor ke posisi GPS terakhir (SoloFleet/Hino) PT itu.
// Sinkron ke provider di-throttle: Es Balok oleh syncEsBalokGps, Es Kristal
// di sini (satu sinkron per POSISI_SINKRON_MIN_MS untuk semua satpam).
export interface PosisiArmadaSatpam {
  latitude: number;
  longitude: number;
  recordedAt: string;
  speedKmh: number | null;
  heading: number | null;
  /** Posisi terakhir lebih dari 15 menit lalu (ikon armada abu-abu). */
  usang: boolean;
  lokasi: string | null;
  mesin: boolean | null;
}

const POSISI_SINKRON_MIN_MS = 30_000;
let posisiSinkronTerakhir = 0;

export async function getPosisiArmadaSatpamAction(pt: string, plat: string): Promise<ActionResult<PosisiArmadaSatpam | null>> {
  return runAction(async () => {
    await requireSatpam();
    if (!/^[\w .-]{1,32}$/.test(plat)) throw new AppError("Plat nomor tidak valid.");
    const balok = (await ptBalokUntukSatpam()).some((p) => p.kode === pt);
    const kodeEk = await currentEskristalKode();
    if (!balok && pt !== kodeEk) throw new AppError("PT ini tidak termasuk gerbang yang dijaga Satpam.");
    const perusahaanId = await perusahaanIdDari(pt);
    try {
      if (balok) await syncEsBalokGps(perusahaanId);
      else if (pt === eskristalKode() && Date.now() - posisiSinkronTerakhir >= POSISI_SINKRON_MIN_MS) {
        posisiSinkronTerakhir = Date.now();
        await syncVehicleGpsPositions();
      }
    } catch (err) {
      console.warn("[satpam] sinkron GPS gagal:", err instanceof Error ? err.message : err);
    }
    const kunci = normalizePlate(plat);
    const v = (await getLatestVehiclePositions(perusahaanId)).find((p) => normalizePlate(p.plateRaw) === kunci);
    if (!v) return null;
    return {
      latitude: v.latitude,
      longitude: v.longitude,
      recordedAt: v.recordedAt,
      speedKmh: v.speedKmh,
      heading: v.heading,
      usang: Date.now() - Date.parse(v.recordedAt) > 15 * 60_000,
      lokasi: v.rincian.lokasi,
      mesin: v.rincian.mesin,
    };
  });
}
