import { getPgPool } from "@/lib/pg";
import { normalizePlate, type NormalizedVehiclePosition } from "@/lib/gps-providers/types";
import { rincianDariPayload, type RincianKendaraan } from "@/lib/gps-providers/rincian";

const RETENTION_DAYS = 14;

export interface VehiclePositionRow {
  armadaId: number | null;
  provider: "hino" | "solofleet";
  externalVehicleId: string;
  plateRaw: string;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  heading: number | null;
  recordedAt: string; // ISO
  // Panel info melayang GPS Kendaraan (driver, lokasi, km hari ini, ...).
  rincian: RincianKendaraan;
  // true = armadaId berasal dari penetapan manual (armada_gps_penetapan),
  // bukan cocok plat. Hanya diisi getLatestVehiclePositions.
  ditetapkanManual?: boolean;
}

export interface VehicleTrailPoint {
  latitude: number;
  longitude: number;
  recordedAt: string; // ISO
  speedKmh: number | null;
}

type BarisPosisi = {
  armada_id: number | null;
  provider: "hino" | "solofleet";
  external_vehicle_id: string;
  plat_nomor_raw: string;
  latitude: number;
  longitude: number;
  speed_kmh: number | null;
  heading: number | null;
  recorded_at: Date;
  ignition_on: boolean | null;
  raw_payload: unknown;
};

function keBarisPosisi(r: BarisPosisi): VehiclePositionRow {
  return {
    armadaId: r.armada_id,
    provider: r.provider,
    externalVehicleId: r.external_vehicle_id,
    plateRaw: r.plat_nomor_raw,
    latitude: r.latitude,
    longitude: r.longitude,
    speedKmh: r.speed_kmh,
    heading: r.heading,
    recordedAt: r.recorded_at.toISOString(),
    rincian: rincianDariPayload(r.provider, r.raw_payload, r.ignition_on),
  };
}

