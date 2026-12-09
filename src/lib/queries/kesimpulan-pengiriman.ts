import { getPool, sql } from "@/lib/db";
import { getPgPool } from "@/lib/pg";
import { getPabrikLocation } from "@/lib/queries/pabrik-location";
import { JADWAL_KANTONG_EXPR } from "@/lib/queries/pengiriman-jadwal";
import { STOP_LOKASI_COLUMNS, STOP_LOKASI_JOIN } from "@/lib/queries/mitra-lokasi-pengiriman";
import { getAmbangKesimpulan } from "@/lib/queries/kesimpulan-pengaturan";
import type { AmbangKesimpulan } from "@/lib/kesimpulan/ambang";
import type { CatatanDriver } from "@/lib/kesimpulan/tipe";
import type { MitraKandidat, TempatOverture } from "@/lib/kesimpulan/penjualan";

// Data mentah untuk Kesimpulan Pengiriman: catatan driver, mitra di sekitar
// rute (kandidat "belum dijadwalkan"), pin semua mitra, dan tempat Overture.
// Aturan penilaian sendiri ada di src/lib/kesimpulan (murni, tanpa I/O).

export interface DataKesimpulan {
  ambang: AmbangKesimpulan;
  catatan: CatatanDriver;
  mitra: MitraKandidat[];
  pinMitra: { lat: number; lng: number }[];
  overture: TempatOverture[];
  tanggal: string; // tanggal operasional YYYY-MM-DD
}

