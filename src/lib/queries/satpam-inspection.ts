import { getPool, sql } from "@/lib/db";
import type { VehicleCheckTipe } from "@/lib/vehicle-check-types";
import { JADWAL_KANTONG_10KG_EXPR, JADWAL_KANTONG_5KG_EXPR, estimateTravelMinutesForJadwal } from "@/lib/queries/pengiriman-jadwal";
import { getPabrikLocation } from "@/lib/queries/pabrik-location";
import { JADWAL_SUDAH_JALAN_SQL } from "@/lib/queries/jadwal-sudah-jalan";

export interface SatpamInspectionCard {
  // Antrean gabungan lintas PT (lihat satpam-antrean-gabungan.ts): PT
  // pemilik kendaraan. Es Kristal = jadwalId; Es Balok = ritId (jadwalId 0).
  pt: string;
  ptNama: string;
  ritId: string | null;
  /** Es Balok: rit ERP tanpa jam berangkat terjadwal. */
  tanpaJam: boolean;
  /** Chip qty siap tampil (Es Balok: [Balok Kecil 120] [Balok Besar 30]); null = hitung dari qty10KG/qty5KG. */
  chipQty: { label: string; nilai: number }[] | null;
  /** Teks pengganti bila tidak ada chip (mis. "Tanpa muatan"). */
  teksQty: string | null;
  /** Es Balok: nomor rit (potongan NoDokumen, mis. "000190"). */
  nomorRit: string | null;
  /**
   * Lokasi drop terjauh dari pabrik ("Wilayah, Kecamatan"). `pasti` false =
   * belum ada pin lokasi mitra, label berisi wilayah tujuan saja.
   */
  lokasiTerjauh: { label: string; pasti: boolean } | null;
  /** Sudah berangkat tanpa Cek Berangkat — tidak bisa diinspeksi, tampil di bagian Hangus. */
  hangus: boolean;
  /** Plat armada ini ada di data GPS (SoloFleet/Hino) — tombol Posisi hanya untuk ini. */
  adaGps: boolean;
  jadwalId: number;
  armadaNama: string;
  vehicleNo: string | null;
  driverName: string | null;
  jamJadwal: string;
  // Only set for tipe === "DATANG" — JamAktualBerangkat + the OSRM-estimated
  // one-way DurasiMenit, the exact same "Dalam Perjalanan" end-time math the
  // Papan Pengiriman board already uses for its own "Kembali ke Pabrik"
  // marker (see pengiriman-board.tsx). null if either input is missing
  // (shouldn't happen in practice — a DATANG card only exists once Status
  // is already Terbit with a recorded Cek Berangkat, both of which imply
  // JamAktualBerangkat is set; DurasiMenit could still be null for a Jadwal
  // created before that column existed).
  jamEstimasiKedatangan: string | null;
  qty10KG: number;
  qty5KG: number;
  // Only meaningful/non-zero for tipe === "DATANG" — aggregated from
  // DashboardPengirimanStopDeliveryItem.QtyRetur across every stop on this
  // Jadwal (the quantity that came back on the armada, not what it left
  // with). BERANGKAT cards always get 0 here (nothing has been delivered
  // yet to have a retur).
  qtyRetur10KG: number;
  qtyRetur5KG: number;
  status: "Draft" | "Terbit";
  tipe: "BERANGKAT" | "DATANG";
  // Always false in the array this function returns (see the filter at the
  // bottom) — kept on the type because a future consumer showing an
  // "already inspected today" view would need it; this function's own job
  // is strictly "what still needs a decision".
  hasCheck: boolean;
}

interface RawInspectionRow {
  JadwalID: number;
  ArmadaNama: string;
  VehicleNo: string | null;
  DriverName: string | null;
  JamJadwal: Date;
  JamAktualBerangkat: Date | null;
  DurasiMenit: number | null;
  Status: "Draft" | "Terbit";
  Hangus: boolean;
  Qty10KG: number;
  Qty5KG: number;
  QtyRetur10KG: number;
  QtyRetur5KG: number;
  BerangkatCheckID: number | null;
  DatangCheckID: number | null;
}