// One row per ping, per provider position. `armadaByPlate` is built by the
// caller (Task 8) from live Armada.PlatNomor (MSSQL ERP) keyed by
// normalizePlate() — looked up here per position so an unmatched plate still
// gets recorded (armada_id NULL) rather than being dropped.
// perusahaanId: PT pemilik akun provider (perusahaan.id di Postgres) —
// sejak 2026-12-11 tabel dipakai MKEsindo + PT Es Balok, tiap kueri baca
// WAJIB menyaring perusahaan_id.
export async function insertVehiclePositions(
  positions: NormalizedVehiclePosition[],
  armadaByPlate: Map<string, number>,
  perusahaanId: number,
  // Penetapan manual (kunciPerangkat → armadaId) mengalahkan cocok plat.
  penetapan: Map<string, number> = new Map()
): Promise<void> {
  const pool = getPgPool();
  for (const position of positions) {
    const armadaId =
      penetapan.get(kunciPerangkat(position.provider, position.externalVehicleId)) ??
      armadaByPlate.get(normalizePlate(position.plateRaw)) ??
      null;
    try {
      await pool.query(
        `INSERT INTO armada_gps_riwayat
           (provider, external_vehicle_id, plat_nomor_raw, plat_nomor_normalized, armada_id,
            latitude, longitude, speed_kmh, heading, ignition_on, recorded_at, raw_payload, perusahaan_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          position.provider,
          position.externalVehicleId,
          position.plateRaw,
          normalizePlate(position.plateRaw),
          armadaId,
          position.latitude,
          position.longitude,
          position.speedKmh,
          position.heading,
          position.ignitionOn,
          position.recordedAtUtc,
          JSON.stringify(position.rawPayload),
          perusahaanId,
        ]
      );
    } catch (err) {
      // One bad row (e.g. an invalid/NaN recorded_at) shouldn't abort the
      // rest of the batch — log and continue with the remaining positions.
      console.warn(
        `[armada-gps] Gagal insert posisi (provider=${position.provider}, externalVehicleId=${position.externalVehicleId}):`,
        err instanceof Error ? err.message : err
      );
    }
  }
}

// Latest ping per distinct physical device — grouped by (provider,
// external_vehicle_id) ALWAYS, never by armada_id. A vehicle tracked by two
// providers at once (both a Hino Connect and a SoloFleet device installed)
// is a real, confirmed case (e.g. two of MKEsindo's trucks) and must show as
// two separate rows/markers, one per provider — the user explicitly asked
// for both sources to stay visible rather than the fresher one silently
// hiding the other. Grouping by device identity alone already guarantees no
// two different physical devices ever collapse into one row, matched or not.
export async function getLatestVehiclePositions(perusahaanId: number): Promise<VehiclePositionRow[]> {
  const pool = getPgPool();
  const result = await pool.query<BarisPosisi>(
    `SELECT DISTINCT ON (provider, external_vehicle_id)
            armada_id, provider, external_vehicle_id, plat_nomor_raw, latitude, longitude, speed_kmh, heading, recorded_at,
            ignition_on, raw_payload
     FROM armada_gps_riwayat
     WHERE perusahaan_id = $1
     ORDER BY provider, external_vehicle_id, recorded_at DESC`,
    [perusahaanId]
  );
  // Terpisah + toleran: server yang belum menjalankan skrip tabel
  // penetapan tetap bisa menampilkan posisi.
  const penetapan = await getPenetapanGps(perusahaanId).catch(() => new Map<string, number>());
  return result.rows.map((r) => ({
    ...keBarisPosisi(r),
    ditetapkanManual: penetapan.has(kunciPerangkat(r.provider, r.external_vehicle_id)),
  }));
}

// Newest ping for ONE armada across all providers — for Validasi Rute's
// truck marker, which only needs "where is this Jadwal's truck now", not the
// per-device rows getLatestVehiclePositions returns. Read-only: the data is
// whatever the GPS Kendaraan sync last wrote, so recordedAt is the caller's
// only signal for how stale it is. Null when the armada has no ping at all
// (not matched by plate, or past the RETENTION_DAYS cleanup).
export async function getLatestArmadaPosition(perusahaanId: number, armadaId: number): Promise<VehiclePositionRow | null> {
  const pool = getPgPool();
  const result = await pool.query<BarisPosisi>(
    `SELECT armada_id, provider, external_vehicle_id, plat_nomor_raw, latitude, longitude, speed_kmh, heading, recorded_at,
            ignition_on, raw_payload
     FROM armada_gps_riwayat
     WHERE perusahaan_id = $1 AND armada_id = $2
     ORDER BY recorded_at DESC
     LIMIT 1`,
    [perusahaanId, armadaId]
  );
  const r = result.rows[0];
  return r ? keBarisPosisi(r) : null;
}

// Every ping in the last `hoursBack` hours for one armada, ordered oldest ->
// newest, ready to draw directly as a Polyline path (same shape as
// akun-lokasi.ts's getMarketingPositionHistory, scoped to a single armada_id
// instead of grouping by account).
export async function getVehicleTrail(perusahaanId: number, armadaId: number, hoursBack: number): Promise<VehicleTrailPoint[]> {
  const pool = getPgPool();
  const result = await pool.query<{
    latitude: number;
    longitude: number;
    recorded_at: Date;
    speed_kmh: number | null;
  }>(
    `SELECT latitude, longitude, recorded_at, speed_kmh
     FROM armada_gps_riwayat
     WHERE perusahaan_id = $1 AND armada_id = $2 AND recorded_at >= now() - ($3 || ' hours')::interval
     ORDER BY recorded_at ASC`,
    [perusahaanId, armadaId, hoursBack]
  );
  return result.rows.map((r) => ({
    latitude: r.latitude,
    longitude: r.longitude,
    recordedAt: r.recorded_at.toISOString(),
    speedKmh: r.speed_kmh,
  }));
}

// Jejak satu PERANGKAT (provider + external_vehicle_id) — untuk PT yang
// kendaraannya belum dicocokkan ke tabel Armada (Es Balok), jadi tidak bisa
// lewat armada_id seperti getVehicleTrail.
export async function getDeviceTrail(
  perusahaanId: number,
  provider: VehiclePositionRow["provider"],
  externalVehicleId: string,
  hoursBack: number
): Promise<VehicleTrailPoint[]> {
  const result = await getPgPool().query<{ latitude: number; longitude: number; recorded_at: Date; speed_kmh: number | null }>(
    `SELECT latitude, longitude, recorded_at, speed_kmh
     FROM armada_gps_riwayat
     WHERE perusahaan_id = $1 AND provider = $2 AND external_vehicle_id = $3
       AND recorded_at >= now() - ($4 || ' hours')::interval
     ORDER BY recorded_at ASC`,
    [perusahaanId, provider, externalVehicleId, hoursBack]
  );
  return result.rows.map((r) => ({
    latitude: r.latitude,
    longitude: r.longitude,
    recordedAt: r.recorded_at.toISOString(),
    speedKmh: r.speed_kmh,
  }));
}

// Called once per sync cycle (Task 8) rather than on a separate schedule —
// same self-cleaning pattern as akun_lokasi's RETENTION_DAYS cleanup, keeping
// the table bounded without a cron job.
export async function cleanupOldVehiclePositions(): Promise<void> {
  const pool = getPgPool();
  await pool.query(`DELETE FROM armada_gps_riwayat WHERE recorded_at < now() - INTERVAL '${RETENTION_DAYS} days'`);
}

// Ringkasan GPS per armada untuk chip "GPS ✓/✗" di kolom armada Papan
// Pengiriman: provider yang terpasang + ping terbaru lintas provider.
// Armada tanpa baris di sini = tidak ada perangkat yang cocok platnya atau
// tidak ada ping dalam RETENTION_DAYS.
export interface ArmadaGpsRingkas {
  armadaId: number;
  providers: string[]; // "hino" | "solofleet"
  terakhir: string; // ISO ping terbaru lintas provider
}

export function ringkasGpsPerArmada(posisi: VehiclePositionRow[]): ArmadaGpsRingkas[] {
  const peta = new Map<number, ArmadaGpsRingkas>();
  for (const p of posisi) {
    if (p.armadaId == null) continue;
    const ada = peta.get(p.armadaId);
    if (!ada) {
      peta.set(p.armadaId, { armadaId: p.armadaId, providers: [p.provider], terakhir: p.recordedAt });
      continue;
    }
    if (!ada.providers.includes(p.provider)) ada.providers.push(p.provider);
    if (Date.parse(p.recordedAt) > Date.parse(ada.terakhir)) ada.terakhir = p.recordedAt;
  }
  return [...peta.values()];
}

// Titik pabrik ditebak dari ping GPS: tempat diam (≤3 km/j) yang didatangi
// paling banyak kendaraan berbeda dalam 7 hari terakhir (dibulatkan ±100 m),
// lalu dipusatkan ke rata-rata ping di sel itu. Dipakai Papan Pengiriman Es
// Balok (lokasi pabrik Es Balok tidak tersimpan di ERP maupun dashboard).
export async function getTitikKumpulKendaraan(perusahaanId: number): Promise<{ lat: number; lng: number; kendaraan: number } | null> {
  const r = await getPgPool().query<{ lat: number; lng: number; kendaraan: number }>(
    `WITH sel AS (
       SELECT round(latitude::numeric, 3) AS la, round(longitude::numeric, 3) AS lo,
              COUNT(DISTINCT external_vehicle_id) AS kendaraan, COUNT(*) AS n
       FROM armada_gps_riwayat
       WHERE perusahaan_id = $1 AND recorded_at >= now() - interval '7 days' AND coalesce(speed_kmh, 0) <= 3
       GROUP BY 1, 2
       ORDER BY kendaraan DESC, n DESC
       LIMIT 1
     )
     SELECT avg(g.latitude)::float8 AS lat, avg(g.longitude)::float8 AS lng, max(sel.kendaraan)::int AS kendaraan
     FROM sel JOIN armada_gps_riwayat g
       ON g.perusahaan_id = $1 AND round(g.latitude::numeric, 3) = sel.la AND round(g.longitude::numeric, 3) = sel.lo
      AND g.recorded_at >= now() - interval '7 days' AND coalesce(g.speed_kmh, 0) <= 3`,
    [perusahaanId]
  );
  const row = r.rows[0];
  return row && row.lat != null && row.kendaraan >= 2 ? row : null;
}

// ── Penetapan manual perangkat GPS → Armada dashpmp ──────────────────────
// Tabel armada_gps_penetapan (scripts/buat-tabel-armada-gps-penetapan.ts).
// Pencocokan plat otomatis tidak menjangkau perangkat Hino yang hanya
// berlabel VIN, atau plat yang ejaannya beda dari Kelola Armada; penetapan
// di sini mengalahkan cocok plat, saat sinkron (insertVehiclePositions) dan
// juga mundur ke riwayat perangkat itu (UPDATE armada_id), sehingga semua
// pembaca berbasis armada_id (Validasi Rute, Papan, jejak) ikut konsisten.

export function kunciPerangkat(provider: string, externalVehicleId: string): string {
  return `${provider}|${externalVehicleId}`;
}

export async function getPenetapanGps(perusahaanId: number): Promise<Map<string, number>> {
  const r = await getPgPool().query<{ provider: string; external_vehicle_id: string; armada_id: number }>(
    `SELECT provider, external_vehicle_id, armada_id FROM armada_gps_penetapan WHERE perusahaan_id = $1`,
    [perusahaanId]
  );
  return new Map(r.rows.map((x) => [kunciPerangkat(x.provider, x.external_vehicle_id), x.armada_id]));
}

export async function tetapkanGpsArmada(
  perusahaanId: number,
  provider: VehiclePositionRow["provider"],
  externalVehicleId: string,
  armadaId: number,
  oleh: string | null
): Promise<void> {
  const client = await getPgPool().connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO armada_gps_penetapan (perusahaan_id, provider, external_vehicle_id, armada_id, ditetapkan_oleh)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (perusahaan_id, provider, external_vehicle_id)
       DO UPDATE SET armada_id = EXCLUDED.armada_id, ditetapkan_oleh = EXCLUDED.ditetapkan_oleh, ditetapkan_pada = now()`,
      [perusahaanId, provider, externalVehicleId, armadaId, oleh]
    );
    await client.query(
      `UPDATE armada_gps_riwayat SET armada_id = $4
       WHERE perusahaan_id = $1 AND provider = $2 AND external_vehicle_id = $3`,
      [perusahaanId, provider, externalVehicleId, armadaId]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Lepas penetapan: perangkat kembali ke pencocokan plat (armadaDariPlat,
// null bila platnya tidak cocok dengan armada mana pun).
export async function lepasGpsArmada(
  perusahaanId: number,
  provider: VehiclePositionRow["provider"],
  externalVehicleId: string,
  armadaDariPlat: (platNormal: string) => number | null
): Promise<void> {
  const pool = getPgPool();
  const plat = await pool.query<{ plat_nomor_normalized: string | null }>(
    `SELECT plat_nomor_normalized FROM armada_gps_riwayat
     WHERE perusahaan_id = $1 AND provider = $2 AND external_vehicle_id = $3
     ORDER BY recorded_at DESC LIMIT 1`,
    [perusahaanId, provider, externalVehicleId]
  );
  const platNormal = plat.rows[0]?.plat_nomor_normalized ?? "";
  const armadaId = platNormal ? armadaDariPlat(platNormal) : null;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `DELETE FROM armada_gps_penetapan WHERE perusahaan_id = $1 AND provider = $2 AND external_vehicle_id = $3`,
      [perusahaanId, provider, externalVehicleId]
    );
    await client.query(
      `UPDATE armada_gps_riwayat SET armada_id = $4
       WHERE perusahaan_id = $1 AND provider = $2 AND external_vehicle_id = $3`,
      [perusahaanId, provider, externalVehicleId, armadaId]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Jejak aktual satu armada sejak `sejak` (mis. jam berangkat Jadwal) untuk
// dibandingkan dengan rute rencananya di GPS Kendaraan. Armada dengan dua
// perangkat (Hino + SoloFleet) memakai SATU perangkat saja — yang paling
// banyak titiknya di rentang itu — supaya garis tidak zig-zag di antara dua
// sumber yang posisinya sedikit berbeda.
export async function getJejakArmadaSejak(
  perusahaanId: number,
  armadaId: number,
  sejak: Date
): Promise<{ titik: [number, number][]; waktu: number[]; kecepatan: (number | null)[] }> {
  const r = await getPgPool().query<{ latitude: number; longitude: number; recorded_at: Date; speed_kmh: number | null }>(
    `WITH dev AS (
       SELECT provider, external_vehicle_id
       FROM armada_gps_riwayat
       WHERE perusahaan_id = $1 AND armada_id = $2 AND recorded_at >= $3
       GROUP BY provider, external_vehicle_id
       ORDER BY count(*) DESC, max(recorded_at) DESC
       LIMIT 1
     )
     SELECT g.latitude, g.longitude, g.recorded_at, g.speed_kmh
     FROM armada_gps_riwayat g JOIN dev ON dev.provider = g.provider AND dev.external_vehicle_id = g.external_vehicle_id
     WHERE g.perusahaan_id = $1 AND g.recorded_at >= $3
     ORDER BY g.recorded_at ASC`,
    [perusahaanId, armadaId, sejak]
  );
  return {
    titik: r.rows.map((x) => [x.latitude, x.longitude]),
    waktu: r.rows.map((x) => x.recorded_at.getTime()),
    kecepatan: r.rows.map((x) => x.speed_kmh),
  };
}
