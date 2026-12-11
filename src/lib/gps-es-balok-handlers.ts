// Logika bersama GPS Kendaraan PT Es Balok (PMPutra/PMPersada/PMPakis).
// Tiap PT punya actions.ts sendiri yang memanggil guard aksesnya lalu
// meneruskan ke sini — sengaja BUKAN "use server", supaya `kode` tidak
// pernah bisa dipilih bebas dari klien (pola penjualan-es-balok-handlers).
import { AppError } from "@/lib/action-result";
import { getPgPool } from "@/lib/pg";
import { syncEsBalokGps, type ProviderSyncStatus } from "@/lib/gps-providers/sync";
import { resolveGpsKredensial } from "@/lib/queries/gps-kendaraan-kredensial";
import { ambilJejakPerangkat, JAM_JEJAK } from "@/lib/jejak-perangkat";
import {
  getLatestVehiclePositions,
  type VehiclePositionRow,
  type VehicleTrailPoint,
} from "@/lib/queries/armada-gps";

export interface GpsEsBalok {
  // false = akun SoloFleet PT ini belum diisi di /grup/perusahaan.
  adaKredensial: boolean;
  sinkron: ProviderSyncStatus | null;
  posisi: VehiclePositionRow[];
}

export async function perusahaanIdDari(kode: string): Promise<number> {
  const row = (await getPgPool().query<{ id: number }>(`SELECT id FROM perusahaan WHERE kode = $1`, [kode])).rows[0];
  if (!row) throw new AppError(`Perusahaan "${kode}" tidak ditemukan di direktori.`);
  return row.id;
}

// sinkron=false: hanya baca posisi tersimpan (render awal halaman supaya
// tidak menunggu login SoloFleet); klien lalu memanggil dengan sinkron=true.
export async function muatGpsEsBalok(kode: string, sinkron: boolean): Promise<GpsEsBalok> {
  const perusahaanId = await perusahaanIdDari(kode);
  const adaKredensial = (await resolveGpsKredensial(perusahaanId, "solofleet")) != null;
  const status = adaKredensial && sinkron ? await syncEsBalokGps(perusahaanId) : null;
  return { adaKredensial, sinkron: status, posisi: await getLatestVehiclePositions(perusahaanId) };
}

export async function muatJejakPerangkatEsBalok(
  kode: string,
  externalVehicleId: string,
  jam: number
): Promise<VehicleTrailPoint[]> {
  if (!(JAM_JEJAK as readonly number[]).includes(jam)) throw new AppError("Rentang riwayat tidak valid");
  if (!/^[\w.-]{1,64}$/.test(externalVehicleId)) throw new AppError("Kendaraan tidak valid");
  const perusahaanId = await perusahaanIdDari(kode);
  const v = (await getLatestVehiclePositions(perusahaanId)).find(
    (p) => p.provider === "solofleet" && p.externalVehicleId === externalVehicleId
  );
  if (!v) throw new AppError("Kendaraan tidak ditemukan");
  return ambilJejakPerangkat(perusahaanId, v, jam);
}