// Shared by both queries below — same per-Jadwal SELECT/JOINs either way,
// only the WHERE differs (see getSatpamInspectionList).
const INSPECTION_ROW_SELECT = `
  SELECT
    j.JadwalID,
    a.Nama AS ArmadaNama,
    ISNULL(ed.VehicleNo, a.Nama) AS VehicleNo,
    sm.Name AS DriverName,
    j.JamJadwal,
    j.JamAktualBerangkat,
    j.DurasiMenit,
    j.Status,
    (
      SELECT ISNULL(${JADWAL_KANTONG_10KG_EXPR}, 0)
      FROM DashboardPengirimanJadwalDetail jd
      JOIN SalesOrderDetail sod ON sod.SalesOrderID = jd.SalesOrderID
      WHERE jd.JadwalID = j.JadwalID AND jd.IsDeleted = 0
    ) AS Qty10KG,
    (
      SELECT ISNULL(${JADWAL_KANTONG_5KG_EXPR}, 0)
      FROM DashboardPengirimanJadwalDetail jd
      JOIN SalesOrderDetail sod ON sod.SalesOrderID = jd.SalesOrderID
      WHERE jd.JadwalID = j.JadwalID AND jd.IsDeleted = 0
    ) AS Qty5KG,
    (
      SELECT ISNULL(SUM(CASE WHEN sod.Name LIKE '%5 KG%' THEN 0 ELSE sdi.QtyRetur END), 0)
      FROM DashboardPengirimanStopDeliveryItem sdi
      JOIN DashboardPengirimanStopDelivery sd ON sd.StopDeliveryID = sdi.StopDeliveryID
      JOIN DashboardPengirimanJadwalDetail jd ON jd.JadwalDetailID = sd.JadwalDetailID
      JOIN SalesOrderDetail sod ON sod.SalesOrderDetailID = sdi.SalesOrderDetailID
      WHERE jd.JadwalID = j.JadwalID AND jd.IsDeleted = 0
    ) AS QtyRetur10KG,
    (
      SELECT ISNULL(SUM(CASE WHEN sod.Name LIKE '%5 KG%' THEN sdi.QtyRetur ELSE 0 END), 0)
      FROM DashboardPengirimanStopDeliveryItem sdi
      JOIN DashboardPengirimanStopDelivery sd ON sd.StopDeliveryID = sdi.StopDeliveryID
      JOIN DashboardPengirimanJadwalDetail jd ON jd.JadwalDetailID = sd.JadwalDetailID
      JOIN SalesOrderDetail sod ON sod.SalesOrderDetailID = sdi.SalesOrderDetailID
      WHERE jd.JadwalID = j.JadwalID AND jd.IsDeleted = 0
    ) AS QtyRetur5KG,
    vcb.VehicleCheckID AS BerangkatCheckID,
    vcd.VehicleCheckID AS DatangCheckID,
    -- Sudah jalan tanpa Cek Berangkat = inspeksi hangus (lihat jadwal-sudah-jalan.ts).
    CAST(CASE WHEN vcb.VehicleCheckID IS NULL AND ${JADWAL_SUDAH_JALAN_SQL} THEN 1 ELSE 0 END AS bit) AS Hangus
  FROM DashboardPengirimanJadwal j
  JOIN DashboardArmada a ON a.ArmadaID = j.ArmadaID AND a.IsDeleted = 0
  LEFT JOIN ExpeditionDetail ed ON ed.ExpeditionDetailID = a.ExpeditionDetailID AND ed.IsDeleted = 0
  LEFT JOIN Salesman sm ON sm.SalesmanID = j.SalesmanID
  LEFT JOIN DashboardVehicleCheck vcb ON vcb.JadwalID = j.JadwalID AND vcb.Tipe = 'BERANGKAT'
  LEFT JOIN DashboardVehicleCheck vcd ON vcd.JadwalID = j.JadwalID AND vcd.Tipe = 'DATANG'
`;

