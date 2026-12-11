// Logika bersama GPS Kendaraan PT Es Balok (PMPutra/PMPersada/PMPakis).
// Tiap PT punya actions.ts sendiri yang memanggil guard aksesnya lalu
// meneruskan ke sini — sengaja BUKAN "use server", supaya `kode` tidak
// pernah bisa dipilih bebas dari klien (pola penjualan-es-balok-handlers).
import { AppError } from "@/lib/action-result";
import { getPgPool } from "@/lib/pg";
import { syncEsBalokGps, type ProviderSyncStatus } from "@/lib/gps-providers/sync";
import { resolveGpsKredensial } from "@/lib/queries/gps-kendaraan-kredensial";
import { ambilJejakAktual } from "@/lib/gps-providers/riwayat";
import { koreksiZonaWaktu } from "@/lib/queries/jejak-armada";
import {
  getDeviceTrail,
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

const JAM_RIWAYAT = new Set([1, 6, 24]);

async function perusahaanIdDari(kode: string): Promise<number> {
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

// Jejak diambil dari riwayat SoloFleet sendiri (sama dengan rute aktual
// Validasi Rute) — ping yang kita simpan hanya terkumpul selama halaman
// GPS terbuka, jadi bolong. Ping tersimpan jadi cadangan bila provider gagal.
export async function muatJejakPerangkatEsBalok(
  kode: string,
  externalVehicleId: string,
  jam: number
): Promise<VehicleTrailPoint[]> {
  if (!JAM_RIWAYAT.has(jam)) throw new AppError("Rentang riwayat tidak valid");
  if (!/^[\w.-]{1,64}$/.test(externalVehicleId)) throw new AppError("Kendaraan tidak valid");
  const perusahaanId = await perusahaanIdDari(kode);
  const tersimpan = () => getDeviceTrail(perusahaanId, "solofleet", externalVehicleId, jam);
  const plat = (await getLatestVehiclePositions(perusahaanId)).find(
    (v) => v.provider === "solofleet" && v.externalVehicleId === externalVehicleId
  )?.plateRaw;
  if (!plat) return tersimpan();
  const sampai = new Date();
  const dari = new Date(sampai.getTime() - jam * 3600_000);
  try {
    const jejak = await ambilJejakAktual(perusahaanId, plat, dari, sampai);
    if (!jejak || jejak.titik.length < 2) return tersimpan();
    return koreksiZonaWaktu(jejak.sumber, jejak.titik, sampai).map((t) => ({
      latitude: t.lat,
      longitude: t.lng,
      recordedAt: new Date(t.t ?? sampai.getTime()).toISOString(),
    }));
  } catch (err) {
    console.warn("[gps-es-balok] riwayat SoloFleet gagal, pakai ping tersimpan:", err instanceof Error ? err.message : err);
    return tersimpan();
  }
}
