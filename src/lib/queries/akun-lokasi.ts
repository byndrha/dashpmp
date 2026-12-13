import { getPgPool } from "@/lib/pg";
import { MARKETING_ROLE_ID } from "@/lib/roles";

const RETENTION_DAYS = 30;

// One row per ping. Self-cleaning: every insert also deletes this same
// account's rows older than RETENTION_DAYS, so the table stays bounded
// without a cron job or scheduled task (this project has none of its own —
// continuous 1-2 minute pings from an active device are what keep this
// cleanup running).
export async function recordLokasi(
  akunId: number,
  latitude: number,
  longitude: number,
  accuracy: number | null
): Promise<void> {
  const pool = getPgPool();
  await pool.query(
    `INSERT INTO akun_lokasi (akun_id, latitude, longitude, accuracy) VALUES ($1, $2, $3, $4)`,
    [akunId, latitude, longitude, accuracy]
  );
  await pool.query(
    `DELETE FROM akun_lokasi WHERE akun_id = $1 AND recorded_at < now() - INTERVAL '${RETENTION_DAYS} days'`,
    [akunId]
  );
}

export interface MarketingPosition {
  akunId: number;
  nama: string;
  latitude: number;
  longitude: number;
  recordedAt: string;
}

// Latest position per Marketing account — DISTINCT ON is Postgres's
// idiomatic "one row per group, picked by ORDER BY" pattern.
export async function getLatestMarketingPositions(): Promise<MarketingPosition[]> {
  const pool = getPgPool();
  const result = await pool.query<{
    akun_id: number;
    nama: string;
    latitude: number;
    longitude: number;
    recorded_at: Date;
  }>(
    `SELECT DISTINCT ON (a.id) a.id AS akun_id, a.nama, al.latitude, al.longitude, al.recorded_at
     FROM akun a
     JOIN akun_lokasi al ON al.akun_id = a.id
     WHERE (a.peran_id = $1 OR EXISTS (SELECT 1 FROM akun_peran_tambahan t WHERE t.akun_id = a.id AND t.peran_id = $1)) AND a.is_active = true
     ORDER BY a.id, al.recorded_at DESC`,
    [MARKETING_ROLE_ID]
  );
  return result.rows.map((r) => ({
    akunId: r.akun_id,
    nama: r.nama,
    latitude: r.latitude,
    longitude: r.longitude,
    recordedAt: r.recorded_at.toISOString(),
  }));
}

export interface MarketingPositionTrail {
  akunId: number;
  nama: string;
  // Ordered oldest -> newest, ready to draw directly as a Polyline path.
  points: { latitude: number; longitude: number; recordedAt: string }[];
}

// Every ping in the last `hoursBack` hours, grouped per Marketing account —
// backs the position-history trail line on the Pemasaran map (distinct from
// getLatestMarketingPositions, which only returns the single latest point
// per account for the plain pin). A plain ORDER BY (not DISTINCT ON) since
// every row within the window is wanted here, not just the latest.
export async function getMarketingPositionHistory(hoursBack: number): Promise<MarketingPositionTrail[]> {
  const pool = getPgPool();
  const result = await pool.query<{
    akun_id: number;
    nama: string;
    latitude: number;
    longitude: number;
    recorded_at: Date;
  }>(
    `SELECT a.id AS akun_id, a.nama, al.latitude, al.longitude, al.recorded_at
     FROM akun a
     JOIN akun_lokasi al ON al.akun_id = a.id
     WHERE (a.peran_id = $1 OR EXISTS (SELECT 1 FROM akun_peran_tambahan t WHERE t.akun_id = a.id AND t.peran_id = $1)) AND a.is_active = true AND al.recorded_at >= now() - ($2 || ' hours')::interval
     ORDER BY a.id, al.recorded_at ASC`,
    [MARKETING_ROLE_ID, hoursBack]
  );
  const trails = new Map<number, MarketingPositionTrail>();
  for (const r of result.rows) {
    let trail = trails.get(r.akun_id);
    if (!trail) {
      trail = { akunId: r.akun_id, nama: r.nama, points: [] };
      trails.set(r.akun_id, trail);
    }
    trail.points.push({ latitude: r.latitude, longitude: r.longitude, recordedAt: r.recorded_at.toISOString() });
  }
  return [...trails.values()];
}

export interface DriverPosition {
  latitude: number;
  longitude: number;
  recordedAt: string;
}

// Latest ping for the driver account linked to a Jadwal's SalesmanID — no
// role filter (unlike getLatestMarketingPositions) since salesman_id is
// unique to whichever driver account owns it. Returns null when the driver
// has no linked account, or the account has never sent a ping (including
// stale pings the RETENTION_DAYS self-cleanup already dropped).
// SalesmanID juga dicocokkan ke peran tambahan Driver (akun_peran_tambahan).
export async function getLatestDriverPosition(salesmanId: string): Promise<DriverPosition | null> {
  const pool = getPgPool();
  const result = await pool.query<{
    latitude: number;
    longitude: number;
    recorded_at: Date;
  }>(
    `SELECT al.latitude, al.longitude, al.recorded_at
     FROM akun a
     JOIN akun_lokasi al ON al.akun_id = a.id
     WHERE (a.salesman_id = $1
            OR EXISTS (SELECT 1 FROM akun_peran_tambahan t WHERE t.akun_id = a.id AND t.salesman_id = $1))
     ORDER BY al.recorded_at DESC
     LIMIT 1`,
    [salesmanId]
  );
  const row = result.rows[0];
  if (!row) return null;
  return { latitude: row.latitude, longitude: row.longitude, recordedAt: row.recorded_at.toISOString() };
}