function toCard(
  r: RawInspectionRow,
  tipe: "BERANGKAT" | "DATANG",
  hasCheck: boolean,
  jamEstimasiKedatangan: string | null,
  qtyRetur10KG: number,
  qtyRetur5KG: number
): SatpamInspectionCard {
  return {
    pt: "",
    ptNama: "",
    ritId: null,
    tanpaJam: false,
    teksQty: null,
    chipQty: null,
    nomorRit: null,
    lokasiTerjauh: null,
    jadwalId: r.JadwalID,
    armadaNama: r.ArmadaNama,
    vehicleNo: r.VehicleNo,
    driverName: r.DriverName,
    jamJadwal: r.JamJadwal.toISOString(),
    jamEstimasiKedatangan,
    qty10KG: r.Qty10KG,
    qty5KG: r.Qty5KG,
    status: r.Status,
    tipe,
    hasCheck,
    hangus: tipe === "BERANGKAT" && Boolean(r.Hangus),
    adaGps: false,
    qtyRetur10KG,
    qtyRetur5KG,
  };
}

// BERANGKAT and DATANG candidates are queried separately and deliberately
// scoped differently:
//  - BERANGKAT stays restricted to today's business-date window (14:00 WIB
//    rollover — see ROLLOVER_HOUR in business-date.ts): a Draft Jadwal
//    scheduled for a past period that never departed is stale/backlogged,
//    not something still "on duty" the way an already-departed Jadwal
//    genuinely is.
//  - DATANG is intentionally NOT date-scoped: an armada that departed in a
//    previous business-date period and hasn't had its Cek Datang recorded
//    yet is still out on the road and needs checking on return, regardless
//    of which period it departed in — it must not silently vanish from
//    satpam-app just because the day rolled over while it was still out
//    (confirmed live: TRUK 98/JadwalID 360 fell out of the old
//    single-date-scoped query this exact way).
export async function getSatpamInspectionList(businessDate: string): Promise<SatpamInspectionCard[]> {
  const pool = await getPool();

  const berangkatResult = await pool
    .request()
    .input("businessDate", sql.Date, businessDate).query(`
      ${INSPECTION_ROW_SELECT}
      WHERE j.IsDeleted = 0
        -- businessDate is a 14:00 WIB rollover label — see ROLLOVER_HOUR in
        -- business-date.ts and the identical window used in
        -- pengiriman-jadwal.ts's getPengirimanBoard.
        AND j.JamJadwal >= DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
        AND j.JamJadwal < DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME))
      ORDER BY j.JamJadwal
    `);

  // Most-recently-departed first — the newest card for a given
  // driver/armada is the one most likely to be relevant right now, not
  // whichever has been sitting out longest.
  const datangResult = await pool.request().query(`
    ${INSPECTION_ROW_SELECT}
    WHERE j.IsDeleted = 0 AND j.Status = 'Terbit' AND vcb.VehicleCheckID IS NOT NULL AND vcd.VehicleCheckID IS NULL
      -- Sudah dicatat Tiba tanpa inspeksi (manual/otomatis) → tidak menunggu Cek Datang lagi.
      AND NOT EXISTS (SELECT 1 FROM DashboardPengirimanTiba tb WHERE tb.JadwalID = j.JadwalID)
    ORDER BY j.JamAktualBerangkat DESC
  `);

  const cards: SatpamInspectionCard[] = [];
  for (const r of berangkatResult.recordset as RawInspectionRow[]) {
    cards.push(toCard(r, "BERANGKAT", r.BerangkatCheckID != null, null, 0, 0));
  }
  for (const r of datangResult.recordset as RawInspectionRow[]) {
    const jamEstimasiKedatangan =
      r.JamAktualBerangkat && r.DurasiMenit != null
        ? new Date(r.JamAktualBerangkat.getTime() + r.DurasiMenit * 60_000).toISOString()
        : null;
    // DatangCheckID IS NULL is already guaranteed by the query's own WHERE
    // — hasCheck is always false here, kept explicit (not hardcoded) so the
    // shape matches toCard's signature and the final filter below stays a
    // no-op safety net rather than load-bearing for this half.
    cards.push(toCard(r, "DATANG", r.DatangCheckID != null, jamEstimasiKedatangan, r.QtyRetur10KG, r.QtyRetur5KG));
  }

  // Lokasi drop terjauh — helper yang sama dengan Papan Kendaraan. Gagal →
  // antrean tetap tampil tanpa label.
  const semua = [...(berangkatResult.recordset as RawInspectionRow[]), ...(datangResult.recordset as RawInspectionRow[])];
  try {
    const { farthestByJadwalId } = await estimateTravelMinutesForJadwal(
      pool,
      await getPabrikLocation(),
      semua.map((r) => ({ JadwalID: r.JadwalID, DurasiMenit: r.DurasiMenit }))
    );
    for (const c of cards) {
      const f = farthestByJadwalId.get(c.jadwalId);
      if (f) c.lokasiTerjauh = { label: f.Kecamatan ? `${f.Wilayah}, ${f.Kecamatan}` : f.Wilayah, pasti: true };
    }
  } catch (err) {
    console.error("getSatpamInspectionList: lokasi terjauh", err);
  }

  return cards.filter((c) => !c.hasCheck);
}

