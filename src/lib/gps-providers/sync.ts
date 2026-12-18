// Sync orchestration for the GPS Kendaraan feature — runs both providers
// (Hino Connect, SoloFleet) per cycle, isolating each one's failure so that
// one provider's broken credentials or downed API never blocks the other's
// data from landing in armada_gps_riwayat. Consumed by Task 10's
// syncVehicleGpsPositionsAction.

import { hinoConnectProvider } from "@/lib/gps-providers/hino-connect";
import { solofleetProvider } from "@/lib/gps-providers/solofleet";
import { normalizePlate } from "@/lib/gps-providers/types";
import { getArmadaList } from "@/lib/queries/armada";
import { insertVehiclePositions, cleanupOldVehiclePositions, getPenetapanGps } from "@/lib/queries/armada-gps";
import { getMkesindoPerusahaanId } from "@/lib/queries/perusahaan";

export interface ProviderSyncStatus {
  provider: "hino" | "solofleet";
  ok: boolean;
  error: string | null;
  syncedAt: string;
}

export async function syncVehicleGpsPositions(): Promise<ProviderSyncStatus[]> {
  // Only MKEsindo has the /mkesindo/delivery Armada dashboard today, so
  // that's the only PT whose vehicles this sync can match against. When
  // GPS Kendaraan is extended to another PT's delivery page, this becomes a
  // loop over each PT that has the feature (each with its own Armada list
  // and its own perusahaan_id passed to fetchPositions/resolveGpsKredensial).
  //
  // Resolved outside the per-provider try/catch below but guarded on its
  // own: a failure here (missing perusahaan seed row, DB hiccup) can't be
  // isolated to "one provider" the way a login/fetch failure can — neither
  // provider can even be attempted without it — so both providers are
  // reported failed with the same error rather than letting the whole
  // function throw and skip the (still-independent) retention cleanup below.
  const providers = [hinoConnectProvider, solofleetProvider];
  let perusahaanId: number;
  try {
    perusahaanId = await getMkesindoPerusahaanId();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const syncedAt = new Date().toISOString();
    await cleanupOldVehiclePositions();
    return providers.map((p) => ({ provider: p.provider, ok: false, error: message, syncedAt }));
  }

  // Step 1: build the plate -> armadaId map once per sync, from the live
  // ERP Armada list (MSSQL), skipping rows with a blank/null PlatNomor.
  const armadaList = await getArmadaList();
  const armadaByPlate = new Map(
    armadaList
      .filter((a) => a.PlatNomor)
      .map((a) => [normalizePlate(a.PlatNomor ?? ""), a.ArmadaID])
  );

  // Penetapan manual dari halaman GPS Kendaraan mengalahkan cocok plat.
  // Gagal baca (mis. tabel belum dibuat di server ini) tidak boleh
  // menghentikan sinkron — jatuh ke cocok plat saja.
  const penetapan = await getPenetapanGps(perusahaanId).catch((err) => {
    console.warn("[gps-sync] Gagal membaca armada_gps_penetapan:", err instanceof Error ? err.message : err);
    return new Map<string, number>();
  });

  // Step 2: run both providers in isolated try/catch — one provider's
  // failure must never block the other's.
  const statuses: ProviderSyncStatus[] = [];
  for (const p of providers) {
    try {
      const positions = await p.fetchPositions(perusahaanId);
      await insertVehiclePositions(positions, armadaByPlate, perusahaanId, penetapan);
      statuses.push({ provider: p.provider, ok: true, error: null, syncedAt: new Date().toISOString() });
    } catch (err) {
      statuses.push({
        provider: p.provider,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        syncedAt: new Date().toISOString(),
      });
    }
  }
  await cleanupOldVehiclePositions();
  return statuses;
}

// GPS Kendaraan PT Es Balok (PMPutra/PMPersada/PMPakis): satu akun SoloFleet
// per PT (gps_kendaraan_kredensial per perusahaan_id). Kendaraan belum
// dicocokkan ke Armada (Es Balok belum punya tabel Armada di dashboard), jadi
// armada_id selalu NULL; halaman membaca per perangkat. Throttle per PT
// supaya beberapa tab terbuka tidak login ke SoloFleet berkali-kali.
const SINKRON_ES_BALOK_MIN_MS = 30_000;
const sinkronTerakhir = new Map<number, number>();

export async function syncEsBalokGps(perusahaanId: number): Promise<ProviderSyncStatus> {
  const sekarang = Date.now();
  if (sekarang - (sinkronTerakhir.get(perusahaanId) ?? 0) < SINKRON_ES_BALOK_MIN_MS) {
    return { provider: "solofleet", ok: true, error: null, syncedAt: new Date(sinkronTerakhir.get(perusahaanId)!).toISOString() };
  }
  sinkronTerakhir.set(perusahaanId, sekarang);
  try {
    const positions = await solofleetProvider.fetchPositions(perusahaanId);
    await insertVehiclePositions(positions, new Map(), perusahaanId);
    await cleanupOldVehiclePositions();
    return { provider: "solofleet", ok: true, error: null, syncedAt: new Date().toISOString() };
  } catch (err) {
    // Gagal = boleh dicoba lagi segera (mis. kredensial baru saja diisi).
    sinkronTerakhir.delete(perusahaanId);
    return {
      provider: "solofleet",
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      syncedAt: new Date().toISOString(),
    };
  }
}