// Cadangan lebar kotak untuk jalur aktual yang melenceng dari rute rencana.
const CADANGAN_JALUR_M = 2000;
const M_PER_DERAJAT_LAT = 111_320;
const HARI_RIWAYAT = 180;

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export async function getDataKesimpulan(
  jadwalId: number,
  kode: string,
  tanggal: string,
): Promise<DataKesimpulan | null> {
  const pool = await getPool();
  const tgl = new Date(`${tanggal}T00:00:00Z`);

  // Tahap 1 — jadwal (ada/tidak), pin tujuan, catatan driver, pabrik, ambang.
  const [jadwalRes, pinRes, catatanRes, pabrik, ambang] = await Promise.all([
    pool.request().input("jid", sql.Int, jadwalId).query(
      `SELECT JadwalID FROM DashboardPengirimanJadwal WHERE JadwalID = @jid AND IsDeleted = 0`,
    ),
    pool.request().input("jid", sql.Int, jadwalId).query(`
      SELECT x.BusinessPartnerID, x.StopLatitude AS Latitude, x.StopLongitude AS Longitude
      FROM (
        SELECT so.BusinessPartnerID, ${STOP_LOKASI_COLUMNS("jd")}
        FROM DashboardPengirimanJadwalDetail jd
        JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
        JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
        ${STOP_LOKASI_JOIN("jd", "so")}
        WHERE jd.JadwalID = @jid AND jd.IsDeleted = 0
      ) x
    `),
    pool.request().input("jid", sql.Int, jadwalId).query(`
      SELECT 'ist' AS T, WaktuMulai AS A, WaktuSelesai AS B, Keterangan AS C, NULL AS D
        FROM DashboardPengirimanIstirahat WHERE JadwalID = @jid
      UNION ALL
      SELECT 'bbm', ISNULL(WaktuMasukSpbu, WaktuIsi), WaktuIsi, NULL, NULL
        FROM DashboardPengirimanBBM WHERE JadwalID = @jid
      UNION ALL
      SELECT 'sos', WaktuLapor, NULL, JenisKendala, NULL
        FROM DashboardPengirimanKendala WHERE JadwalID = @jid
      UNION ALL
      SELECT 'tdk', t.CreatedDate, NULL, t.Alasan, CAST(t.JadwalDetailID AS VARCHAR(20))
        FROM DashboardPengirimanTerkendala t
        JOIN DashboardPengirimanJadwalDetail jd ON jd.JadwalDetailID = t.JadwalDetailID
        WHERE jd.JadwalID = @jid AND jd.IsDeleted = 0
    `),
    getPabrikLocation(),
    getAmbangKesimpulan(kode),
  ]);
  if (jadwalRes.recordset.length === 0) return null;

  const catatan: CatatanDriver = { istirahat: [], bbm: [], sos: [], terkendala: [] };
  for (const r of catatanRes.recordset as { T: string; A: Date | null; B: Date | null; C: string | null; D: string | null }[]) {
    if (r.T === "ist" && r.A) catatan.istirahat.push({ mulai: iso(r.A)!, selesai: iso(r.B), keterangan: r.C ?? "" });
    else if (r.T === "bbm" && r.A) catatan.bbm.push({ mulai: iso(r.A)!, selesai: iso(r.B) });
    else if (r.T === "sos" && r.A) catatan.sos.push({ waktu: iso(r.A)!, jenis: r.C ?? "" });
    else if (r.T === "tdk") catatan.terkendala.push({ jadwalDetailId: Number(r.D), alasan: r.C ?? "" });
  }

  // Kotak wilayah = pin tujuan + pabrik, dilebarkan koridorM + cadangan jalur.
  const pins = (pinRes.recordset as { Latitude: number | null; Longitude: number | null }[])
    .filter((p) => p.Latitude != null && p.Longitude != null)
    .map((p) => ({ lat: Number(p.Latitude), lng: Number(p.Longitude) }));
  pins.push({ lat: pabrik.latitude, lng: pabrik.longitude });
  const lebarM = ambang.koridorM + CADANGAN_JALUR_M;
  const dLat = lebarM / M_PER_DERAJAT_LAT;
  const lats = pins.map((p) => p.lat);
  const lngs = pins.map((p) => p.lng);
  const latMin = Math.min(...lats) - dLat;
  const latMax = Math.max(...lats) + dLat;
  const tengahLat = (latMin + latMax) / 2;
  const dLng = lebarM / (M_PER_DERAJAT_LAT * Math.max(0.1, Math.cos((tengahLat * Math.PI) / 180)));
  const lngMin = Math.min(...lngs) - dLng;
  const lngMax = Math.max(...lngs) + dLng;

  // Tahap 2 — mitra berpin di kotak (+ penanda pengecualian), riwayat SO, Overture.
  const bbox = (r: ReturnType<typeof pool.request>) =>
    r
      .input("latMin", sql.Float, latMin)
      .input("latMax", sql.Float, latMax)
      .input("lngMin", sql.Float, lngMin)
      .input("lngMax", sql.Float, lngMax)
      .input("tgl", sql.Date, tgl)
      .input("jid", sql.Int, jadwalId);

  const [mitraRes, riwayatRes, overtureRes] = await Promise.all([
    bbox(pool.request()).query(`
      SELECT ml.BusinessPartnerID, bp.Name, sm.Name AS Marketing, ml.Latitude, ml.Longitude,
        CASE WHEN
          -- Cadangan (stok gratis), bukan tujuan antar.
          EXISTS (SELECT 1 FROM DashboardMitraCadangan c WHERE c.BusinessPartnerID = ml.BusinessPartnerID)
          -- Punya SO pada tanggal operasional (TransDate naif-WIB, bagian tanggal).
          OR EXISTS (SELECT 1 FROM SalesOrder s WHERE s.BusinessPartnerID = ml.BusinessPartnerID
                     AND s.IsDeleted = 0 AND s.TransDate >= @tgl AND s.TransDate < DATEADD(DAY, 1, @tgl))
          -- Sudah ada DO (Takeaway / DO ERP tanpa Jadwal) pada tanggal itu.
          OR EXISTS (SELECT 1 FROM DeliveryOrder d WHERE d.BusinessPartnerID = ml.BusinessPartnerID
                     AND d.IsDeleted = 0 AND d.TransDate >= @tgl AND d.TransDate < DATEADD(DAY, 1, @tgl))
          -- Sudah di Jadwal ini, atau di Jadwal lain pada hari papan yang sama
          -- (jendela JamJadwal 14:00 WIB kemarin s.d. 14:00 WIB tanggal itu).
          OR EXISTS (
            SELECT 1 FROM DashboardPengirimanJadwalDetail jd
            JOIN DashboardPengirimanJadwal j ON j.JadwalID = jd.JadwalID AND j.IsDeleted = 0
            JOIN SalesOrder s2 ON s2.SalesOrderID = jd.SalesOrderID
            WHERE jd.IsDeleted = 0 AND s2.BusinessPartnerID = ml.BusinessPartnerID
              AND (j.JadwalID = @jid
                   OR (j.JamJadwal >= DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@tgl AS DATETIME)))
                       AND j.JamJadwal < DATEADD(HOUR, 7, CAST(@tgl AS DATETIME))))
          )
        THEN 1 ELSE 0 END AS Dikecualikan
      FROM DashboardMitraLocation ml
      JOIN BusinessPartner bp ON bp.BusinessPartnerID = ml.BusinessPartnerID
      LEFT JOIN Salesman sm ON sm.SalesmanID = bp.SalesmanID
      WHERE ISNULL(bp.IsDeleted, 0) = 0
        AND ml.Latitude BETWEEN @latMin AND @latMax
        AND ml.Longitude BETWEEN @lngMin AND @lngMax
    `),
    bbox(pool.request()).query(`
      SELECT so.BusinessPartnerID,
             CONVERT(VARCHAR(10), CAST(so.TransDate AS DATE), 23) AS Tgl,
             ${JADWAL_KANTONG_EXPR} AS Kantong
      FROM SalesOrder so
      JOIN DashboardMitraLocation ml ON ml.BusinessPartnerID = so.BusinessPartnerID
      LEFT JOIN SalesOrderDetail sod ON sod.SalesOrderID = so.SalesOrderID
      WHERE so.IsDeleted = 0
        AND ml.Latitude BETWEEN @latMin AND @latMax
        AND ml.Longitude BETWEEN @lngMin AND @lngMax
        AND so.TransDate >= DATEADD(DAY, -${HARI_RIWAYAT}, CAST(@tgl AS DATETIME))
        AND so.TransDate < DATEADD(DAY, 1, CAST(@tgl AS DATETIME))
      GROUP BY so.BusinessPartnerID, so.SalesOrderID, CAST(so.TransDate AS DATE)
    `),
    getPgPool().query<TempatOverture>(
      `SELECT id, nama, kategori, confidence, lat, lng, alamat
       FROM tempat_overture
       WHERE lat BETWEEN $1 AND $2 AND lng BETWEEN $3 AND $4 AND confidence >= $5`,
      [latMin, latMax, lngMin, lngMax, ambang.calonConfidenceMin],
    ),
  ]);

  const riwayat = new Map<string, { tgl: string[]; kantong: number[] }>();
  for (const r of riwayatRes.recordset as { BusinessPartnerID: string; Tgl: string; Kantong: number | null }[]) {
    const e = riwayat.get(r.BusinessPartnerID) ?? { tgl: [], kantong: [] };
    e.tgl.push(r.Tgl);
    if (r.Kantong != null) e.kantong.push(Number(r.Kantong));
    riwayat.set(r.BusinessPartnerID, e);
  }

  const rows = mitraRes.recordset as {
    BusinessPartnerID: string;
    Name: string;
    Marketing: string | null;
    Latitude: number;
    Longitude: number;
    Dikecualikan: number;
  }[];
  const pinMitra = rows.map((r) => ({ lat: Number(r.Latitude), lng: Number(r.Longitude) }));
  const mitra: MitraKandidat[] = rows
    .filter((r) => r.Dikecualikan === 0)
    .map((r) => {
      const h = riwayat.get(r.BusinessPartnerID);
      return {
        bpId: r.BusinessPartnerID,
        nama: r.Name,
        marketing: r.Marketing,
        lat: Number(r.Latitude),
        lng: Number(r.Longitude),
        tanggalPesanan: (h?.tgl ?? []).sort().reverse(),
        rataKantong: h && h.kantong.length ? h.kantong.reduce((a, b) => a + b, 0) / h.kantong.length : null,
      };
    });

  const overture = overtureRes.rows.map((o) => ({
    ...o,
    confidence: Number(o.confidence),
    lat: Number(o.lat),
    lng: Number(o.lng),
  }));

  return { ambang, catatan, mitra, pinMitra, overture, tanggal };
}