export interface SatpamTimelineEntry {
  pt: string;
  ptNama: string;
  ritId: string | null;
  vehicleCheckId: number;
  jadwalId: number;
  tipe: VehicleCheckTipe;
  armadaNama: string;
  vehicleNo: string | null;
  driverName: string | null;
  checkedAt: string;
  odometerKM: number;
}

// Timeline for satpam-app's Beranda, appended below the existing pending
// list (getSatpamInspectionList above, unmodified) — completed check
// events (both BERANGKAT and DATANG, each its own entry since they can be
// hours apart) whose CheckedAt falls in the current business-date window.
// Same 14:00-WIB-rollover window expression as getSatpamInspectionList's
// own JamJadwal filter above, applied to CheckedAt instead.
export async function getSatpamTimeline(businessDateISO: string): Promise<SatpamTimelineEntry[]> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("businessDate", sql.Date, businessDateISO).query(`
      SELECT
        vc.VehicleCheckID,
        vc.JadwalID,
        vc.Tipe,
        a.Nama AS ArmadaNama,
        ISNULL(ed.VehicleNo, a.Nama) AS VehicleNo,
        sm.Name AS DriverName,
        vc.CheckedAt,
        vc.OdometerKM
      FROM DashboardVehicleCheck vc
      JOIN DashboardPengirimanJadwal j ON j.JadwalID = vc.JadwalID AND j.IsDeleted = 0
      JOIN DashboardArmada a ON a.ArmadaID = j.ArmadaID AND a.IsDeleted = 0
      LEFT JOIN ExpeditionDetail ed ON ed.ExpeditionDetailID = a.ExpeditionDetailID AND ed.IsDeleted = 0
      LEFT JOIN Salesman sm ON sm.SalesmanID = j.SalesmanID
      WHERE vc.CheckedAt >= DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
        AND vc.CheckedAt < DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME))
      ORDER BY vc.CheckedAt DESC
    `);

  const rows = result.recordset as {
    VehicleCheckID: number;
    JadwalID: number;
    Tipe: VehicleCheckTipe;
    ArmadaNama: string;
    VehicleNo: string | null;
    DriverName: string | null;
    CheckedAt: Date;
    OdometerKM: number;
  }[];

  return rows.map((r) => ({
    pt: "",
    ptNama: "",
    ritId: null,
    vehicleCheckId: r.VehicleCheckID,
    jadwalId: r.JadwalID,
    tipe: r.Tipe,
    armadaNama: r.ArmadaNama,
    vehicleNo: r.VehicleNo,
    driverName: r.DriverName,
    checkedAt: r.CheckedAt.toISOString(),
    odometerKM: r.OdometerKM,
  }));
}
