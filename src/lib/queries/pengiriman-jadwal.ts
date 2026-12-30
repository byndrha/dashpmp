import { getPool, sql } from "@/lib/db";
import { getArmadaList, type ArmadaRow } from "@/lib/queries/armada";
import { getPabrikLocation } from "@/lib/queries/pabrik-location";
import { getMultiPointRoute, type MultiPointRoute } from "@/lib/osrm";
import { formatDate, formatTime } from "@/lib/format";
import { estimateDeliveryMinutes, CONFIRMATION_MINUTES_PER_STOP } from "@/lib/delivery-duration";
import { estimateTravelMinutes, estimateTripMinutes, estimateOneWayTravelMinutes, haversineKm, type LatLng } from "@/lib/route-estimate";
import { getJamKembaliAktualMap } from "@/lib/queries/vehicle-check";
import { SUMBER_TIBA_SQL } from "@/lib/queries/pengiriman-tiba";
import { getArmadaActivities } from "@/lib/queries/armada-activity";
import { ARMADA_ACTIVITY_LABEL } from "@/lib/armada-activity-types";
import type { ArmadaStatus } from "@/lib/armada-status";
import { encodeInvoiceToken } from "@/lib/queries/invoice-public";
import { enqueuePrintJob } from "@/lib/queries/print-queue";
import { postDeliveryOrderRealtime, postSalesInvoiceRealtime } from "@/lib/queries/gl-posting-backfill";
import {
  getBusinessDateISO,
  getNaiveWibTransDate,
  naiveWibTransDateToUtcInstant,
  ROLLOVER_HOUR,
  shiftDateISO,
  utcInstantToWibDisplay,
} from "@/lib/business-date";
import { AppError } from "@/lib/action-result";
import { assertDriverLayakBerangkat, getHealthCheckTerbaru, getHealthCheckRingkasPerJadwal } from "@/lib/queries/driver-health-check";
import type { RingkasHealthCheck } from "@/components/dashboard/status-health-check";
import { layakBerangkat } from "@/lib/health-check-driver";
import { STOP_LOKASI_JOIN, STOP_LOKASI_COLUMNS, MITRA_CADANGAN_EXISTS, getLokasiPilihanStop } from "@/lib/queries/mitra-lokasi-pengiriman";
import { alamatUntukDeliveryOrder } from "@/lib/mitra-lokasi";
import { bacaTitik } from "@/lib/queries/mitra-titik-log";
import { ajukanPerubahanTitik } from "@/lib/queries/mitra-titik-pengajuan";
import type { Exec } from "@/lib/queries/mitra";
import { AKURASI_MAKS_M, RADIUS_TIBA_M, gpsCukupAkurat, jarakMeter, perluSlideDrop } from "@/lib/titik-mitra";

// Same 5KG-counts-as-half-a-kantong normalization already established in
// mitra-do.ts's KANTONG_QTY_EXPR, applied to SalesOrderDetail.Qty since that
// (not DeliveryOrderDetail) is the uniform source of line-item data for
// both Draft and Terbit Jadwal rows — a Draft has no DeliveryOrderDetail
// yet.
export const JADWAL_KANTONG_EXPR = `SUM(CASE WHEN sod.Name LIKE '%5 KG%' THEN sod.Qty / 2.0 ELSE sod.Qty END)`;

// Bonus kantong (free goods bundled into an order, not billed) now get
// their own SalesOrderDetail row under a dedicated "Es Tube Bonus"/"Es Tube
// Bonus 5 KG" ItemID (see BONUS_ITEM_VARIANTS in sales-order.ts) — that
// row's own (5KG-halved) Qty is entirely bonus. Older orders created before
// this change instead piggyback the bonus qty on the main row's
// SalesOrderDetail.Custom1 (a generic POS leftover column, confirmed
// unused elsewhere) — kept as a fallback so historical orders still show
// their bonus split correctly. Qty in those older rows already includes
// the bonus (JADWAL_KANTONG_EXPR sums the raw Qty either way, so total
// kantong is correct under both schemes without change).
export const JADWAL_BONUS_QTY_EXPR = `SUM(CASE
  WHEN sod.Name LIKE '%Bonus%' THEN (CASE WHEN sod.Name LIKE '%5 KG%' THEN sod.Qty / 2.0 ELSE sod.Qty END)
  ELSE (CASE WHEN sod.Name LIKE '%5 KG%' THEN ISNULL(TRY_CAST(NULLIF(sod.Custom1, '') AS FLOAT), 0) / 2.0 ELSE ISNULL(TRY_CAST(NULLIF(sod.Custom1, '') AS FLOAT), 0) END)
END)`;

// Raw (un-halved) per-kemasan bag counts — unlike JADWAL_KANTONG_EXPR these
// are never converted to a 10KG-equivalent, so a reader sees exactly how
// many 10KG bags and how many 5KG bags without doing the /2 conversion
// themselves. Same '%5 KG%' name classification as everywhere else in this
// file (see sales-overview.ts's KemasanQty for the same Qty10KG/Qty5KG
// shape used elsewhere in the app).
export const JADWAL_KANTONG_10KG_EXPR = `SUM(CASE WHEN sod.Name LIKE '%5 KG%' THEN 0 ELSE sod.Qty END)`;
export const JADWAL_KANTONG_5KG_EXPR = `SUM(CASE WHEN sod.Name LIKE '%5 KG%' THEN sod.Qty ELSE 0 END)`;

export type JadwalStatus = "Draft" | "Terbit";

export interface JadwalCard {
  JadwalID: number;
  ArmadaID: number;
  SalesmanID: string | null;
  DriverName: string | null;
  JamJadwal: string | Date;
  // Real creation timestamp. Added after DashboardPengirimanJadwal already
  // had rows — those were backfilled from ModifiedDate (the closest proxy
  // available) at migration time, so for any Jadwal created before that
  // migration this is an approximation, not a true creation time; new
  // Jadwal get an accurate value from the column's own GETDATE() default.
  CreatedDate: string | Date;
  JamMulaiMuat: string | Date | null;
  JamAktualBerangkat: string | Date | null;
  Status: JadwalStatus;
  TotalKantong: number;
  // Raw (un-halved) bag counts underlying TotalKantong — Qty10KG +
  // Qty5KG/2 == TotalKantong, same JADWAL_KANTONG_10KG_EXPR/
  // JADWAL_KANTONG_5KG_EXPR split already used elsewhere in this file (see
  // getDriverJadwalList below). Added for the board header's "10KG/5KG
  // terpisah" summary.
  Qty10KG: number;
  Qty5KG: number;
  // Renamed from TotalDO — during Draft this counts SO lines, not DO
  // documents (there are none yet). Same count either way since one SO
  // becomes exactly one DO, just a more accurate name.
  TotalStop: number;
  // Only ever set once, at startBerangkat — null for every Draft.
  JarakKM: number | null;
  // Estimated round-trip duration (OSRM), set alongside JarakKM at
  // startBerangkat — null for every Draft, and for any Terbit Jadwal
  // created before this column existed. Drives the auto-derived "Dalam
  // Perjalanan" / "Kembali ke Pabrik" segments on the board (see
  // computeArmadaTimelineSegments).
  DurasiMenit: number | null;
  // Set at selesaiMuat (loading finished, DO+SI created) — null until then,
  // and for every Jadwal created before this column existed. Drives the
  // board's new "Menunggu Keberangkatan" segment (JamSelesaiMuat ->
  // JamAktualBerangkat, open-ended while the latter is still null).
  JamSelesaiMuat: string | Date | null;
  // The real vehicle-return timestamp from a Satpam's Cek Datang, when one
  // exists (see vehicle-check.ts) — null for any Jadwal without a recorded
  // arrival check yet, in which case the board falls back to the
  // JamAktualBerangkat + DurasiMenit estimate (unchanged legacy behavior).
  JamKembaliAktual: string | null;
  // true = keberangkatan periode SEBELUMNYA yang masih berjalan saat periode
  // papan ini dimulai (14.00) — ditampilkan sebagai perpanjangan, tidak ikut
  // total/Bagikan periode ini. Hanya diisi getPengirimanBoard.
  Lanjutan?: boolean;
  // Estimated total busy duration: each stop's own bongkar/unloading time
  // (estimateDeliveryMinutes, delivery-duration.ts) plus pabrik->stop1->...
  // ->pabrik travel time — the real OSRM-derived DurasiMenit when already
  // known (Terbit), otherwise a haversine-distance heuristic (Draft, see
  // route-estimate.ts). Drives this card's width on the Papan Pengiriman
  // timeline, and is also what the armada-double-booking overlap check
  // (findOverlappingJadwalForArmada) uses to size each Jadwal's busy
  // window.
  EstimasiDurasiMenit: number;
  // The Wilayah/Kecamatan of whichever stop on this Jadwal's route sits
  // farthest (straight-line) from the pabrik — null when no stop has a
  // resolved DashboardMitraLocation, e.g. a Jadwal whose stops were never
  // geocoded. Computed alongside the travel-time estimate in
  // estimateTravelMinutesForJadwal (same bulk per-stop query), not a
  // route-order concept — just "how far does this run reach".
  LokasiTerjauh: { Wilayah: string; Kecamatan: string | null } | null;
  // true kalau ada sisa qty retur berkondisi Baik yang masih tersedia
  // untuk dijual ulang di mana pun dalam Jadwal ini -- lihat
  // src/lib/queries/retur-resale.ts. Dihitung EXISTS ringan di sini
  // (bukan panggil getSisaReturTersedia penuh) karena query ini
  // menghasilkan puluhan kartu sekaligus untuk seluruh board.
  AdaReturTersedia: boolean;
  // Status Health Check terbaru driver jadwal ini (null = belum dicek).
  HealthCheck: RingkasHealthCheck | null;
}

// A real DeliveryOrder created directly in the desktop ERP app (not through
// this dashboard's Buat Pemesanan -> Validasi Rute -> Berangkat flow) — see
// [[armada-expeditiondetail-linkage]] memory. Shown on the board as a
// read-only marker so an armada's real workload isn't invisible just
// because it was dispatched outside this dashboard.
export interface ExternalDelivery {
  DeliveryOrderID: string;
  VoucherNo: string;
  CustomerName: string;
  TransDate: string | Date;
  ArmadaID: number;
  TotalKantong: number;
  Qty10KG: number;
  Qty5KG: number;
}

// A Takeaway (Ambil Sendiri) DeliveryOrder — no Armada, no Jadwal, picked up
// directly by the customer. Shown as its own timeline row above the armada
// rows so it isn't invisible on the board just because it never went
// through the Jadwal/Berangkat flow.
export interface TakeawayOrder {
  DeliveryOrderID: string;
  VoucherNo: string;
  CustomerName: string;
  TransDate: string | Date;
  TotalKantong: number;
}

export async function getPengirimanBoard(
  businessDate: string
): Promise<{ armada: ArmadaRow[]; jadwal: JadwalCard[]; externalDeliveries: ExternalDelivery[]; takeawayOrders: TakeawayOrder[] }> {
  const pool = await getPool();
  const [armada, jadwalResult, externalResult, takeawayResult, pabrik] = await Promise.all([
    getArmadaList(),
    pool
      .request()
      .input("businessDate", sql.Date, businessDate).query(`
        -- StopDuration estimates each stop's on-site time (bongkar +
        -- driver-app confirmation) from its own kantong qty, then sums it
        -- per JadwalID so a Jadwal's timeline card width reflects the total
        -- time its stops need. The CASE mirrors estimateDeliveryMinutes in
        -- delivery-duration.ts exactly: piecewise-linear interpolation
        -- between reference points 0->0, 5->1, 10->3, 15->5, 20->7, 25->10,
        -- 30->13, 35->16, 40->20 (menit), then a flat 1-menit/kantong slope
        -- past 40. The "+ 3" mirrors CONFIRMATION_MINUTES_PER_STOP (same
        -- file) — fixed per-stop time for driver-app confirmation data
        -- entry, added outside the interpolation. ROUND(...,1) matches the
        -- TS side's rounding to avoid binary-float drift from the /5 steps.
        -- Needs its own per-stop (JadwalDetailID) grouping first — applying
        -- the formula to the Jadwal's already-combined TotalKantong instead
        -- would treat e.g. two 3-kantong stops as one 6-kantong block.
        -- Muatan cadangan (mitra Complimentary) bukan tujuan: tidak ada
        -- bongkar/konfirmasi, jadi tidak ikut estimasi durasi kartu.
        WITH StopQty AS (
            SELECT jd.JadwalID, jd.JadwalDetailID,
                   ISNULL(SUM(CASE WHEN sod.Name LIKE '%5 KG%' THEN sod.Qty / 2.0 ELSE sod.Qty END), 0) AS Qty
            FROM DashboardPengirimanJadwalDetail jd
            JOIN SalesOrder soq ON soq.SalesOrderID = jd.SalesOrderID
            LEFT JOIN SalesOrderDetail sod ON sod.SalesOrderID = jd.SalesOrderID
            WHERE jd.IsDeleted = 0 AND NOT ${MITRA_CADANGAN_EXISTS("soq")}
            GROUP BY jd.JadwalID, jd.JadwalDetailID
        ),
        StopDuration AS (
            SELECT JadwalID,
                   SUM(ROUND(CASE
                     WHEN Qty <= 0 THEN 0
                     WHEN Qty <= 5 THEN Qty / 5.0
                     WHEN Qty <= 10 THEN 1 + 2 * (Qty - 5) / 5.0
                     WHEN Qty <= 15 THEN 3 + 2 * (Qty - 10) / 5.0
                     WHEN Qty <= 20 THEN 5 + 2 * (Qty - 15) / 5.0
                     WHEN Qty <= 25 THEN 7 + 3 * (Qty - 20) / 5.0
                     WHEN Qty <= 30 THEN 10 + 3 * (Qty - 25) / 5.0
                     WHEN Qty <= 35 THEN 13 + 3 * (Qty - 30) / 5.0
                     WHEN Qty <= 40 THEN 16 + 4 * (Qty - 35) / 5.0
                     ELSE Qty - 20
                   END, 1) + 3) AS EstimasiDurasiMenit
            FROM StopQty
            GROUP BY JadwalID
        )
        SELECT
            j.JadwalID,
            j.ArmadaID,
            j.SalesmanID,
            sm.Name AS DriverName,
            j.JamJadwal,
            j.CreatedDate,
            j.JamMulaiMuat,
            j.JamAktualBerangkat,
            j.JamSelesaiMuat,
            j.Status,
            ISNULL(${JADWAL_KANTONG_EXPR}, 0) AS TotalKantong,
            ISNULL(${JADWAL_KANTONG_10KG_EXPR}, 0) AS Qty10KG,
            ISNULL(${JADWAL_KANTONG_5KG_EXPR}, 0) AS Qty5KG,
            -- Tujuan sungguhan saja (muatan cadangan bukan tujuan).
            COUNT(DISTINCT CASE WHEN mcj.BusinessPartnerID IS NULL THEN jd.JadwalDetailID END) AS TotalStop,
            j.JarakKM,
            j.DurasiMenit,
            ISNULL(sdur.EstimasiDurasiMenit, 0) AS EstimasiDurasiMenit,
            CASE WHEN EXISTS (
                SELECT 1
                FROM DashboardPengirimanStopDeliveryItem sdi
                JOIN DashboardPengirimanStopDelivery sd2 ON sd2.StopDeliveryID = sdi.StopDeliveryID
                JOIN DashboardPengirimanJadwalDetail jd2 ON jd2.JadwalDetailID = sd2.JadwalDetailID
                WHERE jd2.JadwalID = j.JadwalID
                  AND sdi.KondisiRetur = 'BAIK'
                  AND sdi.QtyRetur > ISNULL((SELECT SUM(Qty) FROM DashboardPengirimanReturResale WHERE StopDeliveryItemID = sdi.StopDeliveryItemID), 0)
            ) THEN 1 ELSE 0 END AS AdaReturTersedia
        FROM DashboardPengirimanJadwal j
        LEFT JOIN Salesman sm ON sm.SalesmanID = j.SalesmanID
        LEFT JOIN DashboardPengirimanJadwalDetail jd ON jd.JadwalID = j.JadwalID AND jd.IsDeleted = 0
        LEFT JOIN SalesOrder soj ON soj.SalesOrderID = jd.SalesOrderID
        LEFT JOIN DashboardMitraCadangan mcj ON mcj.BusinessPartnerID = soj.BusinessPartnerID
        LEFT JOIN SalesOrderDetail sod ON sod.SalesOrderID = jd.SalesOrderID
        LEFT JOIN StopDuration sdur ON sdur.JadwalID = j.JadwalID
        WHERE j.IsDeleted = 0
          -- businessDate is a 14:00 WIB rollover label, not a plain calendar
          -- date (see ROLLOVER_HOUR in business-date.ts): it spans 14:00 WIB
          -- the day before through 13:59 WIB the labeled day itself, so the
          -- window here shifts by ROLLOVER_HOUR (14) instead of a plain
          -- midnight-to-midnight day. Kept as WIB->UTC (-7h) on top of that,
          -- same convention as the rest of this file's businessDate filters.
          -- Jendela dimulai SATU periode lebih awal: keberangkatan periode
          -- sebelumnya yang masih berjalan melewati 14.00 ikut ditampilkan
          -- sebagai kartu lanjutan (disaring di TS setelah query).
          AND j.JamJadwal >= DATEADD(HOUR, 7, DATEADD(DAY, -2, CAST(@businessDate AS DATETIME))) AND j.JamJadwal < DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME))
        GROUP BY j.JadwalID, j.ArmadaID, j.SalesmanID, sm.Name, j.JamJadwal, j.CreatedDate, j.JamMulaiMuat, j.JamAktualBerangkat, j.JamSelesaiMuat, j.Status, j.JarakKM, j.DurasiMenit, sdur.EstimasiDurasiMenit
        ORDER BY j.JamJadwal
      `),
    pool
      .request()
      .input("businessDate", sql.Date, businessDate).query(`
        -- VehicleMap resolves an armada three different ways because
        -- DeliveryOrder.VehicleNo's real-world convention has drifted over
        -- the years: the desktop ERP app writes the linked
        -- ExpeditionDetailID (e.g. "0120", confirmed live), this dashboard
        -- used to write the armada's own nickname (DashboardArmada.Nama,
        -- e.g. "GM 14"), and now writes the real plate
        -- (ExpeditionDetail.VehicleNo, e.g. "AE 9874 SH") once linked — see
        -- [[armada-expeditiondetail-linkage]].
        WITH VehicleMap AS (
            SELECT a.ArmadaID, a.ExpeditionDetailID AS Key1, ed.VehicleNo AS Key2, a.Nama AS Key3
            FROM DashboardArmada a
            LEFT JOIN ExpeditionDetail ed ON ed.ExpeditionDetailID = a.ExpeditionDetailID AND ed.IsDeleted = 0
            WHERE a.IsDeleted = 0
        ),
        -- Delivered, not Qty -- confirmed live (2026-09-04) that DeliveryOrderDetail.Qty
        -- can be wildly stale/corrupted for some self-pickup DOs (e.g. Qty=852 vs a real
        -- Delivered=12), while Delivered always reflects what was actually confirmed
        -- shipped. Same fix applied to the takeawayResult query below.
        DoQty AS (
            SELECT DeliveryOrderID,
                   SUM(CASE WHEN Name LIKE '%5 KG%' THEN Delivered / 2.0 ELSE Delivered END) AS TotalKantong,
                   SUM(CASE WHEN Name LIKE '%5 KG%' THEN 0 ELSE Delivered END) AS Qty10KG,
                   SUM(CASE WHEN Name LIKE '%5 KG%' THEN Delivered ELSE 0 END) AS Qty5KG
            FROM DeliveryOrderDetail
            GROUP BY DeliveryOrderID
        )
        SELECT
            do_.DeliveryOrderID,
            do_.VoucherNo,
            ISNULL(bp.Name, 'Tidak Diketahui') AS CustomerName,
            do_.TransDate,
            vm.ArmadaID,
            ISNULL(dq.TotalKantong, 0) AS TotalKantong,
            ISNULL(dq.Qty10KG, 0) AS Qty10KG,
            ISNULL(dq.Qty5KG, 0) AS Qty5KG
        FROM DeliveryOrder do_
        JOIN VehicleMap vm ON do_.VehicleNo <> '' AND (do_.VehicleNo = vm.Key1 OR do_.VehicleNo = vm.Key2 OR do_.VehicleNo = vm.Key3)
        LEFT JOIN BusinessPartner bp ON bp.BusinessPartnerID = do_.BusinessPartnerID
        LEFT JOIN DoQty dq ON dq.DeliveryOrderID = do_.DeliveryOrderID
        WHERE do_.IsDeleted = 0
          -- Plain WIB-calendar-date match, NOT the 14:00-WIB-rollover window
          -- used elsewhere in this file (JamJadwal) — deliberately
          -- different. Every row reaching this query is, by construction,
          -- desktop-ERP-originated (the NOT EXISTS below excludes anything
          -- this dashboard itself created), and confirmed live that the
          -- desktop app writes TransDate as a NAIVE WIB wall-clock value
          -- (no UTC shift), NOT true UTC like this dashboard's own
          -- GETDATE()/resolveBusinessDateTime writes. The rollover window
          -- (originally used here too) was designed for true-UTC values
          -- AND additionally re-interprets any time-of-day >= 14:00 WIB as
          -- "belongs to the next business day" — appropriate for a
          -- dispatcher actively picking a JamJadwal, wrong for an
          -- already-dated ERP document where the time-of-day is often just
          -- incidental (e.g. a DO manually dated a day ahead for regulatory
          -- reasons keeps whatever time-of-day the desktop app auto-filled,
          -- with no intent to shift days). Confirmed live: DO
          -- MKE/DO/003707/2026-07/003/001, TransDate '2026-07-30 15:17:39'
          -- (WIB), was showing under businessDate 2026-07-31 with the old
          -- window — this plain date match correctly shows it under
          -- 2026-07-30 instead.
          AND CAST(do_.TransDate AS DATE) = @businessDate
          -- Excludes any DO already scheduled through this dashboard's own
          -- Jadwal flow, so it renders as a real Jadwal card instead of
          -- being double-counted here as an "external" one.
          AND NOT EXISTS (
              SELECT 1 FROM DashboardPengirimanJadwalDetail jd
              WHERE jd.DeliveryOrderID = do_.DeliveryOrderID AND jd.IsDeleted = 0
          )
        ORDER BY do_.TransDate
      `),
    pool
      .request()
      .input("businessDate", sql.Date, businessDate).query(`
        SELECT
            do_.DeliveryOrderID,
            do_.VoucherNo,
            ISNULL(bp.Name, 'Tidak Diketahui') AS CustomerName,
            do_.TransDate,
            -- Delivered, not Qty -- see the DoQty CTE comment on the externalDeliveries
            -- query above (same file, same DeliveryOrderDetail.Qty corruption risk).
            ISNULL(SUM(CASE WHEN dod.Name LIKE '%5 KG%' THEN dod.Delivered / 2.0 ELSE dod.Delivered END), 0) AS TotalKantong
        FROM DeliveryOrder do_
        LEFT JOIN BusinessPartner bp ON bp.BusinessPartnerID = do_.BusinessPartnerID
        LEFT JOIN DeliveryOrderDetail dod ON dod.DeliveryOrderID = do_.DeliveryOrderID
        WHERE do_.IsDeleted = 0
          AND do_.SalesmanID = '0127'
          -- TransDate here is written by this dashboard's own code via
          -- getNaiveWibTransDate() (takeaway-muatan.ts) -- a NAIVE-WIB, already
          -- rollover-labeled business-date value (confirmed live 2026-08-31
          -- against takeaway-muatan.ts's actual source; the comment that used to
          -- sit here claiming "true UTC / GETDATE()" was stale, left over
          -- from before takeaway.ts was migrated to getNaiveWibTransDate on
          -- 2026-08-27, and never updated -- the true-UTC + 14:00-rollover
          -- window this block used to apply here double-counted the
          -- rollover exactly like assertJamJadwalNotBeforeOrders did before
          -- its own fix, silently shifting every Takeaway card by up to a
          -- full day off its correct Periode). TransDate's DATE portion IS
          -- ALREADY the business-date label to match against -- no window
          -- arithmetic needed, same plain-date-match shape as the
          -- externalDeliveries query above (that one for a different
          -- reason: genuinely non-rollover desktop-ERP timestamps).
          AND CAST(do_.TransDate AS DATE) = @businessDate
        GROUP BY do_.DeliveryOrderID, do_.VoucherNo, bp.Name, do_.TransDate
        ORDER BY do_.TransDate
      `),
    getPabrikLocation(),
  ]);

  type BarisJadwal = Omit<JadwalCard, "JamKembaliAktual" | "LokasiTerjauh" | "HealthCheck">;
  const semuaBaris = jadwalResult.recordset as BarisJadwal[];
  // Awal periode papan = 14.00 WIB sehari sebelum label businessDate.
  const awalPeriode = new Date(`${shiftDateISO(businessDate, -1)}T${String(ROLLOVER_HOUR).padStart(2, "0")}:00:00+07:00`).getTime();
  const barisIni = semuaBaris.filter((jr) => new Date(jr.JamJadwal).getTime() >= awalPeriode);
  // Calon lanjutan: periode sebelumnya, sudah berangkat, dan belum kembali
  // sebelum periode ini dimulai.
  const calonLanjut = semuaBaris.filter(
    (jr) => new Date(jr.JamJadwal).getTime() < awalPeriode && jr.Status === "Terbit" && jr.JamAktualBerangkat != null
  );
  const kembaliCalon = await getJamKembaliAktualMap(calonLanjut.map((jr) => jr.JadwalID));
  const barisLanjut = calonLanjut.filter((jr) => {
    const k = kembaliCalon.get(jr.JadwalID);
    // Kembali kurang dari 5 menit setelah 14.00 tidak dianggap lanjutan
    // (kartunya hanya akan jadi garis tipis di tepi kiri).
    return k == null || Date.parse(k) > awalPeriode + 5 * 60_000;
  });
  const jadwalRows = [...barisLanjut, ...barisIni];
  const [{ travelByJadwalId, farthestByJadwalId }, jamKembaliMap, healthCheckMap] = await Promise.all([
    estimateTravelMinutesForJadwal(pool, pabrik, jadwalRows),
    getJamKembaliAktualMap(jadwalRows.map((jr) => jr.JadwalID)),
    getHealthCheckRingkasPerJadwal(jadwalRows),
  ]);
  const idLanjut = new Set(barisLanjut.map((jr) => jr.JadwalID));
  const jadwal: JadwalCard[] = jadwalRows
    .map((jr) => ({
      ...jr,
      EstimasiDurasiMenit: jr.EstimasiDurasiMenit + (travelByJadwalId.get(jr.JadwalID) ?? 0),
      JamKembaliAktual: jamKembaliMap.get(jr.JadwalID) ?? null,
      LokasiTerjauh: farthestByJadwalId.get(jr.JadwalID) ?? null,
      AdaReturTersedia: Boolean(jr.AdaReturTersedia),
      HealthCheck: healthCheckMap.get(jr.JadwalID) ?? null,
      Lanjutan: idLanjut.has(jr.JadwalID),
    }))
    // Lanjutan yang belum kembali tetap dipertahankan hanya bila ujung
    // perkiraannya (jadwal + estimasi durasi) memang melewati 14.00.
    .filter(
      (j) =>
        !j.Lanjutan ||
        j.JamKembaliAktual != null ||
        new Date(j.JamJadwal).getTime() + j.EstimasiDurasiMenit * 60_000 > awalPeriode
    );

  return { armada, jadwal, externalDeliveries: externalResult.recordset, takeawayOrders: takeawayResult.recordset };
}

// Card status shown on the driver's own Tugas list — a 4th value not
// present in JadwalStatus itself ("Selesai") is derived here, never
// stored: true once every one of this Jadwal's stops has a
// DashboardPengirimanStopDelivery row with JamSelesai populated. See the
// design spec's "Perubahan Data Model" section for why this is computed
// rather than a new Jadwal.Status value.
export interface DriverJadwalCard {
  JadwalID: number;
  ArmadaNama: string;
  VehicleNo: string | null;
  JamJadwal: string | Date;
  Status: JadwalStatus;
  JamSelesaiMuat: string | Date | null;
  JamAktualBerangkat: string | Date | null;
  TotalStop: number; // tujuan sungguhan saja (tanpa muatan cadangan)
  StopSelesai: number;
  TotalKantong: number; // seluruh muatan, termasuk cadangan
  KantongCadangan: number; // muatan cadangan (mitra Complimentary), bukan tujuan
  // Jumlah kantong SUNGGUHAN per ukuran (5 KG tidak dibagi dua, beda dengan
  // TotalKantong/KantongCadangan yang memakai konvensi kapasitas setara 10 KG).
  // Kantong10KG/Kantong5KG = seluruh muatan termasuk cadangan.
  Kantong10KG: number;
  Kantong5KG: number;
  Cadangan10KG: number;
  Cadangan5KG: number;
  IsSelesai: boolean;
  // Departed but not every stop confirmed yet — the same predicate the
  // SQL's own ORDER BY already floats to the top; exposed explicitly so
  // the client can render it sticky rather than re-deriving the same
  // condition from JamAktualBerangkat + StopSelesai/TotalStop.
  IsBerjalan: boolean;
  // (Actual or scheduled departure) + a one-way haversine travel estimate
  // to the farthest stop (estimateOneWayTravelMinutes) — an indicative
  // "estimasi sampai", not a precise per-stop ETA. Null when no stop on
  // this Jadwal has a resolved DashboardMitraLocation to estimate from.
  EstimasiSampai: string | null;
}

// dateISO is a 14:00-WIB-rollover business-date label (see ROLLOVER_HOUR
// in business-date.ts), same convention as everywhere else in this file —
// the driver's date picker on the Tugas screen (tugas-list.tsx) picks one
// calendar date as that label, and the results reflect that label's full
// [date-1 14:00 WIB, date 13:59 WIB) window, not just that calendar day's
// 00:00-23:59. Deliberately made consistent with the default "today" load
// (both this function's non-picker calling paths) rather than giving the
// picker its own, different date semantics.
//
// EXCEPTION when dateISO is genuinely today's own business date: any
// Jadwal for this driver that has already departed and still has an
// unfinished stop is included too, regardless of which period it
// departed in — a driver still out on a long trip when the day rolls
// over must not lose their own in-progress card. This carve-over is
// intentionally NOT applied when dateISO is some other, manually-picked
// date (see the @includeInProgress gate below) — an unrelated
// in-progress trip has no business bleeding into an unrelated date's view.
//
// The StopAgg CTE pre-aggregates to exactly one row per JadwalDetailID
// BEFORE joining up to the Jadwal level — same reason getPengirimanBoard's
// own StopQty/StopDuration CTEs exist in this file: SalesOrderDetail is
// one-to-many per stop, so joining it directly at the Jadwal-grouped level
// would fan out and make COUNT(jd.JadwalDetailID)/SUM(...) count each stop
// once per its own SalesOrderDetail line instead of once per stop.
export async function getDriverJadwalList(salesmanId: string, dateISO: string): Promise<DriverJadwalCard[]> {
  const pool = await getPool();
  // The "still mid-task, any date" carve-over below only makes sense for
  // the driver's own CURRENT task list — tugas-list.tsx's free-form date
  // picker can request an arbitrary past/future date too, and an
  // unrelated in-progress trip has no business bleeding into that
  // specific date's view. Gated on a SQL param (not a JS if/else building
  // two different query strings) so there's exactly one query to reason
  // about.
  const includeInProgress = dateISO === getBusinessDateISO();
  const result = await pool
    .request()
    .input("salesmanId", sql.VarChar(16), salesmanId)
    .input("date", sql.Date, dateISO)
    .input("includeInProgress", sql.Bit, includeInProgress).query(`
      WITH StopAgg AS (
          -- IsCadangan: SO mitra Cadangan (Complimentary) — muatan cadangan,
          -- bukan tujuan: tidak dihitung sebagai stop, kantongnya tetap ikut
          -- total muatan.
          SELECT jd.JadwalID, jd.JadwalDetailID,
                 ISNULL(${JADWAL_KANTONG_EXPR}, 0) AS Kantong,
                 ISNULL(${JADWAL_KANTONG_10KG_EXPR}, 0) AS Kantong10KG,
                 ISNULL(${JADWAL_KANTONG_5KG_EXPR}, 0) AS Kantong5KG,
                 CASE WHEN sd.JamSelesai IS NOT NULL THEN 1 ELSE 0 END AS IsSelesai,
                 CASE WHEN ${MITRA_CADANGAN_EXISTS("so")} THEN 1 ELSE 0 END AS IsCadangan
          FROM DashboardPengirimanJadwalDetail jd
          JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
          LEFT JOIN SalesOrderDetail sod ON sod.SalesOrderID = jd.SalesOrderID
          LEFT JOIN DashboardPengirimanStopDelivery sd ON sd.JadwalDetailID = jd.JadwalDetailID
          WHERE jd.IsDeleted = 0
          GROUP BY jd.JadwalID, jd.JadwalDetailID, sd.JamSelesai, so.BusinessPartnerID
      )
      SELECT
          j.JadwalID,
          a.Nama AS ArmadaNama,
          ed.VehicleNo,
          j.JamJadwal,
          j.Status,
          j.JamSelesaiMuat,
          j.JamAktualBerangkat,
          SUM(CASE WHEN sa.IsCadangan = 0 THEN 1 ELSE 0 END) AS TotalStop,
          SUM(CASE WHEN sa.IsCadangan = 0 THEN sa.IsSelesai ELSE 0 END) AS StopSelesai,
          SUM(sa.Kantong) AS TotalKantong,
          SUM(CASE WHEN sa.IsCadangan = 1 THEN sa.Kantong ELSE 0 END) AS KantongCadangan,
          SUM(sa.Kantong10KG) AS Kantong10KG,
          SUM(sa.Kantong5KG) AS Kantong5KG,
          SUM(CASE WHEN sa.IsCadangan = 1 THEN sa.Kantong10KG ELSE 0 END) AS Cadangan10KG,
          SUM(CASE WHEN sa.IsCadangan = 1 THEN sa.Kantong5KG ELSE 0 END) AS Cadangan5KG
      FROM DashboardPengirimanJadwal j
      JOIN DashboardArmada a ON a.ArmadaID = j.ArmadaID
      LEFT JOIN ExpeditionDetail ed ON ed.ExpeditionDetailID = a.ExpeditionDetailID AND ed.IsDeleted = 0
      JOIN StopAgg sa ON sa.JadwalID = j.JadwalID
      WHERE j.SalesmanID = @salesmanId AND j.IsDeleted = 0
        AND (
          -- @date is a 14:00 WIB rollover business-date label, not a plain
          -- calendar date — the old CAST(JamJadwal AS DATE) = @date match
          -- silently dropped/misfiled any Jadwal scheduled after 14:00 WIB
          -- (it falls on the NEXT business date but the SAME calendar
          -- date's UTC-naive JamJadwal). Same window expression as
          -- getSatpamInspectionList/getDriverTimeline/getSatpamTimeline.
          (j.JamJadwal >= DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@date AS DATETIME)))
           AND j.JamJadwal < DATEADD(HOUR, 7, CAST(@date AS DATETIME)))
          -- OR (only when @date is genuinely today's business date, not an
          -- arbitrary date picked via tugas-list.tsx's own date picker):
          -- already departed (implies Terbit — JamAktualBerangkat is only
          -- ever set once, by konfirmasiBerangkat, which requires
          -- Status = 'Terbit' at that time) within the last 3 days AND at
          -- least one stop still has no
          -- DashboardPengirimanStopDelivery.JamSelesai — i.e. the driver
          -- is genuinely still mid-task on this Jadwal, regardless of
          -- which business-date period it departed in. Without this, a
          -- long-running trip that crosses the 14:00 WIB rollover drops
          -- off the driver's own Tugas list mid-delivery. The 3-day floor
          -- deliberately excludes genuinely stale/abandoned Jadwal (23
          -- found live, some 2+ weeks old) that never got a proper Selesai
          -- — those are a separate backlog-cleanup problem, not something
          -- a driver should suddenly see resurrected in their current
          -- task list.
          OR (
            @includeInProgress = 1
            AND j.JamAktualBerangkat IS NOT NULL
            AND j.JamAktualBerangkat >= DATEADD(DAY, -3, GETDATE())
            AND EXISTS (
              SELECT 1
              FROM DashboardPengirimanJadwalDetail jd2
              JOIN SalesOrder so2 ON so2.SalesOrderID = jd2.SalesOrderID
              LEFT JOIN DashboardPengirimanStopDelivery sd2 ON sd2.JadwalDetailID = jd2.JadwalDetailID
              WHERE jd2.JadwalID = j.JadwalID AND jd2.IsDeleted = 0 AND sd2.JamSelesai IS NULL
                AND NOT ${MITRA_CADANGAN_EXISTS("so2")}
            )
          )
        )
      GROUP BY j.JadwalID, a.Nama, ed.VehicleNo, j.JamJadwal, j.Status, j.JamSelesaiMuat, j.JamAktualBerangkat
      -- A Jadwal that's actually in progress (departed, not every stop
      -- confirmed yet) floats to the top regardless of its own JamJadwal —
      -- that's the one the driver needs to act on right now, not
      -- necessarily whichever was scheduled earliest. Everything else
      -- (not yet departed, or already fully Selesai) keeps the original
      -- schedule-time order as the secondary sort. Secondary sort is
      -- DESCENDING (most recently/soonest-scheduled departure first) per
      -- the Tugas screen's own display order -- the in-progress card is
      -- rendered sticky client-side regardless of where it falls here, so
      -- this ORDER BY only governs the rest of the list.
      ORDER BY
        CASE WHEN j.JamAktualBerangkat IS NOT NULL
                  AND SUM(CASE WHEN sa.IsCadangan = 0 THEN sa.IsSelesai ELSE 0 END) < SUM(CASE WHEN sa.IsCadangan = 0 THEN 1 ELSE 0 END)
             THEN 0 ELSE 1 END,
        j.JamJadwal DESC
    `);
  const rows = (result.recordset as Omit<DriverJadwalCard, "IsSelesai" | "IsBerjalan" | "EstimasiSampai">[]).map((r) => ({
    ...r,
    IsSelesai: r.TotalStop > 0 && r.StopSelesai === r.TotalStop,
    IsBerjalan: r.JamAktualBerangkat != null && r.StopSelesai < r.TotalStop,
  }));

  const estimasiByJadwal = await getEstimasiSampaiPerJadwal(
    pool,
    rows.map((r) => r.JadwalID)
  );
  return rows.map((r) => ({ ...r, EstimasiSampai: estimasiByJadwal.get(r.JadwalID) ?? null }));
}

// Bulk one-way "estimasi sampai" (ETA at the farthest stop) for a list of
// Jadwal — (actual departure if already berangkat, else scheduled
// JamJadwal) + estimateOneWayTravelMinutes to that Jadwal's own stops, in
// Urutan order. A haversine heuristic (see route-estimate.ts), not a
// precise per-stop ETA -- same caveat as EstimasiDurasiMenit on the
// desktop board, just one-way instead of round-trip. Returns no entry for
// a Jadwal with zero stops resolved to a DashboardMitraLocation.
async function getEstimasiSampaiPerJadwal(pool: sql.ConnectionPool, jadwalIds: number[]): Promise<Map<number, string>> {
  const result = new Map<number, string>();
  if (jadwalIds.length === 0) return result;

  const stopsRequest = pool.request();
  const stopsPlaceholders = jadwalIds.map((id, i) => {
    stopsRequest.input(`jid${i}`, sql.Int, id);
    return `@jid${i}`;
  });
  const headerRequest = pool.request();
  const headerPlaceholders = jadwalIds.map((id, i) => {
    headerRequest.input(`hid${i}`, sql.Int, id);
    return `@hid${i}`;
  });
  const [pabrik, stopsResult, headerResult] = await Promise.all([
    getPabrikLocation(),
    stopsRequest.query(`
      SELECT x.JadwalID, x.StopLatitude AS Latitude, x.StopLongitude AS Longitude
      FROM (
        -- Koordinat stop = snapshot / lokasi terpilih / utama (STOP_LOKASI_COLUMNS).
        SELECT jd.JadwalID, jd.Urutan, ${STOP_LOKASI_COLUMNS("jd")}
        FROM DashboardPengirimanJadwalDetail jd
        JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
        JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
        ${STOP_LOKASI_JOIN("jd", "so")}
        WHERE jd.JadwalID IN (${stopsPlaceholders.join(",")}) AND jd.IsDeleted = 0
      ) x
      ORDER BY x.JadwalID, x.Urutan
    `),
    headerRequest.query(
      `SELECT JadwalID, JamJadwal, JamAktualBerangkat FROM DashboardPengirimanJadwal WHERE JadwalID IN (${headerPlaceholders.join(",")})`
    ),
  ]);
  const pabrikLatLng: LatLng = { lat: pabrik.latitude, lng: pabrik.longitude };

  const stopsByJadwal = new Map<number, LatLng[]>();
  for (const row of stopsResult.recordset as { JadwalID: number; Latitude: number | null; Longitude: number | null }[]) {
    if (row.Latitude == null || row.Longitude == null) continue;
    const list = stopsByJadwal.get(row.JadwalID) ?? [];
    list.push({ lat: row.Latitude, lng: row.Longitude });
    stopsByJadwal.set(row.JadwalID, list);
  }

  for (const jr of headerResult.recordset as { JadwalID: number; JamJadwal: Date; JamAktualBerangkat: Date | null }[]) {
    const stops = stopsByJadwal.get(jr.JadwalID);
    if (!stops || stops.length === 0) continue;
    const start = jr.JamAktualBerangkat ?? jr.JamJadwal;
    const minutes = estimateOneWayTravelMinutes(pabrikLatLng, stops);
    result.set(jr.JadwalID, new Date(start.getTime() + minutes * 60 * 1000).toISOString());
  }
  return result;
}

export interface JadwalHeader {
  ArmadaNama: string;
  VehicleNo: string | null;
  // BBM budget inputs for the driver-app's Isi BBM screen: quota liters =
  // JarakKM * KonsumsiBBM (L/km), quota cost = quota liters *
  // BiayaBBMPerLiter. Any of these can be null (JarakKM unset on a Draft
  // Jadwal, or KonsumsiBBM/BiayaBBMPerLiter never configured on this
  // Armada) — the dialog falls back to "no split" when the quota can't be
  // computed.
  JarakKM: number | null;
  KonsumsiBBM: number | null;
  BiayaBBMPerLiter: number | null;
  QrMyPertaminaPath: string | null;
}

// Vehicle info for the Pengiriman screen's floating top bar ("Hino Truck •
// AE 9045 TK") — same Armada/ExpeditionDetail join as getDriverJadwalList
// above, just keyed directly by JadwalID since that screen already has the
// ID from the URL rather than a driver+date pair.
export async function getJadwalHeader(jadwalId: number): Promise<JadwalHeader> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId).query(`
      SELECT a.Nama AS ArmadaNama, ed.VehicleNo, j.JarakKM, a.KonsumsiBBM, a.BiayaBBMPerLiter, a.QrMyPertaminaPath
      FROM DashboardPengirimanJadwal j
      JOIN DashboardArmada a ON a.ArmadaID = j.ArmadaID
      LEFT JOIN ExpeditionDetail ed ON ed.ExpeditionDetailID = a.ExpeditionDetailID AND ed.IsDeleted = 0
      WHERE j.JadwalID = @jadwalId AND j.IsDeleted = 0
    `);
  const row = result.recordset[0] as JadwalHeader | undefined;
  if (!row) throw new AppError("Jadwal tidak ditemukan.");
  return row;
}

export interface DriverTimelineBBM {
  waktuMasukSpbu: string;
  waktuIsi: string | null;
  liter: number | null;
}

export interface DriverTimelineKendala {
  waktuLapor: string;
  jenisKendala: string;
}

export interface DriverTimelineEntry {
  jadwalId: number;
  armadaNama: string;
  vehicleNo: string | null;
  jamAktualBerangkat: string;
  totalStop: number;
  totalKantong: number;
  bbm: DriverTimelineBBM[];
  kendala: DriverTimelineKendala[];
}

// Timeline for driver-app's original Riwayat tab (BBM/Kendala detail view,
// superseded by the redesigned Riwayat screen's getDriverJadwalList-based
// card list, but kept as its own still-valid data shape) — completed
// Jadwal (HAVING COUNT(...) = SUM(IsSelesai)) whose actual departure falls
// in the current 14:00-WIB-rollover business-date window (see
// ROLLOVER_HOUR in business-date.ts). Each
// entry carries its own BBM refuel and Kendala report rows (fetched
// separately below and merged in, the same "fetch flat rows once, group
// by parent ID in TS" shape as getVehicleChecksForJadwal groups photos) —
// both are shown as compact lines inside the Jadwal's own timeline card,
// never as separate timeline entries.
export async function getDriverTimeline(salesmanId: string, businessDateISO: string): Promise<DriverTimelineEntry[]> {
  const pool = await getPool();
  const jadwalResult = await pool
    .request()
    .input("salesmanId", sql.VarChar(16), salesmanId)
    .input("businessDate", sql.Date, businessDateISO).query(`
      WITH StopAgg AS (
          -- IsCadangan: SO mitra Cadangan (Complimentary) — muatan cadangan,
          -- bukan tujuan: tidak dihitung sebagai stop, kantongnya tetap ikut
          -- total muatan.
          SELECT jd.JadwalID, jd.JadwalDetailID,
                 ISNULL(${JADWAL_KANTONG_EXPR}, 0) AS Kantong,
                 CASE WHEN sd.JamSelesai IS NOT NULL THEN 1 ELSE 0 END AS IsSelesai,
                 CASE WHEN ${MITRA_CADANGAN_EXISTS("so")} THEN 1 ELSE 0 END AS IsCadangan
          FROM DashboardPengirimanJadwalDetail jd
          JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
          LEFT JOIN SalesOrderDetail sod ON sod.SalesOrderID = jd.SalesOrderID
          LEFT JOIN DashboardPengirimanStopDelivery sd ON sd.JadwalDetailID = jd.JadwalDetailID
          WHERE jd.IsDeleted = 0
          GROUP BY jd.JadwalID, jd.JadwalDetailID, sd.JamSelesai, so.BusinessPartnerID
      )
      SELECT
          j.JadwalID,
          a.Nama AS ArmadaNama,
          ed.VehicleNo,
          j.JamAktualBerangkat,
          SUM(CASE WHEN sa.IsCadangan = 0 THEN 1 ELSE 0 END) AS TotalStop,
          SUM(sa.Kantong) AS TotalKantong
      FROM DashboardPengirimanJadwal j
      JOIN DashboardArmada a ON a.ArmadaID = j.ArmadaID
      LEFT JOIN ExpeditionDetail ed ON ed.ExpeditionDetailID = a.ExpeditionDetailID AND ed.IsDeleted = 0
      JOIN StopAgg sa ON sa.JadwalID = j.JadwalID
      WHERE j.SalesmanID = @salesmanId AND j.IsDeleted = 0
        -- businessDate is a 14:00 WIB rollover label — same window as
        -- getSatpamInspectionList (satpam-inspection.ts).
        AND j.JamAktualBerangkat >= DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
        AND j.JamAktualBerangkat < DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME))
      GROUP BY j.JadwalID, a.Nama, ed.VehicleNo, j.JamAktualBerangkat
      -- Selesai = semua tujuan sungguhan selesai (muatan cadangan tidak pernah
      -- "diselesaikan" driver).
      HAVING SUM(CASE WHEN sa.IsCadangan = 0 THEN 1 ELSE 0 END) = SUM(CASE WHEN sa.IsCadangan = 0 THEN sa.IsSelesai ELSE 0 END)
      ORDER BY j.JamAktualBerangkat DESC
    `);

  const jadwalRows = jadwalResult.recordset as {
    JadwalID: number;
    ArmadaNama: string;
    VehicleNo: string | null;
    JamAktualBerangkat: Date;
    TotalStop: number;
    TotalKantong: number;
  }[];

  if (jadwalRows.length === 0) return [];

  const jadwalIds = jadwalRows.map((r) => r.JadwalID);
  const request = pool.request();
  const placeholders = jadwalIds.map((id, i) => {
    request.input(`j${i}`, sql.Int, id);
    return `@j${i}`;
  });

  const [bbmResult, kendalaResult] = await Promise.all([
    request.query(`
      SELECT JadwalID, WaktuMasukSpbu, WaktuIsi, Liter
      FROM DashboardPengirimanBBM
      WHERE JadwalID IN (${placeholders.join(",")})
      ORDER BY WaktuMasukSpbu
    `),
    pool
      .request()
      .query(
        // Separate request object — the one above already consumed its
        // positional @j0.. inputs for the BBM query; mssql request objects
        // are single-use per set of bound inputs.
        `SELECT JadwalID, WaktuLapor, JenisKendala FROM DashboardPengirimanKendala WHERE JadwalID IN (${jadwalIds.join(",")}) ORDER BY WaktuLapor`
      ),
  ]);

  const bbmByJadwal = new Map<number, DriverTimelineBBM[]>();
  for (const r of bbmResult.recordset as { JadwalID: number; WaktuMasukSpbu: Date; WaktuIsi: Date | null; Liter: number | null }[]) {
    const list = bbmByJadwal.get(r.JadwalID) ?? [];
    list.push({ waktuMasukSpbu: r.WaktuMasukSpbu.toISOString(), waktuIsi: r.WaktuIsi?.toISOString() ?? null, liter: r.Liter });
    bbmByJadwal.set(r.JadwalID, list);
  }

  const kendalaByJadwal = new Map<number, DriverTimelineKendala[]>();
  for (const r of kendalaResult.recordset as { JadwalID: number; WaktuLapor: Date; JenisKendala: string }[]) {
    const list = kendalaByJadwal.get(r.JadwalID) ?? [];
    list.push({ waktuLapor: r.WaktuLapor.toISOString(), jenisKendala: r.JenisKendala });
    kendalaByJadwal.set(r.JadwalID, list);
  }

  return jadwalRows.map((r) => ({
    jadwalId: r.JadwalID,
    armadaNama: r.ArmadaNama,
    vehicleNo: r.VehicleNo,
    jamAktualBerangkat: r.JamAktualBerangkat.toISOString(),
    totalStop: r.TotalStop,
    totalKantong: r.TotalKantong,
    bbm: bbmByJadwal.get(r.JadwalID) ?? [],
    kendala: kendalaByJadwal.get(r.JadwalID) ?? [],
  }));
}

// Bulk-resolves the travel-time component of EstimasiDurasiMenit, and the
// farthest-from-pabrik stop's Wilayah/Kecamatan (JadwalCard.LokasiTerjauh),
// for every Jadwal on the board in a single extra query (rather than one
// round-trip per Jadwal) — fetches every stop's coordinates + Wilayah/
// Kecamatan grouped by JadwalID (ordered by Urutan, though both the
// haversine travel estimate and the farthest-stop pick are order-independent
// — travel sums a per-leg distance regardless of iteration order, and
// farthest just takes a max), then per Jadwal prefers the real OSRM
// DurasiMenit (Terbit, already travel-only — see startBerangkat) over the
// haversine heuristic (Draft, or a legacy Terbit row created before
// DurasiMenit existed).
// Exported for Pemesanan's Papan Kendaraan (lokasi terjauh per pengiriman) —
// only JadwalID + DurasiMenit are read from each row.
export async function estimateTravelMinutesForJadwal(
  pool: sql.ConnectionPool,
  pabrik: { latitude: number; longitude: number },
  jadwalRows: Pick<JadwalCard, "JadwalID" | "DurasiMenit">[]
): Promise<{
  travelByJadwalId: Map<number, number>;
  farthestByJadwalId: Map<number, { Wilayah: string; Kecamatan: string | null } | null>;
}> {
  const travelByJadwalId = new Map<number, number>();
  const farthestByJadwalId = new Map<number, { Wilayah: string; Kecamatan: string | null } | null>();
  if (jadwalRows.length === 0) return { travelByJadwalId, farthestByJadwalId };

  const request = pool.request();
  const placeholders = jadwalRows.map((jr, i) => {
    request.input(`jid${i}`, sql.Int, jr.JadwalID);
    return `@jid${i}`;
  });
  const stopsResult = await request.query(`
    SELECT x.JadwalID, x.StopLatitude AS Latitude, x.StopLongitude AS Longitude,
           ISNULL(NULLIF(LTRIM(RTRIM(x.StopWilayah)), ''), 'Tidak Diketahui') AS Wilayah,
           x.StopKecamatan AS Kecamatan
    FROM (
      -- Pengelompokan wilayah/kecamatan + waktu tempuh memakai lokasi stop
      -- (snapshot / terpilih / utama), bukan selalu lokasi utama mitra.
      SELECT jd.JadwalID, jd.Urutan, ${STOP_LOKASI_COLUMNS("jd")}
      FROM DashboardPengirimanJadwalDetail jd
      JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
      JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
      ${STOP_LOKASI_JOIN("jd", "so")}
      WHERE jd.JadwalID IN (${placeholders.join(",")}) AND jd.IsDeleted = 0
    ) x
    ORDER BY x.JadwalID, x.Urutan
  `);
  type StopRow = { JadwalID: number; Latitude: number | null; Longitude: number | null; Wilayah: string; Kecamatan: string | null };
  const stopsByJadwal = new Map<number, LatLng[]>();
  const locatedStopsByJadwal = new Map<number, (LatLng & { Wilayah: string; Kecamatan: string | null })[]>();
  for (const row of stopsResult.recordset as StopRow[]) {
    if (row.Latitude == null || row.Longitude == null) continue;
    const arr = stopsByJadwal.get(row.JadwalID) ?? [];
    arr.push({ lat: row.Latitude, lng: row.Longitude });
    stopsByJadwal.set(row.JadwalID, arr);
    const located = locatedStopsByJadwal.get(row.JadwalID) ?? [];
    located.push({ lat: row.Latitude, lng: row.Longitude, Wilayah: row.Wilayah, Kecamatan: row.Kecamatan });
    locatedStopsByJadwal.set(row.JadwalID, located);
  }

  const pabrikLatLng: LatLng = { lat: pabrik.latitude, lng: pabrik.longitude };
  for (const jr of jadwalRows) {
    const travel = jr.DurasiMenit ?? estimateTravelMinutes(pabrikLatLng, stopsByJadwal.get(jr.JadwalID) ?? []);
    travelByJadwalId.set(jr.JadwalID, travel);

    const located = locatedStopsByJadwal.get(jr.JadwalID) ?? [];
    let farthest: { Wilayah: string; Kecamatan: string | null } | null = null;
    let farthestKm = -1;
    for (const stop of located) {
      const km = haversineKm(pabrikLatLng, stop);
      if (km > farthestKm) {
        farthestKm = km;
        farthest = { Wilayah: stop.Wilayah, Kecamatan: stop.Kecamatan };
      }
    }
    farthestByJadwalId.set(jr.JadwalID, farthest);
  }
  return { travelByJadwalId, farthestByJadwalId };
}

export interface JadwalDetailRow {
  JadwalDetailID: number;
  SalesOrderID: string;
  DeliveryOrderID: string | null;
  // encodeInvoiceToken(SalesInvoiceID) when a SalesInvoice exists for this
  // stop (set at selesaiMuat, alongside DeliveryOrderID) — null otherwise.
  // The client never sees the raw SalesInvoiceID, only this opaque token,
  // used to build the print URL /mkesindo/invoice/{InvoiceToken}.
  InvoiceToken: string | null;
  Urutan: number;
  CustomerName: string;
  Qty: number;
  // Portion of Qty that's free/bonus (not billed) — always <= Qty.
  BonusQty: number;
  // Raw (un-halved) per-kemasan bag counts — see formatKemasanQty in
  // lib/format.ts. Qty10KG + Qty5KG/2 == Qty (the 10KG-equivalent total).
  Qty10KG: number;
  Qty5KG: number;
  Wilayah: string;
  Kecamatan: string | null;
  Alamat: string | null;
  MobileNo: string | null;
  Latitude: number | null;
  Longitude: number | null;
  // BusinessPartner.PriceLevel (1-8) — resolved to a Rupiah/kantong figure
  // client-side via getPriceLevelOptions(), same pattern as mitra-list.tsx
  // and mitra-do-panel.tsx. Feeds Efektifitas Armada's weighted-average
  // selling price in RouteValidationDialog. Null when the mitra has no
  // price level set.
  PriceLevel: number | null;
  // Lokasi pengiriman terpilih untuk stop ini (NULL = lokasi utama) dan
  // apakah alamatnya sudah dibekukan (KirimDibekukanAt terisi saat DO
  // dibuat). Wilayah/Kecamatan/Alamat/MobileNo/Latitude/Longitude di atas
  // sudah ter-resolve lewat STOP_LOKASI_COLUMNS (snapshot → terpilih → utama).
  LokasiPengirimanID: number | null;
  LokasiDibekukan: boolean;
  // Mitra Cadangan (stok es gratis cadangan, mis. "Complimentary") — BUKAN
  // tujuan antar: Latitude/Longitude selalu null, dikecualikan dari rute,
  // Validasi Rute, dan Aplikasi Driver; DO/SI-nya tetap dibuat seperti biasa.
  IsCadangan: boolean;
}

// Always sources customer/qty/address from SalesOrder/SalesOrderDetail via
// jd.SalesOrderID, uniformly for Draft and Terbit — DeliveryOrderID is
// bookkeeping only (set once real DO rows exist after publish), never a
// read dependency. Ordered by Urutan so this doubles as "the current stop
// order" for the route-validation UI.
export async function getJadwalDetail(jadwalId: number): Promise<JadwalDetailRow[]> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId).query(`
      SELECT
          x.JadwalDetailID,
          x.SalesOrderID,
          x.DeliveryOrderID,
          x.SalesInvoiceID,
          x.Urutan,
          x.CustomerName,
          x.Qty, x.BonusQty, x.Qty10KG, x.Qty5KG,
          ISNULL(NULLIF(LTRIM(RTRIM(x.StopWilayah)), ''), 'Tidak Diketahui') AS Wilayah,
          x.StopKecamatan AS Kecamatan,
          x.StopAlamat AS Alamat,
          x.StopKontak AS MobileNo,
          x.StopLatitude AS Latitude,
          x.StopLongitude AS Longitude,
          x.PriceLevel,
          x.LokasiPengirimanID,
          CAST(CASE WHEN x.KirimDibekukanAt IS NOT NULL THEN 1 ELSE 0 END AS bit) AS LokasiDibekukan,
          x.StopIsCadangan AS IsCadangan
      FROM (
        -- Alamat/kontak/pin stop lewat STOP_LOKASI_COLUMNS (snapshot →
        -- lokasi terpilih → utama). Qty diagregasi di OUTER APPLY supaya
        -- kolom CASE di atas tidak perlu ikut GROUP BY.
        SELECT jd.JadwalDetailID, jd.SalesOrderID, jd.DeliveryOrderID, jd.SalesInvoiceID, jd.Urutan,
               jd.LokasiPengirimanID, jd.KirimDibekukanAt,
               bp.Name AS CustomerName, bp.PriceLevel,
               ISNULL(q.Qty, 0) AS Qty, ISNULL(q.BonusQty, 0) AS BonusQty,
               ISNULL(q.Qty10KG, 0) AS Qty10KG, ISNULL(q.Qty5KG, 0) AS Qty5KG,
               ${STOP_LOKASI_COLUMNS("jd")}
        FROM DashboardPengirimanJadwalDetail jd
        JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
        JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
        ${STOP_LOKASI_JOIN("jd", "so")}
        OUTER APPLY (
          SELECT ${JADWAL_KANTONG_EXPR} AS Qty,
                 ${JADWAL_BONUS_QTY_EXPR} AS BonusQty,
                 ${JADWAL_KANTONG_10KG_EXPR} AS Qty10KG,
                 ${JADWAL_KANTONG_5KG_EXPR} AS Qty5KG
          FROM SalesOrderDetail sod WHERE sod.SalesOrderID = jd.SalesOrderID
        ) q
        WHERE jd.JadwalID = @jadwalId AND jd.IsDeleted = 0
      ) x
      ORDER BY x.Urutan
    `);
  const rows = result.recordset as (Omit<JadwalDetailRow, "InvoiceToken"> & { SalesInvoiceID: string | null })[];
  return rows.map((r) => {
    const { SalesInvoiceID, ...rest } = r;
    return {
      ...rest,
      LokasiDibekukan: Boolean(rest.LokasiDibekukan),
      IsCadangan: Boolean(rest.IsCadangan),
      InvoiceToken: SalesInvoiceID ? encodeInvoiceToken(SalesInvoiceID) : null,
    };
  });
}

export interface AvailableSalesOrder {
  SalesOrderID: string;
  VoucherNo: string;
  CustomerName: string;
  Wilayah: string;
  Qty: number;
  Qty10KG: number;
  Qty5KG: number;
  BonusQty: number;
  TransDate: string | Date;
  DueDate: string | Date | null;
}

// SO is "available" for a departure on businessDate when: it's due within
// the last 7 days up to and including that day (a DueDate is the earliest
// it can ship, not the only day it can ship — an order that's overdue by a
// few days still needs to go out, so it stays available on later
// businessDates too, not just its original due date. Capped at 7 days back
// rather than left unbounded: the live SalesOrder table carries thousands
// of IsClosed=0 rows going back to 2018 that were evidently fulfilled
// through a process this dashboard doesn't track, so an unbounded lower
// bound would flood the picker with years of stale, not-actually-pending
// orders), it's open (not closed/deleted), no DeliveryOrder has been
// created from it yet, and it isn't already sitting in another active
// (non-deleted) Jadwal's detail rows — draft or published. Ordered by
// TransDate descending (newest SO first) per business priority —
// most-recently-placed orders surface first in the picker.
const AVAILABLE_SO_LOOKBACK_DAYS = 7;

export async function getAvailableSalesOrders(businessDate: string): Promise<AvailableSalesOrder[]> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("businessDate", sql.Date, businessDate)
    .input("lookbackDays", sql.Int, AVAILABLE_SO_LOOKBACK_DAYS).query(`
      SELECT
          so.SalesOrderID,
          so.VoucherNo,
          bp.Name AS CustomerName,
          ISNULL(NULLIF(LTRIM(RTRIM(bp.NPWPName)), ''), 'Tidak Diketahui') AS Wilayah,
          ISNULL(${JADWAL_KANTONG_EXPR}, 0) AS Qty,
          ISNULL(${JADWAL_KANTONG_10KG_EXPR}, 0) AS Qty10KG,
          ISNULL(${JADWAL_KANTONG_5KG_EXPR}, 0) AS Qty5KG,
          ISNULL(${JADWAL_BONUS_QTY_EXPR}, 0) AS BonusQty,
          so.TransDate,
          so.DueDate
      FROM SalesOrder so
      LEFT JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
      LEFT JOIN SalesOrderDetail sod ON sod.SalesOrderID = so.SalesOrderID
      WHERE so.IsDeleted = 0
        AND so.IsClosed = 0
        -- Same 14:00-WIB-rollover window as getPengirimanBoard's businessDate
        -- (not plain midnight-to-midnight) — see the comment there.
        AND so.DueDate >= DATEADD(DAY, -@lookbackDays, DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME))))
        AND so.DueDate < DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME))
        AND NOT EXISTS (
          SELECT 1 FROM DeliveryOrder do_ WHERE do_.SalesOrderID = so.SalesOrderID AND do_.IsDeleted = 0
        )
        AND NOT EXISTS (
          SELECT 1 FROM DashboardPengirimanJadwalDetail jd
          JOIN DashboardPengirimanJadwal j ON j.JadwalID = jd.JadwalID
          WHERE jd.SalesOrderID = so.SalesOrderID AND jd.IsDeleted = 0 AND j.IsDeleted = 0
        )
      GROUP BY so.SalesOrderID, so.VoucherNo, bp.Name, bp.NPWPName, so.DueDate, so.TransDate
      ORDER BY so.TransDate DESC
    `);
  return result.recordset;
}

// Sums the kantong quantity (same 5KG-halved convention as JADWAL_KANTONG_EXPR)
// across an arbitrary set of SalesOrderIDs — shared by the capacity check at
// draft creation and at "Tambahkan" time.
async function sumSalesOrderQty(pool: sql.ConnectionPool, salesOrderIds: string[]): Promise<number> {
  if (salesOrderIds.length === 0) return 0;
  const request = pool.request();
  const placeholders = salesOrderIds.map((id, i) => {
    request.input(`so${i}`, sql.VarChar(16), id);
    return `@so${i}`;
  });
  const result = await request.query(`
    SELECT ISNULL(${JADWAL_KANTONG_EXPR}, 0) AS TotalQty
    FROM SalesOrderDetail sod
    WHERE sod.SalesOrderID IN (${placeholders.join(",")})
  `);
  return (result.recordset[0]?.TotalQty as number | null) ?? 0;
}

// Hard-blocks a total kantong load exceeding the Armada's KapasitasMaks — a
// null KapasitasMaks means no limit has been configured yet, so the check is
// skipped rather than blocking everything.
async function assertWithinCapacity(pool: sql.ConnectionPool, armadaId: number, totalQty: number): Promise<void> {
  const armadaResult = await pool
    .request()
    .input("armadaId", sql.Int, armadaId)
    .query(`SELECT KapasitasMaks FROM DashboardArmada WHERE ArmadaID = @armadaId AND IsDeleted = 0`);
  const kapasitasMaks = (armadaResult.recordset[0] as { KapasitasMaks: number | null } | undefined)?.KapasitasMaks;
  if (kapasitasMaks != null && totalQty > kapasitasMaks) {
    throw new AppError(`Total muatan (${totalQty} kantong) melebihi kapasitas maksimum armada (${kapasitasMaks} kantong).`);
  }
}

// Single enforcement point for the rule that a departure can never be
// scheduled earlier than the Sales Order(s) it's delivering — a Jadwal
// can't exist before the order that created the need for it. Called from
// every path that sets or changes JamJadwal (createJadwalDraft,
// updateJadwalDriverTime, addSalesOrdersToJadwal) so there's exactly one
// place this rule lives, not one per call site.
async function assertJamJadwalNotBeforeOrders(pool: sql.ConnectionPool, salesOrderIds: string[], jamJadwal: Date): Promise<void> {
  if (salesOrderIds.length === 0) return;
  const request = pool.request();
  const placeholders = salesOrderIds.map((id, i) => {
    request.input(`so${i}`, sql.VarChar(16), id);
    return `@so${i}`;
  });
  const result = await request.query(`
    SELECT MAX(TransDate) AS MaxTransDate FROM SalesOrder WHERE SalesOrderID IN (${placeholders.join(",")})
  `);
  const maxTransDate = (result.recordset[0]?.MaxTransDate as Date | null) ?? null;
  if (!maxTransDate) return;
  // maxTransDate (SalesOrder.TransDate) is a "naive WIB" value (see
  // getNaiveWibTransDate's comment) while jamJadwal is a genuine true-UTC
  // instant (see combineDateAndTime's comment on this whole convention
  // split, confirmed live 2026-08-27) — compare them on the same true-UTC
  // scale, and display jamJadwal back in WIB terms so the error message
  // doesn't show its raw (misleadingly 7-hours-off) UTC components.
  // naiveWibTransDateToUtcInstant (not the plain naiveWibToUtcInstant) is
  // required here specifically: TransDate's DATE portion is itself a
  // rollover-adjusted business-date label, not necessarily the real
  // calendar day — see that function's own comment for why a flat -7h
  // shift alone silently reconstructs a moment 24h later than reality for
  // any order placed at/after ROLLOVER_HOUR.
  const maxTransDateUtc = naiveWibTransDateToUtcInstant(maxTransDate);
  // A grace window, not zero tolerance: jamJadwal is captured client-side
  // (once, at dialog-open/reset) while TransDate is stamped server-side at
  // the moment SalesOrder actually gets INSERTed — for createPemesanan
  // specifically, these represent the SAME real-world "order placed" event,
  // just read a request round-trip plus however long the user spent filling
  // the rest of the form apart. Comparing them with zero tolerance made
  // literally every order placed after ROLLOVER_HOUR fail this check on
  // ordinary network/DB latency alone (confirmed live: a 3-second gap was
  // enough) — a real regression introduced when jamJadwal stopped being
  // (wrongly) shifted a full day forward, since that 24h error used to
  // supply all the slack this comparison never actually needed until now.
  // 30 minutes comfortably covers normal form-filling time while staying
  // far smaller than any realistic accidental past-date reschedule via
  // Ubah Pemesanan, the other caller of this same check.
  const GRACE_PERIOD_MS = 30 * 60 * 1000;
  if (jamJadwal.getTime() < maxTransDateUtc.getTime() - GRACE_PERIOD_MS) {
    throw new AppError(
      `Waktu pengiriman (${formatDate(utcInstantToWibDisplay(jamJadwal))} ${formatTime(utcInstantToWibDisplay(jamJadwal))}) tidak boleh sebelum waktu pemesanan SO terkait (${formatDate(maxTransDate)} ${formatTime(maxTransDate)}).`
    );
  }
}

// Companion to assertJamJadwalNotBeforeOrders, used by "Gabungkan jadi
// Jadwal" (mergeExternalDeliveriesIntoJadwal/appendRowsToDraft) instead of
// it. That flow backfills a Draft from DeliveryOrders that already exist in
// the desktop ERP — there's no "pick a later time instead" escape hatch
// like every other write path has, since the DO already happened at a
// fixed moment. SalesOrder.TransDate on these routinely drifts to sit
// after that moment (same same-day-edit staleness documented on
// assertJamJadwalNotBeforeOrders itself), so rather than blocking the
// merge, this pulls the offending SalesOrder(s)' TransDate back to
// jamJadwal — fixing the stale order time instead of working around it.
async function overwriteOrderTimeIfAfter(pool: sql.ConnectionPool, salesOrderIds: string[], jamJadwal: Date): Promise<void> {
  if (salesOrderIds.length === 0) return;
  // jamJadwal is true-UTC while TransDate is naive-WIB (see
  // assertJamJadwalNotBeforeOrders's comment) — convert before writing/
  // comparing, or this silently reintroduces the same 7-hour mismatch into
  // TransDate that getNaiveWibTransDate was written to fix.
  const naiveWibJamJadwal = utcInstantToWibDisplay(jamJadwal);
  const request = pool.request();
  const placeholders = salesOrderIds.map((id, i) => {
    request.input(`so${i}`, sql.VarChar(16), id);
    return `@so${i}`;
  });
  request.input("jamJadwal", sql.DateTime, naiveWibJamJadwal);
  await request.query(`
    UPDATE SalesOrder SET TransDate = @jamJadwal, ModifiedDate = GETDATE()
    WHERE SalesOrderID IN (${placeholders.join(",")}) AND TransDate > @jamJadwal
  `);
}

// Resolves lat/lng/qty for an arbitrary set of SalesOrderIDs in one query —
// shared by the busy-window estimate below. A SO with no saved mitra
// location maps to null so its bongkar time is still counted (via
// estimateBusyMinutes) even though it can't contribute to the travel leg.
async function getStopLocationsForSalesOrders(
  pool: sql.ConnectionPool,
  salesOrderIds: string[]
): Promise<Map<string, { lat: number; lng: number; qty: number } | null | "cadangan">> {
  // "cadangan" = SO mitra Cadangan (Complimentary): bukan tujuan, tidak
  // menambah waktu perjalanan maupun konfirmasi.
  const map = new Map<string, { lat: number; lng: number; qty: number } | null | "cadangan">();
  if (salesOrderIds.length === 0) return map;
  const request = pool.request();
  const placeholders = salesOrderIds.map((id, i) => {
    request.input(`so${i}`, sql.VarChar(16), id);
    return `@so${i}`;
  });
  const result = await request.query(`
    SELECT x.SalesOrderID, x.StopLatitude AS Latitude, x.StopLongitude AS Longitude, x.Qty, x.StopIsCadangan AS IsCadangan
    FROM (
      -- Lokasi stop: bila SO ini sudah duduk di JadwalDetail aktif (Jadwal
      -- tidak dihapus), pakai lokasi stop itu (snapshot / terpilih); SO
      -- kandidat yang belum dijadwalkan → jd NULL → lokasi utama. Dipakai
      -- aturan travel-time + overlap/merge di ketiga jalur tulis Jadwal.
      SELECT so.SalesOrderID, ISNULL(q.Qty, 0) AS Qty, ${STOP_LOKASI_COLUMNS("jd")}
      FROM SalesOrder so
      LEFT JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
      OUTER APPLY (
        SELECT TOP 1 jd0.JadwalDetailID, jd0.LokasiPengirimanID, jd0.KirimDibekukanAt,
               jd0.KirimAlamat, jd0.KirimWilayah, jd0.KirimKecamatan, jd0.KirimKontak,
               jd0.KirimLatitude, jd0.KirimLongitude
        FROM DashboardPengirimanJadwalDetail jd0
        JOIN DashboardPengirimanJadwal j0 ON j0.JadwalID = jd0.JadwalID AND j0.IsDeleted = 0
        WHERE jd0.SalesOrderID = so.SalesOrderID AND jd0.IsDeleted = 0
        ORDER BY jd0.JadwalDetailID DESC
      ) jd
      ${STOP_LOKASI_JOIN("jd", "so")}
      OUTER APPLY (
        SELECT ${JADWAL_KANTONG_EXPR} AS Qty FROM SalesOrderDetail sod WHERE sod.SalesOrderID = so.SalesOrderID
      ) q
      WHERE so.SalesOrderID IN (${placeholders.join(",")})
    ) x
  `);
  for (const row of result.recordset as { SalesOrderID: string; Latitude: number | null; Longitude: number | null; Qty: number; IsCadangan: boolean }[]) {
    if (row.IsCadangan) {
      map.set(row.SalesOrderID, "cadangan");
      continue;
    }
    map.set(row.SalesOrderID, row.Latitude != null && row.Longitude != null ? { lat: row.Latitude, lng: row.Longitude, qty: row.Qty } : null);
  }
  return map;
}

// Estimated total busy duration (bongkar + travel) for an ordered list of
// SalesOrderIDs — same shape as EstimasiDurasiMenit on the board, usable
// both for a not-yet-created candidate Jadwal (createJadwalDraft) and for
// an existing one (getJadwalBusyWindow passes its own SalesOrderIDs in
// Urutan order). realTravelMinutes overrides the haversine heuristic
// whenever a real OSRM duration is already known (Terbit) — see
// estimateTravelMinutesForJadwal for the same convention on the board.
// Delegates the actual bongkar+confirmation+travel math to
// estimateTripMinutes (route-estimate.ts) once locations are resolved from
// the DB — this function's own job is just that DB resolution and the
// missing-location edge case estimateTripMinutes can't see.
async function estimateBusyMinutes(
  pool: sql.ConnectionPool,
  pabrik: LatLng,
  orderedSalesOrderIds: string[],
  realTravelMinutes: number | null
): Promise<number> {
  if (orderedSalesOrderIds.length === 0) return 0;
  const locations = await getStopLocationsForSalesOrders(pool, orderedSalesOrderIds);

  // estimateTripMinutes needs a coordinate for every stop passed to it — a
  // SalesOrder whose location couldn't be resolved can't contribute to the
  // travel-time heuristic, so it's excluded from resolvedStops, but its
  // confirmation time (CONFIRMATION_MINUTES_PER_STOP) still applies (the
  // driver still fills delivery-confirmation data for it) and its bongkar
  // contribution is estimateDeliveryMinutes(0) = 0 — added back in below.
  let missingLocationMinutes = 0;
  const resolvedStops: (LatLng & { qty: number })[] = [];
  for (const id of orderedSalesOrderIds) {
    const loc = locations.get(id) ?? null;
    if (loc === "cadangan") continue; // muatan cadangan: bukan tujuan, 0 menit
    if (loc) {
      resolvedStops.push({ lat: loc.lat, lng: loc.lng, qty: loc.qty });
    } else {
      missingLocationMinutes += CONFIRMATION_MINUTES_PER_STOP;
    }
  }

  const tripMinutes = estimateTripMinutes(pabrik, resolvedStops, realTravelMinutes);

  // Floored to at least 1 minute whenever there's at least one stop: a
  // SalesOrder with a 0-qty detail line (seen live on a handful of old
  // "Retail / Direct Sales" adjustment orders) would otherwise produce an
  // exactly-zero-width window, which the overlap check's strict `<`
  // comparison (findOverlappingJadwalForArmada) never flags as conflicting
  // with anything — not even another Jadwal starting at that exact same
  // instant. A departure always occupies at least a moment of the armada's
  // time, degenerate cargo or not.
  return Math.max(1, tripMinutes + missingLocationMinutes);
}

interface JadwalBusyWindow {
  jadwalId: number;
  status: JadwalStatus;
  start: Date;
  end: Date;
}

// An armada's occupied window for one Jadwal: JamJadwal through either its
// estimated busy duration (see estimateBusyMinutes) or, once a real Cek
// Datang exists (DashboardVehicleCheck Tipe='DATANG'), the real return
// timestamp — same "real trumps estimate" preference pengiriman-board.tsx's
// own cardWidthFor/autoSegments already apply to this exact field for
// display. Without this, an armada that returns faster than its estimated
// DurasiMenit (a generous bongkar-time estimate, easily hours off in
// practice) stays falsely "busy" on paper until the stale estimate's end,
// hard-blocking legitimate new bookings the moment it's actually back.
async function getJadwalBusyWindow(pool: sql.ConnectionPool, pabrik: LatLng, jadwalId: number): Promise<JadwalBusyWindow | null> {
  const header = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT Status, JamJadwal, DurasiMenit FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const row = header.recordset[0] as { Status: JadwalStatus; JamJadwal: Date; DurasiMenit: number | null } | undefined;
  if (!row) return null;

  const start = row.JamJadwal;

  if (row.Status === "Terbit") {
    const kembaliMap = await getJamKembaliAktualMap([jadwalId]);
    const jamKembaliAktual = kembaliMap.get(jadwalId);
    if (jamKembaliAktual) {
      return { jadwalId, status: row.Status, start, end: new Date(jamKembaliAktual) };
    }
  }

  const detailResult = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT SalesOrderID FROM DashboardPengirimanJadwalDetail WHERE JadwalID = @jadwalId AND IsDeleted = 0 ORDER BY Urutan`);
  const salesOrderIds = (detailResult.recordset as { SalesOrderID: string }[]).map((r) => r.SalesOrderID);

  const minutes = await estimateBusyMinutes(pool, pabrik, salesOrderIds, row.Status === "Terbit" ? row.DurasiMenit : null);
  return { jadwalId, status: row.Status, start, end: new Date(start.getTime() + minutes * 60 * 1000) };
}

// Hard rule: one armada cannot have two Jadwal (Draft or Terbit) with
// overlapping estimated busy windows — see EstimasiDurasiMenit /
// getJadwalBusyWindow above. Searches a +/-1 day window around the
// candidate start (a single delivery run never spans longer than that) so
// this stays a couple of cheap queries instead of scanning the whole table.
async function findOverlappingJadwalForArmada(
  pool: sql.ConnectionPool,
  pabrik: LatLng,
  armadaId: number,
  candidateStart: Date,
  candidateEnd: Date,
  excludeJadwalId: number | null
): Promise<JadwalBusyWindow | null> {
  const dayMs = 24 * 60 * 60 * 1000;
  const request = pool
    .request()
    .input("armadaId", sql.Int, armadaId)
    .input("from", sql.DateTime, new Date(candidateStart.getTime() - dayMs))
    .input("to", sql.DateTime, new Date(candidateStart.getTime() + dayMs));
  if (excludeJadwalId != null) request.input("excludeJadwalId", sql.Int, excludeJadwalId);
  const result = await request.query(`
      SELECT JadwalID FROM DashboardPengirimanJadwal
      WHERE ArmadaID = @armadaId AND IsDeleted = 0 AND Status IN ('Draft', 'Terbit')
        AND JamJadwal >= @from AND JamJadwal <= @to
        ${excludeJadwalId != null ? "AND JadwalID <> @excludeJadwalId" : ""}
      ORDER BY JamJadwal
    `);
  for (const row of result.recordset as { JadwalID: number }[]) {
    const window = await getJadwalBusyWindow(pool, pabrik, row.JadwalID);
    if (window && window.start < candidateEnd && candidateStart < window.end) {
      return window;
    }
  }
  return null;
}

// Papan per Kendaraan (Pemesanan): pratinjau baca-saja keputusan overlap
// createJadwalDraft — Jadwal armada itu yang jendela sibuknya tumpang tindih
// dengan keberangkatan baru berisi salesOrderIds pada jamJadwal (perhitungan
// persis sama dengan createJadwalDraft), supaya pemanggil bisa mengecek
// kapasitas draf yang AKAN digabungi sebelum menulis apa pun.
export async function cariJadwalTumpangTindih(
  armadaId: number,
  jamJadwal: Date,
  salesOrderIds: string[]
): Promise<{ jadwalId: number; status: JadwalStatus; end: Date } | null> {
  const pool = await getPool();
  const pabrikLocation = await getPabrikLocation();
  const pabrikLatLng: LatLng = { lat: pabrikLocation.latitude, lng: pabrikLocation.longitude };
  const menit = await estimateBusyMinutes(pool, pabrikLatLng, salesOrderIds, null);
  const akhir = new Date(jamJadwal.getTime() + menit * 60 * 1000);
  const w = await findOverlappingJadwalForArmada(pool, pabrikLatLng, armadaId, jamJadwal, akhir, null);
  return w ? { jadwalId: w.jadwalId, status: w.status, end: w.end } : null;
}

// Perkiraan selesai (kembali ke pabrik) satu Jadwal — akhir jendela sibuk
// yang sama dengan aturan overlap (Cek Datang nyata bila sudah ada).
export async function perkiraanSelesaiJadwal(jadwalId: number): Promise<Date | null> {
  const pool = await getPool();
  const pabrikLocation = await getPabrikLocation();
  const w = await getJadwalBusyWindow(pool, { lat: pabrikLocation.latitude, lng: pabrikLocation.longitude }, jadwalId);
  return w?.end ?? null;
}

export interface ArmadaConflictInfo {
  jadwalId: number;
  jamJadwal: string;
  existingQty: number;
  candidateQty: number;
  combinedQty: number;
  kapasitasMaks: number | null;
  wouldExceedCapacity: boolean;
}

// Decision-support check for the 6 UI flows that can silently fold a new
// stop/departure into an already-Draft Jadwal for the same armada
// (mergeExternalDeliveriesIntoJadwal, updateJadwalDriverTime,
// updateJadwalArmada, createJadwalDraft, and pemesanan.ts's
// createPemesanan/reschedulePemesanan, which call createJadwalDraft
// internally). Returns non-null ONLY for a genuine Draft-status conflict —
// a Terbit conflict returns null here so the caller proceeds straight to
// the real mutating action, which still rejects it hard exactly as before
// (this function never changes that behavior, it only adds a confirmation
// step in front of the Draft-merge case that previously happened silently).
//
// candidateEnd is a deliberate approximation
// (candidateStart + estimateDeliveryMinutes(candidateQty), no travel time)
// rather than the full estimateBusyMinutes used elsewhere — candidateQty
// is sometimes for an order that doesn't have a real SalesOrderID (and
// therefore no known stop coordinates) yet, e.g. Buat Pemesanan. This is
// fine because this function is purely "should we show a confirmation
// popup", never the actual capacity/overlap gate — that stays in the real
// mutating action, called after the user confirms, with full precision.
export async function checkArmadaConflict(
  armadaId: number,
  candidateStart: Date,
  candidateQty: number,
  excludeJadwalId: number | null
): Promise<ArmadaConflictInfo | null> {
  const pool = await getPool();
  const pabrikLocation = await getPabrikLocation();
  const pabrikLatLng: LatLng = { lat: pabrikLocation.latitude, lng: pabrikLocation.longitude };
  const candidateEnd = new Date(
    candidateStart.getTime() + (estimateDeliveryMinutes(candidateQty) + CONFIRMATION_MINUTES_PER_STOP) * 60 * 1000
  );
  const conflict = await findOverlappingJadwalForArmada(pool, pabrikLatLng, armadaId, candidateStart, candidateEnd, excludeJadwalId);
  if (!conflict || conflict.status !== "Draft") return null;

  const detailResult = await pool
    .request()
    .input("jadwalId", sql.Int, conflict.jadwalId)
    .query(`SELECT SalesOrderID FROM DashboardPengirimanJadwalDetail WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const existingSalesOrderIds = (detailResult.recordset as { SalesOrderID: string }[]).map((r) => r.SalesOrderID);
  const existingQty = await sumSalesOrderQty(pool, existingSalesOrderIds);

  const armadaResult = await pool
    .request()
    .input("armadaId", sql.Int, armadaId)
    .query(`SELECT KapasitasMaks FROM DashboardArmada WHERE ArmadaID = @armadaId AND IsDeleted = 0`);
  const kapasitasMaks = (armadaResult.recordset[0] as { KapasitasMaks: number | null } | undefined)?.KapasitasMaks ?? null;

  const combinedQty = existingQty + candidateQty;

  return {
    jadwalId: conflict.jadwalId,
    jamJadwal: conflict.start.toISOString(),
    existingQty,
    candidateQty,
    combinedQty,
    kapasitasMaks,
    wouldExceedCapacity: kapasitasMaks != null && combinedQty > kapasitasMaks,
  };
}

// Ketersediaan armada untuk dropdown "Pilih armada" di Buat Pemesanan:
//  - operasional: apa yang sedang dikerjakan armada SEKARANG (diam, muat,
//    dalam pengiriman, perjalanan kembali, maintenance, ...) — sama dengan
//    tooltip GPS di halaman Pengiriman (getArmadaOperationalStatuses).
//  - batch: keberangkatan (Draft/Terbit) armada itu yang bentrok dengan jam
//    pengiriman yang dipilih — persis keberangkatan yang akan digabungi
//    pesanan baru (logika sama dengan checkArmadaConflict/createJadwalDraft),
//    beserta jumlah kantong yang sudah terisi di dalamnya.
// Murni informasi; tidak menolak apa pun.
export interface ArmadaKetersediaan {
  armadaId: number;
  operasional: ArmadaOperationalStatus | null;
  batch: { jadwalId: number; status: JadwalStatus; jamJadwal: string; terisi: number } | null;
}

export async function getArmadaKetersediaan(
  armadaIds: number[],
  candidateStart: Date,
  candidateQty: number,
  // Ubah Pemesanan: SO yang sedang dijadwal ulang sudah ada di batch lamanya —
  // dikecualikan supaya isinya tidak terhitung dua kali.
  excludeSalesOrderIds: string[] = []
): Promise<ArmadaKetersediaan[]> {
  if (armadaIds.length === 0) return [];
  const pool = await getPool();
  const pabrikLocation = await getPabrikLocation();
  const pabrikLatLng: LatLng = { lat: pabrikLocation.latitude, lng: pabrikLocation.longitude };
  const candidateEnd = new Date(
    candidateStart.getTime() + (estimateDeliveryMinutes(Math.max(candidateQty, 0)) + CONFIRMATION_MINUTES_PER_STOP) * 60 * 1000
  );

  const [operasional, batches] = await Promise.all([
    // Status sekarang bersifat pelengkap — galat di sini tidak boleh
    // menggagalkan info kapasitas.
    getArmadaOperationalStatuses(armadaIds, getBusinessDateISO()).catch(() => new Map<number, ArmadaOperationalStatus>()),
    Promise.all(
      armadaIds.map(async (armadaId) => {
        const window = await findOverlappingJadwalForArmada(pool, pabrikLatLng, armadaId, candidateStart, candidateEnd, null);
        if (!window) return null;
        const detail = await pool
          .request()
          .input("jadwalId", sql.Int, window.jadwalId)
          .query(`SELECT SalesOrderID FROM DashboardPengirimanJadwalDetail WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
        const terisi = await sumSalesOrderQty(
          pool,
          (detail.recordset as { SalesOrderID: string }[])
            .map((r) => r.SalesOrderID)
            .filter((id) => !excludeSalesOrderIds.includes(id))
        );
        return { jadwalId: window.jadwalId, status: window.status, jamJadwal: window.start.toISOString(), terisi };
      })
    ),
  ]);

  return armadaIds.map((armadaId, i) => ({
    armadaId,
    operasional: operasional.get(armadaId) ?? null,
    batch: batches[i],
  }));
}

// Moves every JadwalDetail row from `sourceJadwalId` onto `targetJadwalId`
// (continuing target's own Urutan) and soft-deletes the now-empty source
// header — used when updateJadwalDriverTime retimes a Draft into another
// Draft's estimated busy window (see findOverlappingJadwalForArmada). Rows
// keep their own JadwalDetailID and DeliveryOrderID untouched (only JadwalID
// + Urutan change), so a source Draft that was itself backfilled from real
// ERP DOs (mergeExternalDeliveriesIntoJadwal) carries its real
// DeliveryOrderID across the merge correctly.
async function mergeJadwalInto(
  pool: sql.ConnectionPool,
  sourceJadwalId: number,
  targetJadwalId: number,
  // Same override as updateJadwalDriverTime's own skipOrderTimeCheck (see
  // its comment) — Validasi Rute's manual edit can land the source's new
  // time inside an existing Draft's busy window, forcing a merge, and this
  // check must not reintroduce the lockout for a target time staff didn't
  // even choose directly. updateJadwalArmada's drag-and-drop call site
  // leaves this false, keeping strict behavior there.
  skipOrderTimeCheck = false
): Promise<void> {
  const targetHeader = await pool
    .request()
    .input("jadwalId", sql.Int, targetJadwalId)
    .query(`SELECT ArmadaID, JamJadwal FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const targetRow = targetHeader.recordset[0] as { ArmadaID: number; JamJadwal: Date } | undefined;
  if (!targetRow) throw new AppError("Keberangkatan tujuan penggabungan tidak ditemukan.");

  const sourceDetails = await pool
    .request()
    .input("jadwalId", sql.Int, sourceJadwalId)
    .query(`SELECT JadwalDetailID, SalesOrderID FROM DashboardPengirimanJadwalDetail WHERE JadwalID = @jadwalId AND IsDeleted = 0 ORDER BY Urutan`);
  const sourceRows = sourceDetails.recordset as { JadwalDetailID: number; SalesOrderID: string }[];
  if (sourceRows.length === 0) return;

  if (!skipOrderTimeCheck) {
    await assertJamJadwalNotBeforeOrders(
      pool,
      sourceRows.map((r) => r.SalesOrderID),
      targetRow.JamJadwal
    );
  }

  const existing = await pool
    .request()
    .input("jadwalId", sql.Int, targetJadwalId)
    .query(`SELECT SalesOrderID, Urutan FROM DashboardPengirimanJadwalDetail WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const existingRows = existing.recordset as { SalesOrderID: string; Urutan: number }[];
  const maxUrutan = existingRows.reduce((max, r) => Math.max(max, r.Urutan), -1);

  const totalQty = await sumSalesOrderQty(pool, [...existingRows.map((r) => r.SalesOrderID), ...sourceRows.map((r) => r.SalesOrderID)]);
  await assertWithinCapacity(pool, targetRow.ArmadaID, totalQty);

  for (let i = 0; i < sourceRows.length; i++) {
    await pool
      .request()
      .input("detailId", sql.Int, sourceRows[i].JadwalDetailID)
      .input("targetJadwalId", sql.Int, targetJadwalId)
      .input("urutan", sql.Int, maxUrutan + 1 + i)
      .query(`UPDATE DashboardPengirimanJadwalDetail SET JadwalID = @targetJadwalId, Urutan = @urutan WHERE JadwalDetailID = @detailId`);
  }

  await pool
    .request()
    .input("jadwalId", sql.Int, sourceJadwalId)
    .query(`UPDATE DashboardPengirimanJadwal SET IsDeleted = 1, ModifiedDate = GETDATE() WHERE JadwalID = @jadwalId`);
}

// Appends fresh JadwalDetail rows (each optionally carrying an already-real
// DeliveryOrderID) onto an existing Draft — the mergeExternalDeliveriesIntoJadwal
// counterpart to mergeJadwalInto above: there the rows already exist and get
// moved, here they don't exist yet and get inserted. Kept separate from
// addSalesOrdersToJadwal (which always inserts DeliveryOrderID = NULL) since
// external DOs already have a real one that must be preserved.
async function appendRowsToDraft(
  pool: sql.ConnectionPool,
  targetJadwalId: number,
  rows: { salesOrderId: string; deliveryOrderId: string | null }[]
): Promise<void> {
  const header = await pool
    .request()
    .input("jadwalId", sql.Int, targetJadwalId)
    .query(`SELECT ArmadaID, JamJadwal FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const headerRow = header.recordset[0] as { ArmadaID: number; JamJadwal: Date } | undefined;
  if (!headerRow) throw new AppError("Keberangkatan tujuan penggabungan tidak ditemukan.");

  const newSalesOrderIds = rows.map((r) => r.salesOrderId);
  await overwriteOrderTimeIfAfter(pool, newSalesOrderIds, headerRow.JamJadwal);

  const existing = await pool
    .request()
    .input("jadwalId", sql.Int, targetJadwalId)
    .query(`SELECT SalesOrderID, Urutan FROM DashboardPengirimanJadwalDetail WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const existingRows = existing.recordset as { SalesOrderID: string; Urutan: number }[];
  const maxUrutan = existingRows.reduce((max, r) => Math.max(max, r.Urutan), -1);

  const totalQty = await sumSalesOrderQty(pool, [...existingRows.map((r) => r.SalesOrderID), ...newSalesOrderIds]);
  await assertWithinCapacity(pool, headerRow.ArmadaID, totalQty);

  await insertJadwalDetailRows(pool, targetJadwalId, rows, maxUrutan + 1);
}

// Shared insert loop for JadwalDetail rows that already know their
// DeliveryOrderID (or explicitly have none) — used both when
// mergeExternalDeliveriesIntoJadwal creates a brand new Draft and when it
// appends onto an existing one (appendRowsToDraft above).
async function insertJadwalDetailRows(
  pool: sql.ConnectionPool,
  jadwalId: number,
  rows: { salesOrderId: string; deliveryOrderId: string | null }[],
  startUrutan: number
): Promise<void> {
  for (let i = 0; i < rows.length; i++) {
    const insertRow = (exec: sql.ConnectionPool | sql.Transaction) =>
      exec
        .request()
        .input("jadwalId", sql.Int, jadwalId)
        .input("soId", sql.VarChar(16), rows[i].salesOrderId)
        .input("doId", sql.VarChar(16), rows[i].deliveryOrderId)
        .input("urutan", sql.Int, startUrutan + i).query(`
          INSERT INTO DashboardPengirimanJadwalDetail (JadwalID, SalesOrderID, DeliveryOrderID, Urutan, IsDeleted)
          OUTPUT inserted.JadwalDetailID
          VALUES (@jadwalId, @soId, @doId, @urutan, 0)
        `);
    if (rows[i].deliveryOrderId == null) {
      await insertRow(pool);
      continue;
    }
    // DO eksternal (dibuat ERP desktop) sudah punya DeliveryOrderID sejak
    // baris ini lahir → alamat stop langsung dibekukan ke lokasi utama
    // (LokasiPengirimanID baris baru selalu NULL), dalam transaksi yang sama
    // dengan INSERT-nya. DeliveryOrder.AddressDelivery milik ERP TIDAK
    // ditimpa — dokumen itu bukan buatan dashboard.
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const res = await insertRow(tx);
      const detailId = (res.recordset[0] as { JadwalDetailID: number }).JadwalDetailID;
      await bekukanLokasiStop(tx, detailId);
      await tx.commit();
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }
}

// Bekukan alamat stop (spec §6.1 "Pembekuan alamat per stop"): salin hasil
// resolusi STOP_LOKASI_COLUMNS saat ini (lokasi terpilih, atau utama bila
// LokasiPengirimanID NULL) ke kolom Kirim* dan isi KirimDibekukanAt. Wajib
// dipanggil di transaksi yang sama dengan pengisian DeliveryOrderID.
// Idempoten: baris yang sudah beku tidak ditimpa — nilai beku lama yang
// dikembalikan. Alamat dipotong ke lebar kolom KirimAlamat (1024).
async function bekukanLokasiStop(tx: sql.Transaction, jadwalDetailId: number): Promise<{ alamat: string | null }> {
  const upd = await new sql.Request(tx).input("id", sql.Int, jadwalDetailId).query(`
    UPDATE t SET
      KirimAlamat = LEFT(x.StopAlamat, 1024),
      KirimWilayah = LEFT(x.StopWilayah, 128),
      KirimKecamatan = LEFT(x.StopKecamatan, 128),
      KirimKontak = LEFT(x.StopKontak, 128),
      KirimLatitude = x.StopLatitude,
      KirimLongitude = x.StopLongitude,
      KirimDibekukanAt = GETDATE()
    OUTPUT inserted.KirimAlamat
    FROM DashboardPengirimanJadwalDetail t
    JOIN (
      SELECT jd.JadwalDetailID, ${STOP_LOKASI_COLUMNS("jd")}
      FROM DashboardPengirimanJadwalDetail jd
      JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
      LEFT JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
      ${STOP_LOKASI_JOIN("jd", "so")}
      WHERE jd.JadwalDetailID = @id
    ) x ON x.JadwalDetailID = t.JadwalDetailID
    WHERE t.JadwalDetailID = @id AND t.KirimDibekukanAt IS NULL
  `);
  const baru = upd.recordset[0] as { KirimAlamat: string | null } | undefined;
  if (baru) return { alamat: baru.KirimAlamat };
  const lama = await new sql.Request(tx)
    .input("id", sql.Int, jadwalDetailId)
    .query(`SELECT KirimAlamat FROM DashboardPengirimanJadwalDetail WHERE JadwalDetailID = @id`);
  return { alamat: (lama.recordset[0] as { KirimAlamat: string | null } | undefined)?.KirimAlamat ?? null };
}

// Pilih lokasi pengiriman untuk satu stop di Papan Pengiriman (spec §9.1).
// NULL = lokasi utama. Ditolak bila stop sudah dibekukan (DO sudah dibuat),
// Jadwal-nya bukan Draft, atau lokasi bukan milik mitra SO stop tsb / sudah
// dihapus.
export async function setJadwalDetailLokasi(jadwalDetailId: number, lokasiPengirimanId: number | null): Promise<void> {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const res = await new sql.Request(tx).input("id", sql.Int, jadwalDetailId).query(`
      SELECT jd.KirimDibekukanAt, jd.DeliveryOrderID, j.Status, so.BusinessPartnerID
      FROM DashboardPengirimanJadwalDetail jd WITH (UPDLOCK)
      JOIN DashboardPengirimanJadwal j ON j.JadwalID = jd.JadwalID AND j.IsDeleted = 0
      JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
      WHERE jd.JadwalDetailID = @id AND jd.IsDeleted = 0
    `);
    const row = res.recordset[0] as
      | { KirimDibekukanAt: Date | null; DeliveryOrderID: string | null; Status: JadwalStatus; BusinessPartnerID: string }
      | undefined;
    if (!row) throw new AppError("Stop tidak ditemukan.");
    if (row.KirimDibekukanAt != null || row.DeliveryOrderID != null) {
      throw new AppError("DO stop ini sudah dibuat — lokasi pengiriman tidak bisa diubah lagi.");
    }
    if (row.Status !== "Draft") throw new AppError("Keberangkatan ini sudah rilis — lokasi pengiriman tidak bisa diubah lagi.");

    if (lokasiPengirimanId != null) {
      const lok = await new sql.Request(tx)
        .input("lokasiId", sql.Int, lokasiPengirimanId)
        .input("bpId", sql.VarChar(16), row.BusinessPartnerID).query(`
          SELECT 1 AS Ada FROM DashboardMitraLokasiPengiriman
          WHERE LokasiPengirimanID = @lokasiId AND BusinessPartnerID = @bpId AND IsDeleted = 0
        `);
      if (!lok.recordset[0]) throw new AppError("Lokasi pengiriman bukan milik mitra stop ini atau sudah dihapus.");
    }

    await new sql.Request(tx)
      .input("id", sql.Int, jadwalDetailId)
      .input("lokasiId", sql.Int, lokasiPengirimanId)
      .query(`UPDATE DashboardPengirimanJadwalDetail SET LokasiPengirimanID = @lokasiId WHERE JadwalDetailID = @id`);
    await tx.commit();
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

// Salin pilihan lokasi stop satu SO dari JadwalDetail lama ke yang baru —
// dipakai reschedulePemesanan (pemesanan.ts) yang memindahkan SO dengan
// INSERT baris baru + soft-delete baris lama, supaya lokasi stop "ikut
// terbawa" (spec §9.1) alih-alih diam-diam kembali ke Utama. Hanya
// menyentuh baris tujuan yang belum dibekukan.
export async function getLokasiStopSalesOrder(jadwalId: number, salesOrderId: string): Promise<number | null> {
  const pool = await getPool();
  const res = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .input("soId", sql.VarChar(16), salesOrderId)
    .query(`SELECT TOP 1 LokasiPengirimanID FROM DashboardPengirimanJadwalDetail
            WHERE JadwalID = @jadwalId AND SalesOrderID = @soId AND IsDeleted = 0 ORDER BY JadwalDetailID DESC`);
  return (res.recordset[0] as { LokasiPengirimanID: number | null } | undefined)?.LokasiPengirimanID ?? null;
}

export async function terapkanLokasiStopSalesOrder(jadwalId: number, salesOrderId: string, lokasiPengirimanId: number): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .input("soId", sql.VarChar(16), salesOrderId)
    .input("lokasiId", sql.Int, lokasiPengirimanId)
    .query(`UPDATE DashboardPengirimanJadwalDetail SET LokasiPengirimanID = @lokasiId
            WHERE JadwalID = @jadwalId AND SalesOrderID = @soId AND IsDeleted = 0 AND KirimDibekukanAt IS NULL`);
}

// Finds a still-open Draft already scheduled for the exact same Armada +
// departure time, so a second (or third...) Pemesanan aimed at the same
// trip joins it as another stop instead of spawning a sibling Jadwal that
// would otherwise render exactly on top of it on the Papan Pengiriman
// timeline. Only Draft matters here — a Terbit Jadwal already has real
// DeliveryOrder documents and addSalesOrdersToJadwal refuses those anyway.
export async function findDraftJadwalByArmadaAndTime(armadaId: number, jamJadwal: Date): Promise<number | null> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("armadaId", sql.Int, armadaId)
    .input("jamJadwal", sql.DateTime, jamJadwal).query(`
      SELECT TOP 1 JadwalID FROM DashboardPengirimanJadwal
      WHERE ArmadaID = @armadaId AND JamJadwal = @jamJadwal AND Status = 'Draft' AND IsDeleted = 0
      ORDER BY JadwalID
    `);
  const row = result.recordset[0] as { JadwalID: number } | undefined;
  return row?.JadwalID ?? null;
}

export async function createJadwalDraft(
  input: {
    armadaId: number;
    jamJadwal: Date;
    salesOrderIds: string[];
  },
  opsi: OpsiKapasitas = {}
): Promise<number> {
  const pool = await getPool();

  if (!opsi.abaikanKapasitas) {
    const totalQty = await sumSalesOrderQty(pool, input.salesOrderIds);
    await assertWithinCapacity(pool, input.armadaId, totalQty);
  }
  await assertJamJadwalNotBeforeOrders(pool, input.salesOrderIds, input.jamJadwal);

  // An armada can't have two Jadwal with overlapping estimated busy windows
  // (see findOverlappingJadwalForArmada) — a new departure whose window
  // falls inside an already-Draft one for the same armada joins it as more
  // stops instead of spawning a sibling Jadwal that would otherwise render
  // on top of it on the Papan Pengiriman timeline. Overlapping an already-
  // Terbit Jadwal is a hard block instead: real DeliveryOrder documents
  // already exist for that trip, so there's nothing to merge into.
  const pabrikLocation = await getPabrikLocation();
  const pabrikLatLng: LatLng = { lat: pabrikLocation.latitude, lng: pabrikLocation.longitude };
  const candidateMinutes = await estimateBusyMinutes(pool, pabrikLatLng, input.salesOrderIds, null);
  const candidateEnd = new Date(input.jamJadwal.getTime() + candidateMinutes * 60 * 1000);
  const conflict = await findOverlappingJadwalForArmada(pool, pabrikLatLng, input.armadaId, input.jamJadwal, candidateEnd, null);
  if (conflict) {
    if (conflict.status === "Terbit") {
      throw new AppError(
        `Armada ini diperkirakan masih dalam perjalanan (berangkat, estimasi kembali ${formatTime(utcInstantToWibDisplay(conflict.end))}) — tidak bisa membuat keberangkatan baru yang tumpang tindih waktunya.`
      );
    }
    await addSalesOrdersToJadwal(conflict.jadwalId, input.salesOrderIds, opsi);
    return conflict.jadwalId;
  }

  const result = await pool
    .request()
    .input("armadaId", sql.Int, input.armadaId)
    .input("jamJadwal", sql.DateTime, input.jamJadwal).query(`
      INSERT INTO DashboardPengirimanJadwal (ArmadaID, SalesmanID, JamJadwal, Status, IsDeleted, ModifiedDate)
      OUTPUT inserted.JadwalID
      VALUES (@armadaId, NULL, @jamJadwal, 'Draft', 0, GETDATE())
    `);
  const jadwalId = (result.recordset[0] as { JadwalID: number }).JadwalID;

  try {
    for (let i = 0; i < input.salesOrderIds.length; i++) {
      await pool
        .request()
        .input("jadwalId", sql.Int, jadwalId)
        .input("soId", sql.VarChar(16), input.salesOrderIds[i])
        .input("urutan", sql.Int, i)
        .query(`
          INSERT INTO DashboardPengirimanJadwalDetail (JadwalID, SalesOrderID, DeliveryOrderID, Urutan, IsDeleted)
          VALUES (@jadwalId, @soId, NULL, @urutan, 0)
        `);
    }
  } catch (err) {
    // Same compensating-cleanup discipline as the rest of this file's
    // multi-step writes: don't leave a half-created draft visible.
    await pool
      .request()
      .input("jadwalId", sql.Int, jadwalId)
      .query(`UPDATE DashboardPengirimanJadwalDetail SET IsDeleted = 1 WHERE JadwalID = @jadwalId`);
    await pool
      .request()
      .input("jadwalId", sql.Int, jadwalId)
      .query(`UPDATE DashboardPengirimanJadwal SET IsDeleted = 1, ModifiedDate = GETDATE() WHERE JadwalID = @jadwalId`);
    throw err;
  }

  return jadwalId;
}

// Lets the merge dialog default its departure-time input to a value that's
// guaranteed to satisfy assertJamJadwalNotBeforeOrders, instead of guessing
// from a DeliveryOrder's own TransDate (which isn't reliably >= its own
// SalesOrder's TransDate — confirmed live, ~11% of DO/SO pairs disagree).
// Caller is expected to ceil-round the result to the next full minute
// before using it as an "HH:MM" input default, since that validation does a
// strict `<` compare against the full-precision SalesOrder.TransDate.
export async function getMaxSalesOrderTransDateForDeliveries(deliveryOrderIds: string[]): Promise<Date | null> {
  if (deliveryOrderIds.length === 0) return null;
  const pool = await getPool();
  const request = pool.request();
  const placeholders = deliveryOrderIds.map((id, i) => {
    request.input(`do${i}`, sql.VarChar(16), id);
    return `@do${i}`;
  });
  const result = await request.query(`
    SELECT MAX(so.TransDate) AS MaxTransDate
    FROM DeliveryOrder do_
    JOIN SalesOrder so ON so.SalesOrderID = do_.SalesOrderID
    WHERE do_.DeliveryOrderID IN (${placeholders.join(",")})
  `);
  return (result.recordset[0]?.MaxTransDate as Date | null) ?? null;
}

// Backfills a real Draft Jadwal from DeliveryOrder rows that already exist
// (created directly in the desktop ERP, never scheduled through this
// dashboard — see ExternalDelivery / [[papan-pengiriman-external-do]]).
// Deliberately created as Status='Draft', NOT 'Terbit', even though real
// DeliveryOrder documents already exist for every stop — this is what
// unlocks full editing (JamJadwal, driver, stop order) through the
// existing Validasi Rute UI, since updateJadwalDriverTime hard-refuses any
// change once Status='Terbit'. The cosmetic cost: the card reads "Draft"
// for shipments that, in reality, already happened. Each JadwalDetail row
// gets a real DeliveryOrderID (unlike a normal Draft, where it's always
// NULL until selesaiMuat) — this is intentional and safe: selesaiMuat's
// per-row loop already skips creating a new DO whenever DeliveryOrderID is
// already set (see its own idempotent-retry-guard comment), only correcting
// that DO's TransDate to the now-confirmed loading-complete moment — it
// deliberately does NOT create a SalesInvoice for these rows either (that
// DO was already issued, and invoiced if at all, by the desktop ERP itself).
// So clicking "Selesai Muat" on this backfilled Draft later just transitions
// Status -> Terbit and computes a real OSRM route, without attempting to
// re-issue or re-invoice any of the already-real DOs. "Berangkat"
// (konfirmasiBerangkat) comes after that, and only ever sets
// JamAktualBerangkat on an already-Terbit Jadwal.
export async function mergeExternalDeliveriesIntoJadwal(
  armadaId: number,
  deliveryOrderIds: string[],
  jamJadwal: Date
): Promise<number> {
  if (deliveryOrderIds.length === 0) throw new AppError("Tidak ada DO yang dipilih.");
  const pool = await getPool();

  const request = pool.request();
  const placeholders = deliveryOrderIds.map((id, i) => {
    request.input(`do${i}`, sql.VarChar(16), id);
    return `@do${i}`;
  });
  const doResult = await request.query(`
    SELECT do_.DeliveryOrderID, do_.SalesOrderID, do_.TransDate
    FROM DeliveryOrder do_
    WHERE do_.DeliveryOrderID IN (${placeholders.join(",")}) AND do_.IsDeleted = 0
      AND NOT EXISTS (
          SELECT 1 FROM DashboardPengirimanJadwalDetail jd
          WHERE jd.DeliveryOrderID = do_.DeliveryOrderID AND jd.IsDeleted = 0
      )
  `);
  const doRows = (doResult.recordset as { DeliveryOrderID: string; SalesOrderID: string; TransDate: Date }[]).sort(
    (a, b) => a.TransDate.getTime() - b.TransDate.getTime()
  );
  if (doRows.length === 0) throw new AppError("DO yang dipilih tidak ditemukan atau sudah masuk Jadwal lain.");

  await overwriteOrderTimeIfAfter(
    pool,
    doRows.map((r) => r.SalesOrderID),
    jamJadwal
  );

  // Same armada-overlap rule as createJadwalDraft (see there for the full
  // rationale) — a backfilled Draft from real ERP DOs is still a Jadwal
  // like any other, so it can't sit on top of an existing one for the same
  // armada either. Appends onto the conflicting Draft (appendRowsToDraft)
  // instead of creating a header at all when that's the outcome.
  const pabrikLocation = await getPabrikLocation();
  const pabrikLatLng: LatLng = { lat: pabrikLocation.latitude, lng: pabrikLocation.longitude };
  const candidateMinutes = await estimateBusyMinutes(
    pool,
    pabrikLatLng,
    doRows.map((r) => r.SalesOrderID),
    null
  );
  const candidateEnd = new Date(jamJadwal.getTime() + candidateMinutes * 60 * 1000);
  const conflict = await findOverlappingJadwalForArmada(pool, pabrikLatLng, armadaId, jamJadwal, candidateEnd, null);
  if (conflict) {
    if (conflict.status === "Terbit") {
      throw new AppError(
        `Armada ini diperkirakan masih dalam perjalanan (estimasi kembali ${formatTime(utcInstantToWibDisplay(conflict.end))}) — tidak bisa menggabungkan DO ke keberangkatan baru yang tumpang tindih waktunya.`
      );
    }
    await appendRowsToDraft(
      pool,
      conflict.jadwalId,
      doRows.map((r) => ({ salesOrderId: r.SalesOrderID, deliveryOrderId: r.DeliveryOrderID }))
    );
    return conflict.jadwalId;
  }

  const result = await pool
    .request()
    .input("armadaId", sql.Int, armadaId)
    .input("jamJadwal", sql.DateTime, jamJadwal).query(`
      INSERT INTO DashboardPengirimanJadwal (ArmadaID, SalesmanID, JamJadwal, Status, IsDeleted, ModifiedDate)
      OUTPUT inserted.JadwalID
      VALUES (@armadaId, NULL, @jamJadwal, 'Draft', 0, GETDATE())
    `);
  const jadwalId = (result.recordset[0] as { JadwalID: number }).JadwalID;

  try {
    await insertJadwalDetailRows(
      pool,
      jadwalId,
      doRows.map((r) => ({ salesOrderId: r.SalesOrderID, deliveryOrderId: r.DeliveryOrderID })),
      0
    );
  } catch (err) {
    await pool
      .request()
      .input("jadwalId", sql.Int, jadwalId)
      .query(`UPDATE DashboardPengirimanJadwalDetail SET IsDeleted = 1 WHERE JadwalID = @jadwalId`);
    await pool
      .request()
      .input("jadwalId", sql.Int, jadwalId)
      .query(`UPDATE DashboardPengirimanJadwal SET IsDeleted = 1, ModifiedDate = GETDATE() WHERE JadwalID = @jadwalId`);
    throw err;
  }

  return jadwalId;
}

export async function deleteJadwalDraft(jadwalId: number): Promise<void> {
  const pool = await getPool();
  const statusResult = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT Status FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const status = (statusResult.recordset[0] as { Status: JadwalStatus } | undefined)?.Status;
  if (status !== "Draft") {
    throw new AppError("Hanya keberangkatan berstatus Draft yang bisa dibatalkan.");
  }

  // Header first, details second: if the second statement never runs (e.g.
  // a connection drop between the two calls), the Jadwal is already
  // IsDeleted=1 — every read that joins through it (including
  // getAvailableSalesOrders's NOT EXISTS check, which requires
  // j.IsDeleted = 0) already treats its SOs as available again, so there's
  // no phantom "0 visible stops but still active" Draft possible even if
  // the detail cleanup below never completes.
  await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`UPDATE DashboardPengirimanJadwal SET IsDeleted = 1, ModifiedDate = GETDATE() WHERE JadwalID = @jadwalId`);
  await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`UPDATE DashboardPengirimanJadwalDetail SET IsDeleted = 1 WHERE JadwalID = @jadwalId`);
}

// Appends more SO deliveries to an existing Draft Jadwal — usable any time
// before Berangkat (including after Mulai Muat, since that's just a
// dashboard timestamp with no ERP-side consequence yet). Blocked once the
// Jadwal has already departed (Status='Terbit'), since real DeliveryOrder
// documents exist by then and this function has no notion of adding a line
// to an already-issued DO. Urutan continues from the current max so new
// stops land at the end of the route by default (still reorderable via
// drag-and-drop afterwards).
// opsi.abaikanKapasitas: HANYA untuk Buat Pemesanan (createPemesanan) —
// pengguna meminta kapasitas penuh cukup diberi peringatan, tidak ditolak.
// Semua pemanggil lain tetap memakai batas keras KapasitasMaks.
export interface OpsiKapasitas {
  abaikanKapasitas?: boolean;
}

export async function addSalesOrdersToJadwal(jadwalId: number, salesOrderIds: string[], opsi: OpsiKapasitas = {}): Promise<void> {
  if (salesOrderIds.length === 0) return;
  const pool = await getPool();

  const header = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT ArmadaID, Status, JamJadwal, SalesmanID FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const headerRow = header.recordset[0] as
    | { ArmadaID: number; Status: JadwalStatus; JamJadwal: Date; SalesmanID: string | null }
    | undefined;
  if (!headerRow) throw new AppError("Keberangkatan tidak ditemukan.");
  if (headerRow.Status !== "Draft") throw new AppError("Keberangkatan ini sudah berangkat, tidak bisa menambah SO.");
  await assertJamJadwalNotBeforeOrders(pool, salesOrderIds, headerRow.JamJadwal);

  const existing = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT SalesOrderID, Urutan FROM DashboardPengirimanJadwalDetail WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const existingRows = existing.recordset as { SalesOrderID: string; Urutan: number }[];
  const maxUrutan = existingRows.reduce((max, r) => Math.max(max, r.Urutan), -1);

  if (!opsi.abaikanKapasitas) {
    const totalQty = await sumSalesOrderQty(pool, [...existingRows.map((r) => r.SalesOrderID), ...salesOrderIds]);
    await assertWithinCapacity(pool, headerRow.ArmadaID, totalQty);
  }

  for (let i = 0; i < salesOrderIds.length; i++) {
    await pool
      .request()
      .input("jadwalId", sql.Int, jadwalId)
      .input("soId", sql.VarChar(16), salesOrderIds[i])
      .input("urutan", sql.Int, maxUrutan + 1 + i)
      .query(`
        INSERT INTO DashboardPengirimanJadwalDetail (JadwalID, SalesOrderID, DeliveryOrderID, Urutan, IsDeleted)
        VALUES (@jadwalId, @soId, NULL, @urutan, 0)
      `);
  }

  // This Jadwal may already have a driver (set by an earlier
  // updateJadwalDriverTime call) before these SOs joined it — without this,
  // the newly-added SOs would keep a blank SalesmanID even though this
  // Jadwal's own DO/SI will later use the right one, same bug class as
  // updateJadwalDriverTime's own fix (see syncSalesOrderSalesman).
  await syncSalesOrderSalesman(pool, salesOrderIds, headerRow.SalesmanID);
}

// Persists a manual drag-and-drop stop reorder — dashboard-only bookkeeping,
// touches no DeliveryOrder field, so it's safe to call regardless of
// Draft/Terbit status.
export async function updateJadwalUrutan(jadwalId: number, orderedDetailIds: number[]): Promise<void> {
  const pool = await getPool();
  for (let i = 0; i < orderedDetailIds.length; i++) {
    await pool
      .request()
      .input("jadwalId", sql.Int, jadwalId)
      .input("detailId", sql.Int, orderedDetailIds[i])
      .input("urutan", sql.Int, i)
      .query(`UPDATE DashboardPengirimanJadwalDetail SET Urutan = @urutan WHERE JadwalID = @jadwalId AND JadwalDetailID = @detailId`);
  }
}

// Once a Jadwal is Terbit, a real DeliveryOrder (and, from a follow-up
// plan, a real SalesInvoice) already exists off it — nothing about the
// departure (time, driver, vehicle) may change through this dashboard
// anymore. This is a hard guard, not a soft warning: there is currently no
// correction/cancellation flow for an already-released DO, so this
// function simply refuses outright rather than silently cascading changes
// onto live documents the way it used to.
// Returns the JadwalID that now holds this data — normally the same
// jadwalId passed in, but if the new jamJadwal lands inside another Draft's
// estimated busy window for the same armada, this Jadwal gets merged into
// that one instead (see mergeJadwalInto) and the OTHER id comes back.
// Callers that chain more calls onto jadwalId afterwards (handleBerangkat)
// must use the returned id, not the one they passed in.
// Keeps SalesOrder.SalesmanID in sync with the Jadwal that schedules it —
// live-confirmed bug (MKE/SO/003911 and 84 other rows, 2026-08-26): the
// desktop ERP reads Salesman off SalesOrder itself, not off the linked
// DeliveryOrder (which DOES already get SalesmanID correctly, from
// headerRow.SalesmanID at Selesai Muat), so a blank SalesOrder.SalesmanID
// makes the ERP show no Salesman even though the dashboard's own Jadwal and
// resulting DO both have the right driver. Always overwrites (not just when
// blank) so a later driver reassignment on the same Draft Jadwal — allowed
// by this function's own Status!=='Terbit' guard — updates the SO too,
// matching what happens at Selesai Muat for the DO. No-ops on an empty id
// list or a null/blank salesmanId (nothing to propagate).
async function syncSalesOrderSalesman(
  pool: sql.ConnectionPool,
  salesOrderIds: string[],
  salesmanId: string | null
): Promise<void> {
  if (salesOrderIds.length === 0 || !salesmanId) return;
  const request = pool.request();
  const placeholders = salesOrderIds.map((id, i) => {
    request.input(`so${i}`, sql.VarChar(16), id);
    return `@so${i}`;
  });
  request.input("salesmanId", sql.VarChar(16), salesmanId);
  await request.query(`
    UPDATE SalesOrder SET SalesmanID = @salesmanId, ModifiedDate = GETDATE()
    WHERE SalesOrderID IN (${placeholders.join(",")})
  `);
}

export async function updateJadwalDriverTime(
  jadwalId: number,
  input: { jamJadwal: Date; salesmanId: string | null },
  // skipOrderTimeCheck: Validasi Rute's own date/time editor is the
  // explicit manual override for exactly the "departure before the order
  // it's delivering" case assertJamJadwalNotBeforeOrders exists to catch —
  // real desktop-ERP SalesOrder.TransDate values aren't reliably "when the
  // order was placed" (confirmed live: routinely bumped by same-day edits
  // to a value later than an already-correct delivery slot), so re-running
  // that check against a value staff picked on purpose here would just
  // reintroduce the exact lockout it was meant to prevent. Defaults to
  // false so every other caller (createPemesanan/reschedulePemesanan in
  // pemesanan.ts, which explicitly document depending on this check) keeps
  // the strict behavior unchanged.
  options: { skipOrderTimeCheck?: boolean } = {}
): Promise<number> {
  const pool = await getPool();
  const current = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT Status, ArmadaID, JamJadwal FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const row = current.recordset[0] as { Status: JadwalStatus; ArmadaID: number; JamJadwal: Date } | undefined;
  if (!row) throw new AppError("Keberangkatan tidak ditemukan.");
  if (row.Status === "Terbit") throw new AppError("Keberangkatan ini sudah rilis — tidak bisa diubah lagi.");

  const detailResult = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT SalesOrderID FROM DashboardPengirimanJadwalDetail WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const bundledSalesOrderIds = (detailResult.recordset as { SalesOrderID: string }[]).map((r) => r.SalesOrderID);
  if (!options.skipOrderTimeCheck) {
    await assertJamJadwalNotBeforeOrders(pool, bundledSalesOrderIds, input.jamJadwal);
  }

  // Only re-check the armada-overlap rule when the departure time is
  // actually moving — an unchanged time can't newly create an overlap that
  // wasn't already there (createJadwalDraft/mergeExternalDeliveriesIntoJadwal
  // already prevent one from existing in the first place), and this same
  // function also runs as a save-before-departing guard (handleBerangkat)
  // where the time is normally unchanged — skipping the check there avoids
  // a spurious self-lookup on every single departure.
  if (input.jamJadwal.getTime() !== row.JamJadwal.getTime()) {
    const pabrikLocation = await getPabrikLocation();
    const pabrikLatLng: LatLng = { lat: pabrikLocation.latitude, lng: pabrikLocation.longitude };
    const candidateMinutes = await estimateBusyMinutes(pool, pabrikLatLng, bundledSalesOrderIds, null);
    const candidateEnd = new Date(input.jamJadwal.getTime() + candidateMinutes * 60 * 1000);
    const conflict = await findOverlappingJadwalForArmada(pool, pabrikLatLng, row.ArmadaID, input.jamJadwal, candidateEnd, jadwalId);
    if (conflict) {
      if (conflict.status === "Terbit") {
        throw new AppError(
          `Waktu baru ini tumpang tindih dengan armada yang diperkirakan masih dalam perjalanan (estimasi kembali ${formatTime(utcInstantToWibDisplay(conflict.end))}) — tidak bisa diubah ke waktu tersebut.`
        );
      }
      await mergeJadwalInto(pool, jadwalId, conflict.jadwalId, options.skipOrderTimeCheck);
      return conflict.jadwalId;
    }
  }

  await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .input("jamJadwal", sql.DateTime, input.jamJadwal)
    .input("salesmanId", sql.VarChar(16), input.salesmanId)
    .query(`UPDATE DashboardPengirimanJadwal SET JamJadwal = @jamJadwal, SalesmanID = @salesmanId, ModifiedDate = GETDATE() WHERE JadwalID = @jadwalId`);
  await syncSalesOrderSalesman(pool, bundledSalesOrderIds, input.salesmanId);

  return jadwalId;
}

// Reassigns a Draft Jadwal to a different Armada — Papan Pengiriman's
// drag-and-drop-between-rows feature. jamJadwal is optional since a drag
// can move purely vertically (armada only, time unchanged) or diagonally
// (armada + time together in one drop); omitted, the existing JamJadwal
// carries over unchanged. Same overlap rule as the other write paths
// applies, but against the TARGET armada: a resulting window that lands
// inside an existing Draft there merges into it (mergeJadwalInto);
// overlapping a Terbit Jadwal on the target armada blocks the move
// outright. Returns the JadwalID that now holds the data — may differ
// from the one passed in if merged, same convention as
// updateJadwalDriverTime.
export async function updateJadwalArmada(jadwalId: number, newArmadaId: number, jamJadwal?: Date): Promise<number> {
  const pool = await getPool();
  const current = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT Status, ArmadaID, JamJadwal FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const row = current.recordset[0] as { Status: JadwalStatus; ArmadaID: number; JamJadwal: Date } | undefined;
  if (!row) throw new AppError("Keberangkatan tidak ditemukan.");
  if (row.Status === "Terbit") throw new AppError("Keberangkatan ini sudah rilis — tidak bisa diubah lagi.");

  const finalJamJadwal = jamJadwal ?? row.JamJadwal;
  if (row.ArmadaID === newArmadaId && finalJamJadwal.getTime() === row.JamJadwal.getTime()) {
    return jadwalId;
  }

  const targetArmada = await pool
    .request()
    .input("armadaId", sql.Int, newArmadaId)
    .query(`SELECT ArmadaID FROM DashboardArmada WHERE ArmadaID = @armadaId AND IsDeleted = 0`);
  if (!targetArmada.recordset[0]) throw new AppError("Armada tujuan tidak ditemukan.");

  const detailResult = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT SalesOrderID FROM DashboardPengirimanJadwalDetail WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const bundledSalesOrderIds = (detailResult.recordset as { SalesOrderID: string }[]).map((r) => r.SalesOrderID);
  await assertJamJadwalNotBeforeOrders(pool, bundledSalesOrderIds, finalJamJadwal);

  const totalQty = await sumSalesOrderQty(pool, bundledSalesOrderIds);
  await assertWithinCapacity(pool, newArmadaId, totalQty);

  const pabrikLocation = await getPabrikLocation();
  const pabrikLatLng: LatLng = { lat: pabrikLocation.latitude, lng: pabrikLocation.longitude };
  const candidateMinutes = await estimateBusyMinutes(pool, pabrikLatLng, bundledSalesOrderIds, null);
  const candidateEnd = new Date(finalJamJadwal.getTime() + candidateMinutes * 60 * 1000);
  const conflict = await findOverlappingJadwalForArmada(pool, pabrikLatLng, newArmadaId, finalJamJadwal, candidateEnd, jadwalId);
  if (conflict) {
    if (conflict.status === "Terbit") {
      throw new AppError(
        `Armada tujuan diperkirakan masih dalam perjalanan (estimasi kembali ${formatTime(utcInstantToWibDisplay(conflict.end))}) — tidak bisa dipindah ke sana pada waktu ini.`
      );
    }
    await mergeJadwalInto(pool, jadwalId, conflict.jadwalId);
    return conflict.jadwalId;
  }

  await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .input("armadaId", sql.Int, newArmadaId)
    .input("jamJadwal", sql.DateTime, finalJamJadwal)
    .query(`UPDATE DashboardPengirimanJadwal SET ArmadaID = @armadaId, JamJadwal = @jamJadwal, ModifiedDate = GETDATE() WHERE JadwalID = @jadwalId`);

  return jadwalId;
}

export async function startMuat(jadwalId: number): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(
      `UPDATE DashboardPengirimanJadwal SET JamMulaiMuat = GETDATE(), ModifiedDate = GETDATE() WHERE JadwalID = @jadwalId AND Status = 'Draft'`
    );
}

// Early precondition check for produksi-app's Mulai Muat / Selesai Muat
// entry points — mirrors the same Driver/rute checks selesaiMuat() enforces
// right before creating DeliveryOrder/SalesInvoice documents, but run
// BEFORE any pallet stock is touched. Without this, an operator could
// allocate pallets in produksi-app for a Jadwal that's missing its Driver
// or has an un-geocoded stop, only to have selesaiMuat() reject it AFTER
// stock was already deducted (produksiSelesaiMuat calls it in a separate,
// already-committed transaction) — leaving the Kartu Pengiriman stuck in
// Draft with no DeliveryOrder, which in turn blocked driver-app's
// Konfirmasi Penerima gate. Driver/rute can only be fixed from desktop
// Validasi Rute (produksi-app has no UI for either), so the message points
// there explicitly.
//
// `wajibHealthCheck` hanya untuk jalur Selesai Muat: Mulai Muat sengaja
// TIDAK menuntut Health Check (pemeriksaan boleh dilakukan selama muat),
// tetapi Selesai Muat harus menolak SEBELUM stok pallet dipotong, karena
// selesaiMuat() sendiri menegakkan gerbang yang sama setelah transaksi stok
// produksiSelesaiMuat sudah commit.
export async function assertJadwalReadyForMuat(
  jadwalId: number,
  opsi: { wajibHealthCheck?: boolean } = {}
): Promise<void> {
  const pool = await getPool();
  const header = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT SalesmanID FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const headerRow = header.recordset[0] as { SalesmanID: string | null } | undefined;
  if (!headerRow) throw new AppError("Keberangkatan tidak ditemukan.");
  if (!headerRow.SalesmanID) {
    throw new AppError(
      "Kartu Pengiriman ini belum ada Driver-nya — minta staf mengisi Driver di Validasi Rute (desktop) dulu."
    );
  }
  const stops = await getJadwalDetail(jadwalId);
  if (stops.length === 0) throw new AppError("Tidak ada SO pada keberangkatan ini.");
  // Muatan Cadangan (mitra Complimentary) bukan tujuan — tidak butuh lokasi.
  const missingCoords = stops.some((s) => !s.IsCadangan && (s.Latitude == null || s.Longitude == null));
  if (missingCoords) {
    throw new AppError(
      "Rute belum tervalidasi — minta staf memastikan semua tujuan sudah punya lokasi tersimpan di Validasi Rute (desktop) dulu."
    );
  }
  if (opsi.wajibHealthCheck && !layakBerangkat(await getHealthCheckTerbaru(jadwalId, headerRow.SalesmanID))) {
    throw new AppError(
      "Driver belum lolos Health Check untuk keberangkatan ini — minta staf melakukan Health Check di Validasi Rute (desktop) dulu."
    );
  }
}

const DOC_SUFFIX = "003/001";
const BRANCH_ID = "011";
const DEPARTMENT_ID = "0110";

// Widened from a plain sql.ConnectionPool so these helpers can run inside
// selesaiMuat's sql.Transaction (see its own comment) — both
// sql.ConnectionPool and sql.Transaction expose a compatible
// `.request(): Request` method (verified against @types/mssql/index.d.ts),
// so a single implementation works unchanged for either. No other caller of
// these six helpers exists outside selesaiMuat (they're module-private), so
// widening this type can't affect anything else.
type PoolOrTransaction = sql.ConnectionPool | sql.Transaction;

async function nextDeliveryOrderId(pool: PoolOrTransaction): Promise<string> {
  const result = await pool.request().query(`SELECT MAX(TRY_CAST(DeliveryOrderID AS INT)) AS MaxID FROM DeliveryOrder`);
  const maxId = (result.recordset[0]?.MaxID as number | null) ?? 0;
  return String(maxId + 1).padStart(8, "0");
}

async function nextDeliveryOrderDetailId(pool: PoolOrTransaction): Promise<string> {
  const result = await pool.request().query(`SELECT MAX(TRY_CAST(DeliveryOrderDetailID AS INT)) AS MaxID FROM DeliveryOrderDetail`);
  const maxId = (result.recordset[0]?.MaxID as number | null) ?? 0;
  return String(maxId + 1).padStart(8, "0");
}

async function nextDOVoucherSeq(pool: PoolOrTransaction, yearMonth: string): Promise<string> {
  const result = await pool
    .request()
    .input("pattern", sql.VarChar(64), `MKE/DO/%/${yearMonth}/${DOC_SUFFIX}`).query(`
      SELECT MAX(TRY_CAST(SUBSTRING(VoucherNo, 8, 6) AS INT)) AS MaxSeq
      FROM DeliveryOrder
      WHERE VoucherNo LIKE @pattern
    `);
  const maxSeq = (result.recordset[0]?.MaxSeq as number | null) ?? 0;
  return String(maxSeq + 1).padStart(6, "0");
}

async function nextSalesInvoiceId(pool: PoolOrTransaction): Promise<string> {
  const result = await pool.request().query(`SELECT MAX(TRY_CAST(SalesInvoiceID AS INT)) AS MaxID FROM SalesInvoice`);
  const maxId = (result.recordset[0]?.MaxID as number | null) ?? 0;
  return String(maxId + 1).padStart(8, "0");
}

async function nextSalesInvoiceDetailId(pool: PoolOrTransaction): Promise<string> {
  const result = await pool.request().query(`SELECT MAX(TRY_CAST(SalesInvoiceDetailID AS INT)) AS MaxID FROM SalesInvoiceDetail`);
  const maxId = (result.recordset[0]?.MaxID as number | null) ?? 0;
  return String(maxId + 1).padStart(8, "0");
}

// Same numbering shape as nextDOVoucherSeq, MKE/SI/ prefix (matches the real
// SalesInvoice VoucherNo pattern already seen in takeaway-muatan.ts's own
// takeAwaySelesaiMuat, e.g. "MKE/SI/000123/2026-08/003/001").
async function nextSIVoucherSeq(pool: PoolOrTransaction, yearMonth: string): Promise<string> {
  const result = await pool
    .request()
    .input("pattern", sql.VarChar(64), `MKE/SI/%/${yearMonth}/${DOC_SUFFIX}`).query(`
      SELECT MAX(TRY_CAST(SUBSTRING(VoucherNo, 8, 6) AS INT)) AS MaxSeq FROM SalesInvoice WHERE VoucherNo LIKE @pattern
    `);
  const maxSeq = (result.recordset[0]?.MaxSeq as number | null) ?? 0;
  return String(maxSeq + 1).padStart(6, "0");
}

async function nextSalesReturnId(pool: PoolOrTransaction): Promise<string> {
  const result = await pool.request().query(`SELECT MAX(TRY_CAST(SalesReturnID AS INT)) AS MaxID FROM SalesReturn`);
  const maxId = (result.recordset[0]?.MaxID as number | null) ?? 0;
  return String(maxId + 1).padStart(8, "0");
}

async function nextSalesReturnDetailId(pool: PoolOrTransaction): Promise<string> {
  const result = await pool.request().query(`SELECT MAX(TRY_CAST(SalesReturnDetailID AS INT)) AS MaxID FROM SalesReturnDetail`);
  const maxId = (result.recordset[0]?.MaxID as number | null) ?? 0;
  return String(maxId + 1).padStart(8, "0");
}

// Same numbering shape as nextDOVoucherSeq/nextSIVoucherSeq, MKE/SR/ prefix
// (SalesReturn is a real, pre-existing ERP document type — 9,567 historical
// rows confirmed via direct schema inspection — never written by this
// dashboard until now).
async function nextSRVoucherSeq(pool: PoolOrTransaction, yearMonth: string): Promise<string> {
  const result = await pool
    .request()
    .input("pattern", sql.VarChar(64), `MKE/SR/%/${yearMonth}/${DOC_SUFFIX}`).query(`
      SELECT MAX(TRY_CAST(SUBSTRING(VoucherNo, 8, 6) AS INT)) AS MaxSeq FROM SalesReturn WHERE VoucherNo LIKE @pattern
    `);
  const maxSeq = (result.recordset[0]?.MaxSeq as number | null) ?? 0;
  return String(maxSeq + 1).padStart(6, "0");
}

interface SalesOrderForPublish {
  BusinessPartnerID: string;
  DueDate: Date | null;
  TermOfPaymentID: string;
}
interface SalesOrderDetailForPublish {
  SalesOrderDetailID: string;
  ItemID: string;
  Name: string;
  Qty: number;
  Unit: string;
  Price: number;
  Amount: number;
}

// Draft -> Terbit, fired by clicking "Selesai Muat" (loading finished). Does
// everything the old startBerangkat used to do EXCEPT recording the actual
// physical departure — that's konfirmasiBerangkat's job now, fired later by
// Satpam at the gate. Route/driver validation already happened while the
// Jadwal sat in Draft; this is the moment the dashboard's SO selection
// becomes real DeliveryOrder AND SalesInvoice documents (reusing
// takeAwaySelesaiMuat's exact SalesInvoice column/value shape from
// takeaway-muatan.ts) so a Surat SI can be printed and handed to the driver before
// the vehicle leaves. For each detail row (in Urutan order), creates one real
// DeliveryOrder + DeliveryOrderDetail(s) AND one SalesInvoice +
// SalesInvoiceDetail(s) from the linked SalesOrder/SalesOrderDetail. Writes
// DeliveryOrderID/SalesInvoiceID back onto the detail row, then flips
// Jadwal.Status and sets JamSelesaiMuat together in the same atomic claim.
//
// Everything from the claim onward (claim UPDATE, armada/detail-rows reads,
// and the entire per-stop loop) runs inside one real sql.Transaction — same
// shape as createVehicleCheck in vehicle-check.ts, which established this
// pattern in this codebase for the same reason. This deliberately departs
// from takeAwaySelesaiMuat's (takeaway-muatan.ts) compensating-cleanup-only
// style: this loop can create many DO/DODetail/SI/SIDetail rows plus
// per-row JadwalDetail updates across potentially many stops, and a
// JS-catchable error is not the only way it can fail partway through — a
// hard process crash mid-loop (not a catchable throw) could otherwise leave
// a half-created state (e.g. a DO with no matching SI) with the Jadwal
// stuck in Status='Terbit' and no client-triggerable retry path (this
// function immediately rejects any non-Draft Jadwal). A real
// transaction.rollback() undoes every uncommitted INSERT/UPDATE atomically
// regardless of how the failure happened, so the single catch block below
// rolls back rather than manually re-deleting/reverting each row it
// created.
// Shared by both branches of selesaiMuat's per-detail loop below: creates a
// SalesInvoice (+ SalesInvoiceDetail lines, at the full ordered qty/amount —
// the "SI Awal" preliminary shape, same as every other SalesInvoice this
// function creates) for one stop, against an ALREADY-KNOWN DeliveryOrderID
// (freshly created moments earlier for a normal stop, or an existing
// desktop-ERP DeliveryOrder for a merged-external-DO stop — this function
// never creates or touches DeliveryOrder/DeliveryOrderDetail itself).
// Updates DashboardPengirimanJadwalDetail.SalesInvoiceID and returns the new
// SalesInvoiceID so the caller can push an invoiceToken and enqueue a print
// job.
export async function createSalesInvoiceForStop(
  transaction: sql.Transaction,
  params: { jadwalDetailId: number; salesOrderId: string; deliveryOrderId: string; salesmanId: string | null; yearMonth: string }
): Promise<string> {
  const soResult = await new sql.Request(transaction)
    .input("soId", sql.VarChar(16), params.salesOrderId)
    .query(`SELECT BusinessPartnerID, DueDate, TermOfPaymentID FROM SalesOrder WHERE SalesOrderID = @soId`);
  const so = soResult.recordset[0] as SalesOrderForPublish | undefined;
  if (!so) throw new AppError(`Sales Order ${params.salesOrderId} tidak ditemukan.`);

  const sodResult = await new sql.Request(transaction)
    .input("soId", sql.VarChar(16), params.salesOrderId)
    .query(`SELECT SalesOrderDetailID, ItemID, Name, Qty, Unit, Price, Amount FROM SalesOrderDetail WHERE SalesOrderID = @soId`);
  const soDetails = sodResult.recordset as (SalesOrderDetailForPublish & { Amount: number })[];

  const salesInvoiceId = await nextSalesInvoiceId(transaction);
  const siVoucherSeq = await nextSIVoucherSeq(transaction, params.yearMonth);
  const siVoucherNo = `MKE/SI/${siVoucherSeq}/${params.yearMonth}/${DOC_SUFFIX}`;
  const totalAmount = soDetails.reduce((sum, sod) => sum + sod.Amount, 0);
  const siTransDate = getNaiveWibTransDate();
  await new sql.Request(transaction)
    .input("id", sql.VarChar(16), salesInvoiceId)
    .input("voucherNo", sql.VarChar(128), siVoucherNo)
    .input("dueDate", sql.DateTime, so.DueDate)
    .input("termOfPaymentId", sql.VarChar(16), so.TermOfPaymentID)
    .input("soId", sql.VarChar(16), params.salesOrderId)
    // Wrapped in literal single quotes to match the ERP's own historical
    // storage convention for this column — confirmed live (2026-08-25) that
    // every SalesInvoice.DeliveryOrderID ever written before this function
    // existed used this exact quoted form, with zero exceptions, and that a
    // plain (unquoted) value here makes the desktop ERP's own "has this DO
    // been invoiced" check unable to find the invoice, leading staff to
    // create a duplicate one manually. Every read site in this codebase
    // already strips these quotes via REPLACE(DeliveryOrderID, '''', ''),
    // so writing them here doesn't break anything downstream — it only
    // restores the convention every reader already expected.
    .input("doId", sql.VarChar(16), `'${params.deliveryOrderId}'`)
    .input("bpId", sql.VarChar(16), so.BusinessPartnerID)
    .input("branchId", sql.VarChar(16), BRANCH_ID)
    .input("departmentId", sql.VarChar(16), DEPARTMENT_ID)
    .input("amount", sql.Decimal(23, 4), totalAmount)
    // IsAccountReceiveable (5th value on the "0, 0, GETDATE(), 1, '', 0, 1"
    // VALUES line below — IsClosed, IsDeleted, ModifiedDate, Rate,
    // CurrencyID, IsAccountReceiveable, StatusForm) was hardcoded to 1
    // (true) — a live column-by-column diff (2026-08-26) against real
    // desktop-ERP-created invoices found 98.6% of them (3869 of 3922
    // sampled, including freshly-created still-UNPAID ones, ruling out
    // "paid flips it" as an alternative explanation) use 0 (false) here
    // regardless of paid status. The quote-wrapped DeliveryOrderID fix
    // above was confirmed, by two live real-world tests the same day, to
    // NOT be sufficient on its own to make the desktop ERP detect these
    // invoices — this is the second, independently-tested fix for that
    // same underlying symptom.
    .input("transDate", sql.DateTime, siTransDate)
    .input("salesmanId", sql.VarChar(16), params.salesmanId).query(`
      INSERT INTO SalesInvoice
        (SalesInvoiceID, VoucherNo, ReferenceNo, TaxNo, TransDate, DueDate, Notes, TermOfPaymentID,
         SalesOrderID, DeliveryOrderID, SalesDepositID, BusinessPartnerID, BranchID, DepartmentID,
         Amount, Disc, DiscValue, DiscRp, Tax, TaxValue, Netto, BankID, Paid, Deposit, PaidDate,
         IsClosed, IsDeleted, ModifiedDate, Rate, CurrencyID, IsAccountReceiveable, StatusForm,
         SalesmanID, ServiceTax, ServiceTaxValue, Visitor, IsTX, PromotionID, IsPerforma,
         DiscRpBefore, ProjectID, IsExported, BillOfQuantityID)
      VALUES
        (@id, @voucherNo, '', '', @transDate, @dueDate, '', @termOfPaymentId,
         @soId, @doId, '', @bpId, @branchId, @departmentId,
         @amount, 0, 0, 0, 0, 0, @amount, '', 0, 0, NULL,
         0, 0, GETDATE(), 1, '', 0, 1,
         @salesmanId, 0, 0, 0, 0, '', 0,
         0, '', 0, '')
    `);

  // The desktop ERP's own "has this DeliveryOrder been invoiced" check
  // reads these two flags directly rather than reverse-matching
  // SalesInvoice.DeliveryOrderID — confirmed live (2026-08-26) by comparing
  // a month-old, proven-detected-in-ERP SO/DO/SI chain against two
  // same-day broken chains (one where dashpmp created the SO+DO+SI fresh,
  // one where staff created the SO+DO manually in ERP and dashpmp only
  // added the SI): both broken chains had IsInvoiced=0 on their SO and DO
  // even after this function ran, while the working reference had 1 on
  // both. This function never flipped them — takeAwaySelesaiMuat
  // (takeaway-muatan.ts) already does this correctly for its own chain, and this
  // mirrors that exact pattern.
  await new sql.Request(transaction)
    .input("soId", sql.VarChar(16), params.salesOrderId)
    .query(`UPDATE SalesOrder SET IsInvoiced = 1, ModifiedDate = GETDATE() WHERE SalesOrderID = @soId`);
  await new sql.Request(transaction)
    .input("doId", sql.VarChar(16), params.deliveryOrderId)
    .query(`UPDATE DeliveryOrder SET IsInvoiced = 1, ModifiedDate = GETDATE() WHERE DeliveryOrderID = @doId`);

  for (const sod of soDetails) {
    const siDetailId = await nextSalesInvoiceDetailId(transaction);
    await new sql.Request(transaction)
      .input("id", sql.VarChar(16), siDetailId)
      .input("siId", sql.VarChar(16), salesInvoiceId)
      .input("itemId", sql.VarChar(160), sod.ItemID)
      .input("name", sql.VarChar(160), sod.Name)
      .input("qty", sql.Decimal(23, 4), sod.Qty)
      .input("unit", sql.VarChar(8), sod.Unit)
      .input("price", sql.Decimal(23, 4), sod.Price)
      .input("amount", sql.Decimal(23, 4), sod.Amount).query(`
        INSERT INTO SalesInvoiceDetail
          (SalesInvoiceDetailID, SalesInvoiceID, ItemID, Qty, Unit, Ratio, UnitRatio, Price, Disc, DiscValue,
           DiscRp, Amount, Name, Value, Netto, Description, WaiterName, Cashback, Total)
        VALUES
          (@id, @siId, @itemId, @qty, @unit, 1, 1, @price, 0, 0,
           0, @amount, @name, @amount, @amount, '', '', 0, NULL)
      `);
  }

  await postSalesInvoiceRealtime(transaction, {
    voucherNo: siVoucherNo,
    documentId: salesInvoiceId,
    transDate: siTransDate,
    branchId: BRANCH_ID,
    departmentId: DEPARTMENT_ID,
    businessPartnerId: so.BusinessPartnerID,
    currencyId: "",
    rate: 1,
    deliveryOrderId: params.deliveryOrderId,
  });

  await new sql.Request(transaction)
    .input("detailId", sql.Int, params.jadwalDetailId)
    .input("siId", sql.VarChar(16), salesInvoiceId)
    .query(`UPDATE DashboardPengirimanJadwalDetail SET SalesInvoiceID = @siId WHERE JadwalDetailID = @detailId`);

  return salesInvoiceId;
}

export async function selesaiMuat(jadwalId: number): Promise<{ jadwalDetailId: number; invoiceToken: string }[]> {
  const pool = await getPool();

  const header = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT ArmadaID, SalesmanID, Status FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const headerRow = header.recordset[0] as { ArmadaID: number; SalesmanID: string | null; Status: JadwalStatus } | undefined;
  if (!headerRow) throw new AppError("Keberangkatan tidak ditemukan.");
  if (headerRow.Status !== "Draft") throw new AppError("Muat untuk keberangkatan ini sudah selesai.");
  if (!headerRow.SalesmanID) throw new AppError("Driver wajib diisi sebelum menyelesaikan muat.");
  // Driver Health Check: driver jadwal SAAT INI (bukan yang diperiksa di
  // form) harus punya pemeriksaan terbaru yang lolos atau diambil alih.
  await assertDriverLayakBerangkat(jadwalId, headerRow.SalesmanID);

  // Server-side mirror of the client's mandatory route-computed check
  // (design spec: checked client- AND server-side) — a direct server-action
  // call bypassing the UI must not be able to skip it. Deliberately BEFORE
  // the transaction below, so a failed route check never leaves the Jadwal
  // wrongly flipped to Terbit.
  const stopsForRouteCheck = await getJadwalDetail(jadwalId);
  if (stopsForRouteCheck.length === 0) throw new AppError("Tidak ada SO pada keberangkatan ini.");
  // Muatan Cadangan (mitra Complimentary) bukan tujuan antar: tidak butuh
  // lokasi dan tidak ikut rute. DO/SI-nya tetap dibuat di bawah.
  const tujuanRute = stopsForRouteCheck.filter((s) => !s.IsCadangan);
  const missingCoords = tujuanRute.some((s) => s.Latitude == null || s.Longitude == null);
  if (missingCoords) {
    throw new AppError("Rute belum berhasil divalidasi — pastikan seluruh tujuan punya lokasi tersimpan.");
  }
  const pabrik = await getPabrikLocation();
  let validatedRoute: MultiPointRoute;
  if (tujuanRute.length === 0) {
    // Hanya berisi muatan cadangan — tidak ada perjalanan untuk dihitung.
    validatedRoute = { distanceKm: 0, durationMinutes: 0, geometry: [], legs: [] };
  } else {
    try {
      validatedRoute = await getMultiPointRoute([
        { lat: pabrik.latitude, lng: pabrik.longitude },
        ...tujuanRute.map((s) => ({ lat: s.Latitude as number, lng: s.Longitude as number })),
        { lat: pabrik.latitude, lng: pabrik.longitude },
      ]);
    } catch {
      throw new AppError("Rute belum berhasil divalidasi — pastikan seluruh tujuan punya lokasi tersimpan.");
    }
  }

  // Server-side mirror of the capacity hard-block already enforced when SOs
  // are selected (createJadwalDraft / addSalesOrdersToJadwal) — re-checked
  // here too since an Armada's KapasitasMaks could in principle be edited
  // down after this Jadwal was assembled.
  const totalQty = stopsForRouteCheck.reduce((sum, s) => sum + s.Qty, 0);
  await assertWithinCapacity(pool, headerRow.ArmadaID, totalQty);

  const invoiceTokens: { jadwalDetailId: number; invoiceToken: string }[] = [];
  const now = new Date();
  const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

  const transaction = new sql.Transaction(pool);
  await transaction.begin();

  try {
    // Atomically claim: only succeeds if Status is still 'Draft'. Guards
    // against two racing selesaiMuat calls for the same jadwalId both passing
    // the Status!=='Draft' check above and then both creating a duplicate set
    // of real documents — the row lock this UPDATE takes is held until this
    // transaction commits or rolls back, so a second concurrent call's own
    // claim blocks here until the first fully finishes, then correctly finds
    // Status is no longer 'Draft'.
    const claim = await new sql.Request(transaction)
      .input("jadwalId", sql.Int, jadwalId)
      .input("jarakKM", sql.Decimal(10, 2), validatedRoute.distanceKm)
      .input("durasiMenit", sql.Int, Math.round(validatedRoute.durationMinutes))
      .input("salesmanId", sql.VarChar(16), headerRow.SalesmanID)
      .query(
        // SalesmanID is part of the claim so a driver change between the
        // Health Check gate above and this UPDATE can't publish with a driver
        // that was never checked.
        `UPDATE DashboardPengirimanJadwal SET Status = 'Terbit', JamSelesaiMuat = GETDATE(), JarakKM = @jarakKM, DurasiMenit = @durasiMenit, ModifiedDate = GETDATE() WHERE JadwalID = @jadwalId AND Status = 'Draft' AND SalesmanID = @salesmanId`
      );
    if (claim.rowsAffected[0] === 0) {
      throw new AppError(
        "Muat untuk keberangkatan ini sudah selesai, sedang diproses, atau drivernya berubah — muat ulang lalu coba lagi."
      );
    }

    const armadaResult = await new sql.Request(transaction)
      .input("armadaId", sql.Int, headerRow.ArmadaID).query(`
        SELECT a.Nama, ed.ExpeditionID, ed.VehicleNo
        FROM DashboardArmada a
        LEFT JOIN ExpeditionDetail ed ON ed.ExpeditionDetailID = a.ExpeditionDetailID AND ed.IsDeleted = 0
        WHERE a.ArmadaID = @armadaId AND a.IsDeleted = 0
      `);
    const armadaRow = armadaResult.recordset[0] as
      | { Nama: string; ExpeditionID: string | null; VehicleNo: string | null }
      | undefined;
    if (!armadaRow) throw new AppError("Armada sudah dihapus, tidak bisa menyelesaikan muat.");
    const doVehicleNo = armadaRow.VehicleNo ?? armadaRow.Nama;
    const doExpeditionId = armadaRow.ExpeditionID ?? "";

    const details = await new sql.Request(transaction)
      .input("jadwalId", sql.Int, jadwalId)
      .query(`
        SELECT JadwalDetailID, SalesOrderID, DeliveryOrderID FROM DashboardPengirimanJadwalDetail
        WHERE JadwalID = @jadwalId AND IsDeleted = 0
        ORDER BY Urutan
      `);
    const detailRows = details.recordset as { JadwalDetailID: number; SalesOrderID: string; DeliveryOrderID: string | null }[];
    if (detailRows.length === 0) throw new AppError("Tidak ada SO pada keberangkatan ini.");

    for (const detail of detailRows) {
      // Idempotent-retry guard: if a previous selesaiMuat attempt already
      // created a DeliveryOrder for this detail row (and only failed later,
      // e.g. partway through this same loop), skip it instead of creating a
      // duplicate DO/SI. Also covers the merged-external-DO case
      // (mergeExternalDeliveriesIntoJadwal): that DO was already issued by
      // the desktop ERP, so it must never be re-created here — but (as of
      // 2026-08-24) it DOES still get an SI Awal, just via the branch below
      // instead of the fresh-DO path further down this loop.
      //
      // TransDate is deliberately left untouched here — this used to
      // overwrite it with GETDATE() on the assumption that a merged DO's
      // typed-in date was arbitrary. Confirmed wrong 2026-08-22: staff
      // intentionally set TransDate on these DOs to whichever WIB business
      // period (14:00-to-14:00 rollover, same convention as
      // getBusinessDateWithRollover) the real-world delivery falls into —
      // e.g. a delivery at 21:00 WIB is deliberately dated the NEXT
      // calendar day when it's after the 14:00 rollover. A live example
      // (MKE/DO/003102/2026-08/003/001, dated 22 Agustus 2026 for a
      // delivery at 21:00 WIB on 21 Agustus) had its TransDate silently
      // flipped back to 21 Agustus by this UPDATE the moment Selesai Muat
      // ran, discarding that intentional business-period date. Once a DO
      // already exists, its TransDate is the desktop ERP's — and now
      // staff's own — data to own, not this dashboard's to "correct".
      if (detail.DeliveryOrderID) {
        await new sql.Request(transaction)
          .input("doId", sql.VarChar(16), detail.DeliveryOrderID)
          .query(`UPDATE DeliveryOrder SET ModifiedDate = GETDATE() WHERE DeliveryOrderID = @doId`);

        // DO sudah ada → alamat stop semestinya sudah beku sejak
        // insertJadwalDetailRows; panggilan idempoten ini menutup baris lama
        // (sebelum fitur pembekuan) yang belum ter-backfill. AddressDelivery
        // DO milik ERP tidak disentuh.
        await bekukanLokasiStop(transaction, detail.JadwalDetailID);

        // This stop's DO already existed before this Jadwal's own Selesai
        // Muat ran — but per [[transdate-wib-utc-boundary-bug]]-style live
        // confirmation (2026-08-24: 100% of Terbit stops in the last 3 days
        // were merged-external-DO with NO SalesInvoice anywhere, silently
        // never reaching the thermal-print pipeline at all), most real
        // traffic goes through this branch, not the fresh-DO one below — so
        // it must create an SI Awal too, not skip invoicing entirely.
        // First check whether this DO was already invoiced directly in the
        // desktop ERP (a real possibility, independent of this dashboard) —
        // SalesInvoice.DeliveryOrderID on ERP-authored rows is stored
        // wrapped in literal single quotes (same quirk documented in
        // invoice-public.ts/thermal-receipt.ts), so match both forms. Never
        // create a second invoice for the same DO.
        const existingSiResult = await new sql.Request(transaction)
          .input("doId", sql.VarChar(16), detail.DeliveryOrderID)
          .query(
            `SELECT SalesInvoiceID FROM SalesInvoice WHERE REPLACE(DeliveryOrderID, '''', '') = @doId AND IsDeleted = 0`
          );
        const existingSalesInvoiceId = (existingSiResult.recordset[0] as { SalesInvoiceID: string } | undefined)
          ?.SalesInvoiceID;

        const salesInvoiceId = existingSalesInvoiceId
          ? existingSalesInvoiceId
          : await createSalesInvoiceForStop(transaction, {
              jadwalDetailId: detail.JadwalDetailID,
              salesOrderId: detail.SalesOrderID,
              deliveryOrderId: detail.DeliveryOrderID,
              salesmanId: headerRow.SalesmanID,
              yearMonth,
            });

        if (existingSalesInvoiceId) {
          // Already invoiced elsewhere — just link it back so the print
          // pipeline (and the Mitra module's own SalesInvoice-based views)
          // can find it, no duplicate document created.
          await new sql.Request(transaction)
            .input("detailId", sql.Int, detail.JadwalDetailID)
            .input("siId", sql.VarChar(16), salesInvoiceId)
            .query(`UPDATE DashboardPengirimanJadwalDetail SET SalesInvoiceID = @siId WHERE JadwalDetailID = @detailId`);
        }

        invoiceTokens.push({ jadwalDetailId: detail.JadwalDetailID, invoiceToken: encodeInvoiceToken(salesInvoiceId) });
        await enqueuePrintJob(transaction, salesInvoiceId, jadwalId, false);
        continue;
      }

      const soResult = await new sql.Request(transaction)
        .input("soId", sql.VarChar(16), detail.SalesOrderID)
        .query(`SELECT BusinessPartnerID, DueDate, TermOfPaymentID FROM SalesOrder WHERE SalesOrderID = @soId`);
      const so = soResult.recordset[0] as SalesOrderForPublish | undefined;
      if (!so) throw new AppError(`Sales Order ${detail.SalesOrderID} tidak ditemukan.`);

      const sodResult = await new sql.Request(transaction)
        .input("soId", sql.VarChar(16), detail.SalesOrderID)
        .query(`SELECT SalesOrderDetailID, ItemID, Name, Qty, Unit, Price, Amount FROM SalesOrderDetail WHERE SalesOrderID = @soId`);
      const soDetails = sodResult.recordset as SalesOrderDetailForPublish[];

      const deliveryOrderId = await nextDeliveryOrderId(transaction);
      const voucherSeq = await nextDOVoucherSeq(transaction, yearMonth);
      const voucherNo = `MKE/DO/${voucherSeq}/${yearMonth}/${DOC_SUFFIX}`;
      const doTransDate = getNaiveWibTransDate();

      await new sql.Request(transaction)
        .input("id", sql.VarChar(16), deliveryOrderId)
        .input("voucherNo", sql.VarChar(128), voucherNo)
        .input("branchId", sql.VarChar(16), BRANCH_ID)
        .input("departmentId", sql.VarChar(16), DEPARTMENT_ID)
        .input("bpId", sql.VarChar(16), so.BusinessPartnerID)
        .input("soId", sql.VarChar(16), detail.SalesOrderID)
        .input("vehicleNo", sql.VarChar(50), doVehicleNo)
        .input("expeditionId", sql.VarChar(16), doExpeditionId)
        .input("salesmanId", sql.VarChar(16), headerRow.SalesmanID)
        .input("transDate", sql.DateTime, doTransDate)
        .input("dueDate", sql.DateTime, so.DueDate).query(`
          INSERT INTO DeliveryOrder
            (DeliveryOrderID, VoucherNo, TransDate, BranchID, DepartmentID, BusinessPartnerID, Notes, SalesOrderID,
             IsClosed, ExpeditionID, VehicleNo, AddressDelivery, IsDeleted, ModifiedDate, PIC, ShippingNo,
             BusinessPartnerLocationID, IsInvoiced, CurrencyID, Rate, StatusForm, SalesmanID, OverLimit,
             ReferenceNo, DueDate, ProjectID, AddressDeliveryID, IsDOReturn)
          VALUES
            (@id, @voucherNo, @transDate, @branchId, @departmentId, @bpId, '', @soId,
             0, @expeditionId, @vehicleNo, '', 0, GETDATE(), '', NULL,
             NULL, 0, '', 1, 1, @salesmanId, 0,
             '', @dueDate, '', '', NULL)
        `);

      for (const sod of soDetails) {
        const detailId = await nextDeliveryOrderDetailId(transaction);
        await new sql.Request(transaction)
          .input("id", sql.VarChar(16), detailId)
          .input("doId", sql.VarChar(16), deliveryOrderId)
          .input("itemId", sql.VarChar(160), sod.ItemID)
          .input("name", sql.VarChar(160), sod.Name)
          .input("qty", sql.Decimal(23, 4), sod.Qty)
          .input("unit", sql.VarChar(8), sod.Unit)
          .input("price", sql.Decimal(23, 4), sod.Price)
          .input("amount", sql.Decimal(23, 4), sod.Amount)
          .input("soDetailId", sql.VarChar(16), sod.SalesOrderDetailID).query(`
            INSERT INTO DeliveryOrderDetail
              (DeliveryOrderDetailID, DeliveryOrderID, ItemID, Qty, Unit, UnitRatio, Ratio, Price, Disc, DiscValue,
               DiscRp, Amount, Delivered, Name, Outstanding, Description, Cashback, SalesOrderDetailID)
            VALUES
              (@id, @doId, @itemId, @qty, @unit, @qty, 1, @price, 0, NULL,
               0, @amount, @qty, @name, @qty, NULL, 0, @soDetailId)
          `);
      }

      await postDeliveryOrderRealtime(transaction, {
        voucherNo,
        documentId: deliveryOrderId,
        transDate: doTransDate,
        branchId: BRANCH_ID,
        departmentId: DEPARTMENT_ID,
        businessPartnerId: so.BusinessPartnerID,
        currencyId: "",
        rate: 1,
        deliveryOrderId: null,
      });

      // DeliveryOrderID must be persisted before createSalesInvoiceForStop's
      // own UPDATE touches this same row (that UPDATE only sets
      // SalesInvoiceID, never DeliveryOrderID — the merged-external-DO
      // branch above reuses an already-persisted DeliveryOrderID and must
      // never overwrite it, so DeliveryOrderID is deliberately this
      // branch's own responsibility, not the shared helper's).
      await new sql.Request(transaction)
        .input("detailId", sql.Int, detail.JadwalDetailID)
        .input("doId", sql.VarChar(16), deliveryOrderId)
        .query(`UPDATE DashboardPengirimanJadwalDetail SET DeliveryOrderID = @doId WHERE JadwalDetailID = @detailId`);

      // Bekukan alamat stop di transaksi yang sama dengan pengisian
      // DeliveryOrderID (spec §6.1), lalu tulis alamat beku itu ke
      // DeliveryOrder.AddressDelivery (varchar(150) live → dipotong 150)
      // supaya ERP desktop ikut menampilkan alamat kirim (spec §9.2).
      const beku = await bekukanLokasiStop(transaction, detail.JadwalDetailID);
      await new sql.Request(transaction)
        .input("doId", sql.VarChar(16), deliveryOrderId)
        .input("alamat", sql.VarChar(150), alamatUntukDeliveryOrder(beku.alamat))
        .query(`UPDATE DeliveryOrder SET AddressDelivery = @alamat WHERE DeliveryOrderID = @doId`);

      const salesInvoiceId = await createSalesInvoiceForStop(transaction, {
        jadwalDetailId: detail.JadwalDetailID,
        salesOrderId: detail.SalesOrderID,
        deliveryOrderId,
        salesmanId: headerRow.SalesmanID,
        yearMonth,
      });

      invoiceTokens.push({ jadwalDetailId: detail.JadwalDetailID, invoiceToken: encodeInvoiceToken(salesInvoiceId) });

      // Single shared enqueue point for BOTH produksi-app's and desktop's
      // Selesai Muat — see Global Constraints in the thermal-print plan.
      // transaction (not pool) so this insert commits/rolls back atomically
      // with the SalesInvoice it belongs to.
      await enqueuePrintJob(transaction, salesInvoiceId, jadwalId, false);
    }

    await transaction.commit();
  } catch (err) {
    await transaction.rollback();
    throw err;
  }

  return invoiceTokens;
}

// Records the real physical departure — fired by Satpam pressing "Berangkat"
// at the gate, only once a Cek Berangkat inspection exists for this Jadwal
// (DashboardVehicleCheck, Tipe='BERANGKAT' — see vehicle-check.ts). Deliberately
// minimal: DeliveryOrder/SalesInvoice already exist (created at selesaiMuat),
// route/capacity already validated then too — this function only ever
// touches JamAktualBerangkat.
export async function konfirmasiBerangkat(jadwalId: number): Promise<void> {
  const pool = await getPool();

  const header = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT Status, JamAktualBerangkat FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const headerRow = header.recordset[0] as { Status: JadwalStatus; JamAktualBerangkat: Date | null } | undefined;
  if (!headerRow) throw new AppError("Keberangkatan tidak ditemukan.");
  if (headerRow.Status !== "Terbit") throw new AppError("Keberangkatan ini belum selesai dimuat.");
  if (headerRow.JamAktualBerangkat) throw new AppError("Keberangkatan ini sudah berangkat.");

  const check = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT VehicleCheckID FROM DashboardVehicleCheck WHERE JadwalID = @jadwalId AND Tipe = 'BERANGKAT'`);
  if (check.recordset.length === 0) {
    throw new AppError("Belum ada Cek Berangkat dari Satpam.");
  }

  const claim = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(
      `UPDATE DashboardPengirimanJadwal SET JamAktualBerangkat = GETDATE(), ModifiedDate = GETDATE() WHERE JadwalID = @jadwalId AND Status = 'Terbit' AND JamAktualBerangkat IS NULL`
    );
  if (claim.rowsAffected[0] === 0) {
    throw new AppError("Keberangkatan ini sudah berangkat atau sedang diproses.");
  }
}

// Detaches one SO from a Draft without disturbing the other SOs still
// bundled in it — the gap "Batalkan Draft" (whole-departure cancel) and
// "Tambahkan" (add-only) leave: there was no way to move a single stop to
// a different vehicle/time. If this was the last remaining stop, the
// now-empty Draft is cleaned up too, mirroring deleteJadwalDraft's own
// discipline of never leaving a visible-but-empty ghost Draft.
export async function removeSalesOrderFromJadwal(jadwalId: number, salesOrderId: string): Promise<void> {
  const pool = await getPool();
  const header = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT Status FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const status = (header.recordset[0] as { Status: JadwalStatus } | undefined)?.Status;
  if (status !== "Draft") {
    throw new AppError("Hanya SO pada keberangkatan berstatus Draft yang bisa diubah penjadwalannya.");
  }

  await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .input("soId", sql.VarChar(16), salesOrderId)
    .query(`UPDATE DashboardPengirimanJadwalDetail SET IsDeleted = 1 WHERE JadwalID = @jadwalId AND SalesOrderID = @soId AND IsDeleted = 0`);

  const remaining = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT COUNT(*) AS Cnt FROM DashboardPengirimanJadwalDetail WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const cnt = (remaining.recordset[0] as { Cnt: number }).Cnt;
  if (cnt === 0) {
    await pool
      .request()
      .input("jadwalId", sql.Int, jadwalId)
      .query(`UPDATE DashboardPengirimanJadwal SET IsDeleted = 1, ModifiedDate = GETDATE() WHERE JadwalID = @jadwalId`);
  }
}

export interface CurrentAssignment {
  jadwalId: number;
  armadaId: number;
  jamJadwal: Date;
  salesmanId: string | null;
}

// Resolves a Sales Order's current Draft assignment, if any — used to
// pre-fill "Ubah Pemesanan". Deliberately Draft-only (Status = 'Draft'):
// once a Jadwal is Terbit, reassigning driver/vehicle already has its own
// established path (RouteValidationDialog's "Simpan", which cascades onto
// the real DeliveryOrder) — that's a different edit surface from this one.
export async function getCurrentAssignment(salesOrderId: string): Promise<CurrentAssignment | null> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("salesOrderId", sql.VarChar(16), salesOrderId).query(`
      SELECT TOP 1 j.JadwalID, j.ArmadaID, j.JamJadwal, j.SalesmanID
      FROM DashboardPengirimanJadwalDetail jd
      JOIN DashboardPengirimanJadwal j ON j.JadwalID = jd.JadwalID AND j.IsDeleted = 0 AND j.Status = 'Draft'
      WHERE jd.SalesOrderID = @salesOrderId AND jd.IsDeleted = 0
      ORDER BY jd.JadwalDetailID DESC
    `);
  const row = result.recordset[0] as { JadwalID: number; ArmadaID: number; JamJadwal: Date; SalesmanID: string | null } | undefined;
  if (!row) return null;
  return { jadwalId: row.JadwalID, armadaId: row.ArmadaID, jamJadwal: row.JamJadwal, salesmanId: row.SalesmanID };
}

export interface DriverStopRow extends JadwalDetailRow {
  JamTiba: string | Date | null;
  JamSelesai: string | Date | null;
  // Needed by the driver-app's Pembayaran screen to call recordPayment()
  // (SalesPayment.BusinessPartnerID) — fetched here rather than making
  // that screen do its own extra round-trip.
  BusinessPartnerID: string;
  // UrutanOverride is driver-app-only convenience ordering — see the
  // Global Constraints note in this plan: getDriverJadwalStops() itself
  // must keep sorting by plain Urutan; only stop-flow.tsx re-sorts by
  // UrutanOverride ?? Urutan client-side.
  UrutanOverride: number | null;
  IsTerkendala: boolean;
  TerkendalaAlasan: string | null;
  // Pilihan pemilih lokasi stop di Papan Pengiriman (getLokasiPilihanStop):
  // null bila mitranya hanya punya 1 lokasi (tanpa pemilih). Elemen
  // pertama = Utama (id null).
  LokasiPilihan: { id: number | null; label: string }[] | null;
}

// Merges getJadwalDetail's existing per-stop data (customer/qty/address —
// unchanged, still the read path for the dashboard's own Validasi Rute)
// with this stop's own completion timestamps and BusinessPartnerID, for
// the driver-app's Pengiriman/Konfir/Pembayaran screens.
// `tanpaCadangan`: buang stop muatan cadangan (mitra Complimentary) — untuk
// Aplikasi Driver & status armada, yang hanya mengenal tujuan sungguhan.
// Dashboard (Validasi Rute) tetap menerima semuanya dan menampilkan muatan
// cadangan di bagian terpisah.
export async function getDriverJadwalStops(
  jadwalId: number,
  opsi: { tanpaCadangan?: boolean } = {}
): Promise<DriverStopRow[]> {
  const pool = await getPool();
  const [stops, extraRows] = await Promise.all([
    getJadwalDetail(jadwalId),
    pool
      .request()
      .input("jadwalId", sql.Int, jadwalId).query(`
        SELECT jd.JadwalDetailID, sd.JamTiba, sd.JamSelesai, so.BusinessPartnerID, jd.UrutanOverride,
               tk.Alasan AS TerkendalaAlasan
        FROM DashboardPengirimanJadwalDetail jd
        JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
        LEFT JOIN DashboardPengirimanStopDelivery sd ON sd.JadwalDetailID = jd.JadwalDetailID
        LEFT JOIN DashboardPengirimanTerkendala tk ON tk.JadwalDetailID = jd.JadwalDetailID AND tk.IsResolved = 0
        WHERE jd.JadwalID = @jadwalId AND jd.IsDeleted = 0
      `),
  ]);
  const extraByDetailId = new Map(
    (
      extraRows.recordset as {
        JadwalDetailID: number;
        JamTiba: Date | null;
        JamSelesai: Date | null;
        BusinessPartnerID: string;
        UrutanOverride: number | null;
        TerkendalaAlasan: string | null;
      }[]
    ).map((r) => [r.JadwalDetailID, r])
  );
  const pilihan = await getLokasiPilihanStop([...extraByDetailId.values()].map((r) => r.BusinessPartnerID));
  return stops.filter((s) => !(opsi.tanpaCadangan && s.IsCadangan)).map((s) => {
    const extra = extraByDetailId.get(s.JadwalDetailID);
    return {
      ...s,
      JamTiba: extra?.JamTiba ?? null,
      JamSelesai: extra?.JamSelesai ?? null,
      BusinessPartnerID: extra?.BusinessPartnerID ?? "",
      UrutanOverride: extra?.UrutanOverride ?? null,
      IsTerkendala: extra?.TerkendalaAlasan != null,
      TerkendalaAlasan: extra?.TerkendalaAlasan ?? null,
      LokasiPilihan: (extra && pilihan.get(extra.BusinessPartnerID)) ?? null,
    };
  });
}

export interface StopOrderItem {
  SalesOrderDetailID: string;
  ItemID: string;
  Name: string;
  Qty: number;
  Price: number;
}

// Line-item breakdown for one stop (Layar "Konfir Kirim") — unlike
// JadwalDetailRow's aggregated Qty/Qty10KG/Qty5KG (used for card totals),
// this is one row per real SalesOrderDetail so the driver can adjust each
// item's received quantity independently.
export async function getStopOrderItems(jadwalDetailId: number): Promise<StopOrderItem[]> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("jadwalDetailId", sql.Int, jadwalDetailId).query(`
      SELECT sod.SalesOrderDetailID, sod.ItemID, sod.Name, sod.Qty, sod.Price
      FROM DashboardPengirimanJadwalDetail jd
      JOIN SalesOrderDetail sod ON sod.SalesOrderID = jd.SalesOrderID
      WHERE jd.JadwalDetailID = @jadwalDetailId AND jd.IsDeleted = 0
      ORDER BY sod.Name
    `);
  return result.recordset;
}

export interface HargaPesananBaris {
  kemasan: "10 KG" | "5 KG";
  qty: number; // kantong (tanpa konversi 5KG→10KG)
  harga: number; // SalesOrderDetail.Price (per kantong)
  jumlah: number; // SalesOrderDetail.Amount (setelah diskon)
}

export interface HargaPesananStop {
  baris: HargaPesananBaris[];
  total: number;
}

// Harga pesanan tiap tujuan jadwal (Validasi Rute, setelah Selesai Muat).
// Baris bonus (item "...Bonus...") tidak ikut — bonus sudah tampil di kartu.
// Baris dengan harga sama dikelompokkan per kemasan.
export async function getHargaPesananJadwal(jadwalId: number): Promise<Record<number, HargaPesananStop>> {
  const pool = await getPool();
  const r = await pool.request().input("jadwalId", sql.Int, jadwalId).query<{
    JadwalDetailID: number;
    Kemasan: "10 KG" | "5 KG";
    Harga: number;
    Qty: number;
    Jumlah: number;
  }>(`
    SELECT jd.JadwalDetailID,
           CASE WHEN sod.Name LIKE '%5 KG%' THEN '5 KG' ELSE '10 KG' END AS Kemasan,
           ISNULL(sod.Price, 0) AS Harga,
           SUM(ISNULL(sod.Qty, 0)) AS Qty,
           SUM(ISNULL(sod.Amount, 0)) AS Jumlah
    FROM DashboardPengirimanJadwalDetail jd
    JOIN SalesOrderDetail sod ON sod.SalesOrderID = jd.SalesOrderID
    WHERE jd.JadwalID = @jadwalId AND jd.IsDeleted = 0 AND sod.Name NOT LIKE '%Bonus%'
    GROUP BY jd.JadwalDetailID, CASE WHEN sod.Name LIKE '%5 KG%' THEN '5 KG' ELSE '10 KG' END, ISNULL(sod.Price, 0)
    ORDER BY jd.JadwalDetailID, Kemasan
  `);
  const hasil: Record<number, HargaPesananStop> = {};
  for (const x of r.recordset) {
    const stop = (hasil[x.JadwalDetailID] ??= { baris: [], total: 0 });
    stop.baris.push({ kemasan: x.Kemasan, qty: Number(x.Qty), harga: Number(x.Harga), jumlah: Number(x.Jumlah) });
    stop.total += Number(x.Jumlah);
  }
  return hasil;
}

// SQL Server error number for a unique-constraint/PK violation — thrown by
// the INSERT below when two near-simultaneous recordStopArrival calls for
// the same jadwalDetailId both pass the initial SELECT (TOCTOU race) and
// then race on the insert itself. mssql's RequestError exposes this
// directly as `.number` (and also mirrors it at
// `.originalError.info.number`) — checked defensively at both spots since
// only the top-level `.number` is documented as stable.
const SQL_UNIQUE_VIOLATION = 2627;

export interface GpsTiba {
  lat: number;
  lng: number;
  akurasiM: number | null;
}

// Validasi ringan posisi dari klien: koordinat finit & dalam rentang bumi;
// akurasi tak valid dibuang jadi null (posisinya tetap disimpan).
function normalisasiGpsTiba(gps: GpsTiba | undefined): GpsTiba | null {
  if (!gps) return null;
  const { lat, lng } = gps;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  // 0,0 = nilai bawaan GPS yang belum dapat posisi, bukan lokasi sungguhan.
  if (lat === 0 && lng === 0) return null;
  const akurasiM = typeof gps.akurasiM === "number" && Number.isFinite(gps.akurasiM) && gps.akurasiM >= 0 ? Math.round(gps.akurasiM) : null;
  return { lat, lng, akurasiM };
}

async function insertStopArrival(exec: Exec, jadwalDetailId: number, gps: GpsTiba | null): Promise<number> {
  const result = await exec
    .request()
    .input("id", sql.Int, jadwalDetailId)
    .input("lat", sql.Decimal(10, 7), gps?.lat ?? null)
    .input("lng", sql.Decimal(10, 7), gps?.lng ?? null)
    .input("akurasiM", sql.Int, gps?.akurasiM ?? null)
    .query(
      `INSERT INTO DashboardPengirimanStopDelivery (JadwalDetailID, JamTiba, TibaLatitude, TibaLongitude, TibaAkurasiM)
       OUTPUT INSERTED.StopDeliveryID VALUES (@id, GETDATE(), @lat, @lng, @akurasiM)`
    );
  return (result.recordset[0] as { StopDeliveryID: number }).StopDeliveryID;
}

// "Geser untuk Tiba" (Layar Pengiriman) — idempotent: calling this again
// for a stop that already has a row just returns the existing
// StopDeliveryID rather than erroring, so a duplicate tap or a retried
// request after a dropped connection can't fail loudly. The SELECT-then-
// INSERT below still has a TOCTOU race window between two near-simultaneous
// calls (both can pass the "no existing row" SELECT before either INSERTs)
// — the losing INSERT hits UQ_DashboardPengirimanStopDelivery_JadwalDetailID
// instead of creating a duplicate row, and is caught here and turned into a
// re-SELECT of the winner's row, so the race resolves to the same
// "can't fail loudly" outcome instead of an uncaught exception.
// `gps` (posisi driver saat tiba) disimpan ke Tiba* — dasar status titik
// "Terverifikasi"; tanpa gps kolomnya NULL.
export async function recordStopArrival(jadwalDetailId: number, gps?: GpsTiba): Promise<number> {
  const pool = await getPool();
  const existing = await pool
    .request()
    .input("id", sql.Int, jadwalDetailId)
    .query(`SELECT StopDeliveryID FROM DashboardPengirimanStopDelivery WHERE JadwalDetailID = @id`);
  const existingRow = existing.recordset[0] as { StopDeliveryID: number } | undefined;
  if (existingRow) return existingRow.StopDeliveryID;

  try {
    return await insertStopArrival(pool, jadwalDetailId, normalisasiGpsTiba(gps));
  } catch (err) {
    const errorNumber = (err as { number?: number; originalError?: { info?: { number?: number } } }).number ?? (err as { originalError?: { info?: { number?: number } } }).originalError?.info?.number;
    if (errorNumber !== SQL_UNIQUE_VIOLATION) throw err;

    const winner = await pool
      .request()
      .input("id", sql.Int, jadwalDetailId)
      .query(`SELECT StopDeliveryID FROM DashboardPengirimanStopDelivery WHERE JadwalDetailID = @id`);
    const winnerRow = winner.recordset[0] as { StopDeliveryID: number } | undefined;
    if (!winnerRow) throw err;
    return winnerRow.StopDeliveryID;
  }
}

export interface DropDiLokasiIniInput {
  jadwalDetailId: number;
  lat: number;
  lng: number;
  akurasiM: number;
  akunId: string;
}

// "Drop di lokasi ini" (spec akurasi titik mitra, "Driver — drop di luar
// radius"): driver di luar 100 m dari titik stop (atau stop tanpa titik)
// mengonfirmasi posisinya sebagai titik mitra yang benar. SATU transaksi:
// kunci stop → cek belum tiba → cek jarak ke titik stop (hasil resolusi
// STOP_LOKASI_COLUMNS, yang dilihat driver) → ubahTitikMitra (sumber
// DRIVER_DROP, lokasi yang dipakai stop; NULL = utama) → snapshot
// KirimLatitude/KirimLongitude → INSERT StopDelivery (Tiba* = posisi drop).
// Idempoten: stop yang sudah punya StopDelivery langsung mengembalikan ID-nya
// TANPA memindah titik lagi (permintaan ulang setelah koneksi putus).
// HOLDLOCK pada cek StopDelivery menahan geser Tiba biasa yang bersamaan
// sampai commit (INSERT-nya lalu kena unique violation → ambil baris kita).
export async function dropDiLokasiIni(input: DropDiLokasiIniInput): Promise<number> {
  // Cek akurasi pada nilai mentah (sebelum dibulatkan) agar sama persis
  // dengan gerbang slide di klien (mis. 50,4 m ditolak di keduanya).
  if (!gpsCukupAkurat(input.akurasiM)) {
    throw new AppError(`Akurasi GPS belum cukup (maks ±${AKURASI_MAKS_M} m). Tunggu sinyal GPS lebih akurat.`);
  }
  const gps = normalisasiGpsTiba({ lat: input.lat, lng: input.lng, akurasiM: input.akurasiM });
  if (!gps) throw new AppError("Posisi GPS tidak valid.");

  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const stopRes = await tx
      .request()
      .input("id", sql.Int, input.jadwalDetailId).query(`
        SELECT x.BusinessPartnerID, x.LokasiPengirimanID, x.StopLatitude, x.StopLongitude, x.StopIsCadangan,
               x.JadwalStatus, x.JamAktualBerangkat, x.LpIsDeleted, x.LpBusinessPartnerID
        FROM (
          SELECT jd.JadwalDetailID, jd.LokasiPengirimanID, so.BusinessPartnerID,
                 j.Status AS JadwalStatus, j.JamAktualBerangkat,
                 lp.IsDeleted AS LpIsDeleted, lp.BusinessPartnerID AS LpBusinessPartnerID,
                 ${STOP_LOKASI_COLUMNS("jd")}
          FROM DashboardPengirimanJadwalDetail jd WITH (UPDLOCK)
          JOIN DashboardPengirimanJadwal j ON j.JadwalID = jd.JadwalID AND j.IsDeleted = 0
          JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
          JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
          ${STOP_LOKASI_JOIN("jd", "so")}
          WHERE jd.JadwalDetailID = @id AND jd.IsDeleted = 0
        ) x
      `);
    const stop = stopRes.recordset[0] as
      | {
          BusinessPartnerID: string;
          LokasiPengirimanID: number | null;
          StopLatitude: number | null;
          StopLongitude: number | null;
          StopIsCadangan: boolean;
          JadwalStatus: string;
          JamAktualBerangkat: Date | null;
          LpIsDeleted: boolean | null;
          LpBusinessPartnerID: string | null;
        }
      | undefined;
    if (!stop) throw new AppError("Stop tidak ditemukan.");
    if (stop.StopIsCadangan) throw new AppError("Muatan cadangan tidak punya titik antar.");

    const sudah = await tx
      .request()
      .input("id", sql.Int, input.jadwalDetailId)
      .query(`SELECT StopDeliveryID FROM DashboardPengirimanStopDelivery WITH (UPDLOCK, HOLDLOCK) WHERE JadwalDetailID = @id`);
    const sudahRow = sudah.recordset[0] as { StopDeliveryID: number } | undefined;
    if (sudahRow) {
      await tx.commit();
      return sudahRow.StopDeliveryID;
    }

    // Titik master hanya boleh dipindah dari pengiriman yang sedang berjalan
    // (Terbit & sudah berangkat) — bukan dari Draft atau jadwal lama.
    if (stop.JadwalStatus !== "Terbit" || stop.JamAktualBerangkat == null) {
      throw new AppError("Jadwal ini belum berangkat atau tidak sedang berjalan.");
    }

    const titik =
      stop.StopLatitude != null && stop.StopLongitude != null
        ? { lat: Number(stop.StopLatitude), lng: Number(stop.StopLongitude) }
        : null;
    const jarakM = titik ? jarakMeter(titik, gps) : null;
    if (!perluSlideDrop(jarakM)) {
      throw new AppError(`Anda sudah dalam radius ${RADIUS_TIBA_M} m dari titik mitra. Gunakan geser Tiba.`);
    }

    // Lokasi pengiriman stop sudah dihapus / bukan milik mitra ini:
    // pengajuan titik akan gagal di luar transaksi. Lewati (TIDAK jatuh ke
    // titik utama — dilarang spec), tetapi snapshot Kirim* dan catatan tiba
    // tetap disimpan dengan posisi GPS drop.
    const lokasiAktif =
      stop.LokasiPengirimanID == null ||
      (stop.LpBusinessPartnerID === stop.BusinessPartnerID && stop.LpIsDeleted != null && !stop.LpIsDeleted);

    // Baca titik lama di dalam tx (konsisten dengan snapshot) untuk pengajuan setelah commit.
    let titikLama: { lat: number; lng: number } | null = null;
    if (lokasiAktif) {
      titikLama = await bacaTitik(tx, stop.BusinessPartnerID, stop.LokasiPengirimanID);
    }

    await tx
      .request()
      .input("id", sql.Int, input.jadwalDetailId)
      .input("lat", sql.Decimal(10, 7), gps.lat)
      .input("lng", sql.Decimal(10, 7), gps.lng)
      .query(`UPDATE DashboardPengirimanJadwalDetail SET KirimLatitude = @lat, KirimLongitude = @lng WHERE JadwalDetailID = @id`);

    const stopDeliveryId = await insertStopArrival(tx, input.jadwalDetailId, gps);
    await tx.commit();

    if (lokasiAktif) {
      try {
        await ajukanPerubahanTitik({
          businessPartnerId: stop.BusinessPartnerID,
          lokasiPengirimanId: stop.LokasiPengirimanID,
          latLama: titikLama?.lat ?? null,
          lngLama: titikLama?.lng ?? null,
          latBaru: gps.lat,
          lngBaru: gps.lng,
          sumber: "DRIVER_DROP",
          akurasiM: gps.akurasiM,
          jadwalDetailId: input.jadwalDetailId,
          olehAkunId: input.akunId,
        });
      } catch (err) {
        console.error("[dropDiLokasiIni] pengajuan titik gagal setelah StopDelivery commit:", err);
      }
    }

    return stopDeliveryId;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

// Ownership gate for driver-app actions: throws unless jadwalId's own
// SalesmanID matches the calling driver's session salesmanId. Every
// per-Jadwal driver-app action must call this before touching any data.
export async function assertOwnsJadwal(jadwalId: number, salesmanId: string): Promise<void> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT SalesmanID FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const row = result.recordset[0] as { SalesmanID: string | null } | undefined;
  if (!row || row.SalesmanID !== salesmanId) throw new AppError("Anda tidak memiliki akses ke Jadwal ini.");
}

// Same gate, one level deeper — for actions keyed by JadwalDetailID
// (a stop) instead of JadwalID directly.
export async function assertOwnsJadwalDetail(jadwalDetailId: number, salesmanId: string): Promise<void> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("id", sql.Int, jadwalDetailId).query(`
      SELECT j.SalesmanID
      FROM DashboardPengirimanJadwalDetail jd
      JOIN DashboardPengirimanJadwal j ON j.JadwalID = jd.JadwalID
      WHERE jd.JadwalDetailID = @id AND jd.IsDeleted = 0 AND j.IsDeleted = 0
    `);
  const row = result.recordset[0] as { SalesmanID: string | null } | undefined;
  if (!row || row.SalesmanID !== salesmanId) throw new AppError("Anda tidak memiliki akses ke stop ini.");
}

export interface StopDeliveryItemInput {
  salesOrderDetailId: string;
  qtyDiterima: number;
  fotoReturUrl: string | null;
  // Driver's own note on why this item is being returned — shown next to
  // the retur photo on the "Konfirmasi Pengiriman" screen.
  keteranganRetur: string | null;
  // Wajib diisi ('BAIK' | 'RUSAK') kalau item ini retur (qtyDiterima <
  // qty yang dimuat); null kalau tidak retur. Divalidasi di
  // confirmStopDelivery, bukan cuma di UI.
  kondisiRetur: "BAIK" | "RUSAK" | null;
}

export interface ConfirmStopDeliveryInput {
  jadwalDetailId: number;
  items: StopDeliveryItemInput[];
  // Merged "Bukti Pengiriman" + "Bukti Muatan" into one multi-photo
  // category (was two separate single-photo-only required fields).
  fotoBuktiUrls: string[];
  tandaTanganUrl: string;
  tanpaPembayaran: boolean;
}

interface SalesOrderDetailForReturn {
  SalesOrderDetailID: string;
  ItemID: string;
  Name: string;
  Qty: number;
  Unit: string;
  Price: number;
}

// The core "retur" transaction (Layar Konfir Terima's "Konfirmasi
// Penerima"): downward-only adjustment of what was already invoiced at
// selesaiMuat, driven by what the driver actually confirms was received.
// See the design spec's "Retur & penyesuaian Invoice" section for why
// SalesInvoice.Amount/Netto (not just SalesInvoiceDetail) must be
// recomputed — vCustomerStatement (aging.ts, the basis for every
// Outstanding/Piutang figure in the app, including Pelunasan's
// recordPayment) reads SalesInvoice.Netto directly, not a live SUM.
export async function confirmStopDelivery(
  input: ConfirmStopDeliveryInput
): Promise<{ stopDeliveryId: number; salesInvoiceId: string | null }> {
  const pool = await getPool();

  const detailResult = await pool
    .request()
    .input("id", sql.Int, input.jadwalDetailId)
    .query(
      `SELECT JadwalID, SalesOrderID, DeliveryOrderID, SalesInvoiceID FROM DashboardPengirimanJadwalDetail WHERE JadwalDetailID = @id AND IsDeleted = 0`
    );
  const detailRow = detailResult.recordset[0] as
    | { JadwalID: number; SalesOrderID: string; DeliveryOrderID: string | null; SalesInvoiceID: string | null }
    | undefined;
  if (!detailRow) throw new AppError("Stop pengiriman tidak ditemukan.");
  if (!detailRow.DeliveryOrderID) {
    throw new AppError("Muat untuk stop ini belum diselesaikan, tidak bisa konfirmasi penerimaan.");
  }
  // detailRow.SalesInvoiceID can legitimately still be null here — the
  // merged-external-DO case (mergeExternalDeliveriesIntoJadwal): that DO was
  // already issued by the desktop ERP before this Jadwal existed, so
  // selesaiMuat (above) deliberately never creates a dashboard SalesInvoice
  // for it at Selesai Muat time. Confirmed live 2026-08-21 that leaving it
  // at that meant NO SalesInvoice existed anywhere for such a stop by the
  // time the driver got here — which in turn made driver-app's own payment
  // step get silently skipped (it gates on this same SalesInvoiceID being
  // non-null). So this function now creates the SalesInvoice itself right
  // here if one still doesn't exist, built directly at the confirmed
  // accepted qty (see the salesInvoiceId branch below) — the desktop ERP is
  // no longer the only place this can happen, and staff should stop typing
  // one in manually for a stop that already went through driver-app.

  const existingStop = await pool
    .request()
    .input("id", sql.Int, input.jadwalDetailId)
    .query(`SELECT StopDeliveryID, JamSelesai FROM DashboardPengirimanStopDelivery WHERE JadwalDetailID = @id`);
  const existingStopRow = existingStop.recordset[0] as { StopDeliveryID: number; JamSelesai: Date | null } | undefined;
  if (!existingStopRow) throw new AppError("Belum ada catatan kedatangan untuk stop ini — geser 'Tiba' terlebih dahulu.");
  if (existingStopRow.JamSelesai) throw new AppError("Stop ini sudah dikonfirmasi selesai.");

  const headerResult = await pool
    .request()
    .input("jadwalId", sql.Int, detailRow.JadwalID)
    .query(`SELECT SalesmanID FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const headerRow = headerResult.recordset[0] as { SalesmanID: string | null } | undefined;
  if (!headerRow) throw new AppError("Keberangkatan tidak ditemukan.");

  const soResult = await pool
    .request()
    .input("soId", sql.VarChar(16), detailRow.SalesOrderID)
    .query(`SELECT BusinessPartnerID, DueDate, TermOfPaymentID FROM SalesOrder WHERE SalesOrderID = @soId`);
  const soRow = soResult.recordset[0] as SalesOrderForPublish | undefined;
  if (!soRow) throw new AppError(`Sales Order ${detailRow.SalesOrderID} tidak ditemukan.`);

  const sodResult = await pool
    .request()
    .input("soId", sql.VarChar(16), detailRow.SalesOrderID)
    .query(`SELECT SalesOrderDetailID, ItemID, Name, Qty, Unit, Price FROM SalesOrderDetail WHERE SalesOrderID = @soId`);
  const soDetails = sodResult.recordset as SalesOrderDetailForReturn[];
  const soDetailById = new Map(soDetails.map((d) => [d.SalesOrderDetailID, d]));

  // Validate every input item against its real loaded quantity BEFORE
  // opening the transaction — retur can only ever reduce, never exceed,
  // what was actually loaded.
  for (const item of input.items) {
    const sod = soDetailById.get(item.salesOrderDetailId);
    if (!sod) throw new AppError(`Item pesanan ${item.salesOrderDetailId} tidak ditemukan pada Sales Order ini.`);
    if (item.qtyDiterima < 0) throw new AppError(`Kuantitas diterima untuk ${sod.Name} tidak boleh negatif.`);
    if (item.qtyDiterima > sod.Qty) {
      throw new AppError(`Kuantitas diterima untuk ${sod.Name} tidak boleh melebihi kuantitas yang dimuat (${sod.Qty}).`);
    }
    if (item.qtyDiterima < sod.Qty && item.kondisiRetur == null) {
      throw new AppError(`Kondisi retur untuk ${sod.Name} wajib dipilih (Baik atau Rusak).`);
    }
  }

  const now = new Date();
  const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const hasRetur = input.items.some((item) => item.qtyDiterima < (soDetailById.get(item.salesOrderDetailId)?.Qty ?? 0));

  const transaction = new sql.Transaction(pool);
  await transaction.begin();

  try {
    // Atomically claim: only succeeds if JamSelesai is still NULL — guards
    // the same double-submit race selesaiMuat's own claim UPDATE guards
    // against.
    const claim = await new sql.Request(transaction)
      .input("id", sql.Int, input.jadwalDetailId)
      .input("fotoBuktiUrls", sql.VarChar(sql.MAX), JSON.stringify(input.fotoBuktiUrls))
      .input("ttd", sql.VarChar(255), input.tandaTanganUrl)
      .input("tanpaBayar", sql.Bit, input.tanpaPembayaran).query(`
        UPDATE DashboardPengirimanStopDelivery
        SET JamSelesai = GETDATE(), FotoBuktiUrls = @fotoBuktiUrls,
            TandaTanganUrl = @ttd, TanpaPembayaran = @tanpaBayar, ModifiedDate = GETDATE()
        WHERE JadwalDetailID = @id AND JamSelesai IS NULL
      `);
    if (claim.rowsAffected[0] === 0) {
      throw new AppError("Stop ini sudah dikonfirmasi selesai atau sedang diproses.");
    }

    let salesReturnId: string | null = null;
    if (hasRetur) {
      salesReturnId = await nextSalesReturnId(transaction);
      const srVoucherSeq = await nextSRVoucherSeq(transaction, yearMonth);
      const srVoucherNo = `MKE/SR/${srVoucherSeq}/${yearMonth}/${DOC_SUFFIX}`;
      const returAmount = input.items.reduce((sum, item) => {
        const sod = soDetailById.get(item.salesOrderDetailId)!;
        return sum + (sod.Qty - item.qtyDiterima) * sod.Price;
      }, 0);

      await new sql.Request(transaction)
        .input("id", sql.VarChar(16), salesReturnId)
        .input("voucherNo", sql.VarChar(128), srVoucherNo)
        .input("soId", sql.VarChar(16), detailRow.SalesOrderID)
        .input("doId", sql.VarChar(16), detailRow.DeliveryOrderID)
        .input("bpId", sql.VarChar(16), soRow.BusinessPartnerID)
        .input("branchId", sql.VarChar(16), BRANCH_ID)
        .input("departmentId", sql.VarChar(16), DEPARTMENT_ID)
        .input("amount", sql.Decimal(23, 4), returAmount)
        .input("transDate", sql.DateTime, getNaiveWibTransDate())
        .input("salesmanId", sql.VarChar(16), headerRow.SalesmanID).query(`
          INSERT INTO SalesReturn
            (SalesReturnID, VoucherNo, TransDate, SalesOrderID, DeliveryOrderID, BusinessPartnerID, BranchID,
             DepartmentID, Amount, Disc, DiscValue, DiscRp, Tax, TaxValue, Netto, Paid, Deposit, IsClosed,
             IsDeleted, ModifiedDate, SalesmanID, Rate, IsInvoiced)
          VALUES
            (@id, @voucherNo, @transDate, @soId, @doId, @bpId, @branchId,
             @departmentId, @amount, 0, 0, 0, 0, 0, @amount, 0, 0, 0,
             0, GETDATE(), @salesmanId, 1, 1)
        `);

      for (const item of input.items) {
        const sod = soDetailById.get(item.salesOrderDetailId)!;
        const qtyRetur = sod.Qty - item.qtyDiterima;
        if (qtyRetur <= 0) continue;
        const srDetailId = await nextSalesReturnDetailId(transaction);
        await new sql.Request(transaction)
          .input("id", sql.VarChar(16), srDetailId)
          .input("srId", sql.VarChar(16), salesReturnId)
          .input("itemId", sql.VarChar(160), sod.ItemID)
          .input("name", sql.VarChar(150), sod.Name)
          .input("qty", sql.Decimal(23, 4), qtyRetur)
          .input("price", sql.Decimal(23, 4), sod.Price)
          .input("amount", sql.Decimal(23, 4), qtyRetur * sod.Price)
          .input("soDetailId", sql.VarChar(16), sod.SalesOrderDetailID).query(`
            INSERT INTO SalesReturnDetail
              (SalesReturnDetailID, SalesReturnID, ItemID, Qty, Unit, Ratio, UnitRatio, Price, Disc, DiscValue,
               DiscRp, Amount, Name, Value, Netto, Retur, SalesOrderDetailID)
            VALUES
              (@id, @srId, @itemId, @qty, 'PCS', 1, 1, @price, 0, 0,
               0, @amount, @name, @amount, @amount, @qty, @soDetailId)
          `);
      }

      await new sql.Request(transaction)
        .input("id", sql.Int, existingStopRow.StopDeliveryID)
        .input("srId", sql.VarChar(16), salesReturnId)
        .query(`UPDATE DashboardPengirimanStopDelivery SET SalesReturnID = @srId WHERE StopDeliveryID = @id`);
    }

    // SalesInvoiceDetail has no SalesOrderDetailID (or any other) column
    // that directly keys back to the SalesOrderDetail row it was billed
    // from, and — confirmed live — an invoice can carry multiple detail
    // rows sharing the same ItemID (e.g. two separately-priced lines for
    // the same product), so `WHERE SalesInvoiceID = @siId AND ItemID =
    // @itemId` is NOT safe: it can match several rows at once and clobber
    // every one of them with a single line's Qty/Amount. DeliveryOrderDetail
    // DOES carry SalesOrderDetailID, and selesaiMuat (this file, above)
    // creates one DeliveryOrderDetail row then, immediately after in the
    // same soDetails loop iteration, one SalesInvoiceDetail row — both IDs
    // assigned via sequential MAX+1 at creation time. That means the Kth
    // DeliveryOrderDetail row for this DO (ordered by DeliveryOrderDetailID)
    // was created in the same iteration as, and therefore corresponds
    // positionally to, the Kth SalesInvoiceDetail row for its sibling SI
    // (ordered by SalesInvoiceDetailID) — true regardless of any other
    // concurrent activity elsewhere in the DB, since only relative order
    // within this one already-filtered DO/SI pair is used, never a global
    // ID comparison. This gives a real, safe key (SalesInvoiceDetailID, the
    // actual primary key) to update on instead.
    let salesInvoiceId = detailRow.SalesInvoiceID;
    const salesInvoiceDetailIdBySoDetailId = new Map<string, string>();
    if (salesInvoiceId) {
      const doDetailsResult = await new sql.Request(transaction)
        .input("doId", sql.VarChar(16), detailRow.DeliveryOrderID)
        .query(`SELECT DeliveryOrderDetailID, SalesOrderDetailID FROM DeliveryOrderDetail WHERE DeliveryOrderID = @doId ORDER BY DeliveryOrderDetailID`);
      const doDetailRows = doDetailsResult.recordset as { DeliveryOrderDetailID: string; SalesOrderDetailID: string }[];

      const siDetailsResult = await new sql.Request(transaction)
        .input("siId", sql.VarChar(16), salesInvoiceId)
        .query(`SELECT SalesInvoiceDetailID FROM SalesInvoiceDetail WHERE SalesInvoiceID = @siId ORDER BY SalesInvoiceDetailID`);
      const siDetailRows = siDetailsResult.recordset as { SalesInvoiceDetailID: string }[];

      if (doDetailRows.length !== siDetailRows.length) {
        throw new AppError("Jumlah baris DeliveryOrderDetail dan SalesInvoiceDetail tidak sama, tidak bisa memproses konfirmasi ini.");
      }

      doDetailRows.forEach((doDetail, i) => {
        salesInvoiceDetailIdBySoDetailId.set(doDetail.SalesOrderDetailID, siDetailRows[i].SalesInvoiceDetailID);
      });
    } else {
      // Merged-external-DO case with no SI anywhere yet (confirmed live
      // 2026-08-21: a real example sat un-invoiced from delivery all the way
      // until a staff member manually typed one into the desktop ERP 1.5
      // hours later, at the ORIGINAL un-returned qty — which is also what
      // let driver-app's payment step get skipped entirely, since it gated
      // on this same SalesInvoiceID being non-null). Built directly at the
      // already-confirmed accepted qty/amount per item (mirrors selesaiMuat's
      // SI creation shape above) — no separate "create full, then reduce"
      // step needed since what was actually accepted is already known here.
      salesInvoiceId = await nextSalesInvoiceId(transaction);
      const siVoucherSeq = await nextSIVoucherSeq(transaction, yearMonth);
      const siVoucherNo = `MKE/SI/${siVoucherSeq}/${yearMonth}/${DOC_SUFFIX}`;
      const totalAmount = input.items.reduce((sum, item) => sum + item.qtyDiterima * soDetailById.get(item.salesOrderDetailId)!.Price, 0);

      await new sql.Request(transaction)
        .input("id", sql.VarChar(16), salesInvoiceId)
        .input("voucherNo", sql.VarChar(128), siVoucherNo)
        .input("dueDate", sql.DateTime, soRow.DueDate)
        .input("termOfPaymentId", sql.VarChar(16), soRow.TermOfPaymentID)
        .input("soId", sql.VarChar(16), detailRow.SalesOrderID)
        .input("doId", sql.VarChar(16), detailRow.DeliveryOrderID)
        .input("bpId", sql.VarChar(16), soRow.BusinessPartnerID)
        .input("branchId", sql.VarChar(16), BRANCH_ID)
        .input("departmentId", sql.VarChar(16), DEPARTMENT_ID)
        .input("amount", sql.Decimal(23, 4), totalAmount)
        .input("transDate", sql.DateTime, getNaiveWibTransDate())
        .input("salesmanId", sql.VarChar(16), headerRow.SalesmanID).query(`
          INSERT INTO SalesInvoice
            (SalesInvoiceID, VoucherNo, ReferenceNo, TaxNo, TransDate, DueDate, Notes, TermOfPaymentID,
             SalesOrderID, DeliveryOrderID, SalesDepositID, BusinessPartnerID, BranchID, DepartmentID,
             Amount, Disc, DiscValue, DiscRp, Tax, TaxValue, Netto, BankID, Paid, Deposit, PaidDate,
             IsClosed, IsDeleted, ModifiedDate, Rate, CurrencyID, IsAccountReceiveable, StatusForm,
             SalesmanID, ServiceTax, ServiceTaxValue, Visitor, IsTX, PromotionID, IsPerforma,
             DiscRpBefore, ProjectID, IsExported, BillOfQuantityID)
          VALUES
            (@id, @voucherNo, '', '', @transDate, @dueDate, '', @termOfPaymentId,
             @soId, @doId, '', @bpId, @branchId, @departmentId,
             @amount, 0, 0, 0, 0, 0, @amount, '', 0, 0, NULL,
             0, 0, GETDATE(), 1, '', 1, 1,
             @salesmanId, 0, 0, 0, 0, '', 0,
             0, '', 0, '')
        `);

      for (const item of input.items) {
        if (item.qtyDiterima <= 0) continue;
        const sod = soDetailById.get(item.salesOrderDetailId)!;
        const siDetailId = await nextSalesInvoiceDetailId(transaction);
        const amount = item.qtyDiterima * sod.Price;
        await new sql.Request(transaction)
          .input("id", sql.VarChar(16), siDetailId)
          .input("siId", sql.VarChar(16), salesInvoiceId)
          .input("itemId", sql.VarChar(160), sod.ItemID)
          .input("name", sql.VarChar(160), sod.Name)
          .input("qty", sql.Decimal(23, 4), item.qtyDiterima)
          .input("unit", sql.VarChar(8), sod.Unit)
          .input("price", sql.Decimal(23, 4), sod.Price)
          .input("amount", sql.Decimal(23, 4), amount).query(`
            INSERT INTO SalesInvoiceDetail
              (SalesInvoiceDetailID, SalesInvoiceID, ItemID, Qty, Unit, Ratio, UnitRatio, Price, Disc, DiscValue,
               DiscRp, Amount, Name, Value, Netto, Description, WaiterName, Cashback, Total)
            VALUES
              (@id, @siId, @itemId, @qty, @unit, 1, 1, @price, 0, 0,
               0, @amount, @name, @amount, @amount, '', '', 0, NULL)
          `);
      }

      await new sql.Request(transaction)
        .input("detailId", sql.Int, input.jadwalDetailId)
        .input("siId", sql.VarChar(16), salesInvoiceId)
        .query(`UPDATE DashboardPengirimanJadwalDetail SET SalesInvoiceID = @siId WHERE JadwalDetailID = @detailId`);
    }

    for (const item of input.items) {
      const sod = soDetailById.get(item.salesOrderDetailId)!;
      const qtyRetur = sod.Qty - item.qtyDiterima;
      const newAmount = item.qtyDiterima * sod.Price;

      const dodUpdate = await new sql.Request(transaction)
        .input("doId", sql.VarChar(16), detailRow.DeliveryOrderID)
        .input("soDetailId", sql.VarChar(16), sod.SalesOrderDetailID)
        .input("delivered", sql.Decimal(23, 4), item.qtyDiterima)
        .query(
          `UPDATE DeliveryOrderDetail SET Delivered = @delivered WHERE DeliveryOrderID = @doId AND SalesOrderDetailID = @soDetailId`
        );
      if (dodUpdate.rowsAffected[0] === 0) {
        throw new AppError(`Baris DeliveryOrderDetail untuk item ${sod.Name} tidak ditemukan, tidak bisa menyimpan konfirmasi ini.`);
      }

      // NOTE: SalesInvoiceDetail has no Retur column on the live schema
      // (confirmed via INFORMATION_SCHEMA.COLUMNS — its 19 live columns are
      // SalesInvoiceDetailID/SalesInvoiceID/ItemID/Qty/Unit/Ratio/UnitRatio/
      // Price/Disc/DiscValue/DiscRp/Amount/Name/Value/Netto/Description/
      // WaiterName/Cashback/Total). The brief's original draft included
      // `Retur = @retur` here, transcribed from SalesReturnDetail (which DOES
      // have a real Retur column, used correctly below) — that was a
      // schema-snapshot transcription mistake caught by this task's own
      // mandatory Step 4 live-schema diff and removed. The retur quantity for
      // this line is still fully recorded elsewhere: SalesReturnDetail.Retur
      // (the formal ERP document) and DashboardPengirimanStopDeliveryItem.QtyRetur
      // (this dashboard's own per-stop record).
      //
      // Skipped when detailRow.SalesInvoiceID was null on entry (the
      // merged-external-DO case) — that branch above already created a
      // fresh SalesInvoiceDetail row at the correct accepted qty/amount
      // directly, so there's nothing here left to update.
      if (detailRow.SalesInvoiceID) {
        const salesInvoiceDetailId = salesInvoiceDetailIdBySoDetailId.get(sod.SalesOrderDetailID);
        if (!salesInvoiceDetailId) throw new AppError(`Baris invoice untuk item ${sod.Name} tidak ditemukan.`);

        const sidUpdate = await new sql.Request(transaction)
          .input("siDetailId", sql.VarChar(16), salesInvoiceDetailId)
          .input("qty", sql.Decimal(23, 4), item.qtyDiterima)
          .input("amount", sql.Decimal(23, 4), newAmount)
          .query(
            `UPDATE SalesInvoiceDetail SET Qty = @qty, Amount = @amount, Netto = @amount, Value = @amount
             WHERE SalesInvoiceDetailID = @siDetailId`
          );
        if (sidUpdate.rowsAffected[0] === 0) {
          throw new AppError(`Baris SalesInvoiceDetail untuk item ${sod.Name} tidak ditemukan, tidak bisa menyimpan konfirmasi ini.`);
        }
      }

      await new sql.Request(transaction)
        .input("stopDeliveryId", sql.Int, existingStopRow.StopDeliveryID)
        .input("soDetailId", sql.VarChar(16), sod.SalesOrderDetailID)
        .input("itemId", sql.VarChar(160), sod.ItemID)
        .input("qtyDimuat", sql.Decimal(23, 4), sod.Qty)
        .input("qtyDiterima", sql.Decimal(23, 4), item.qtyDiterima)
        .input("qtyRetur", sql.Decimal(23, 4), qtyRetur)
        .input("fotoRetur", sql.VarChar(255), item.fotoReturUrl)
        .input("keteranganRetur", sql.VarChar(500), item.keteranganRetur)
        .input("kondisiRetur", sql.VarChar(10), item.kondisiRetur).query(`
          INSERT INTO DashboardPengirimanStopDeliveryItem
            (StopDeliveryID, SalesOrderDetailID, ItemID, QtyDimuat, QtyDiterima, QtyRetur, FotoReturUrl, KeteranganRetur, KondisiRetur)
          VALUES
            (@stopDeliveryId, @soDetailId, @itemId, @qtyDimuat, @qtyDiterima, @qtyRetur, @fotoRetur, @keteranganRetur, @kondisiRetur)
        `);
    }

    // Recompute the invoice header from its now-updated detail rows — the
    // step vCustomerStatement's Outstanding calculation depends on. Skipped
    // when detailRow.SalesInvoiceID was null on entry — that branch above
    // already inserted the SalesInvoice header at the correct total amount
    // directly, so there's nothing to recompute here.
    if (detailRow.SalesInvoiceID) {
      const totalResult = await new sql.Request(transaction)
        .input("siId", sql.VarChar(16), detailRow.SalesInvoiceID)
        .query(`SELECT SUM(Amount) AS Total FROM SalesInvoiceDetail WHERE SalesInvoiceID = @siId`);
      const newTotal = (totalResult.recordset[0]?.Total as number | null) ?? 0;
      await new sql.Request(transaction)
        .input("siId", sql.VarChar(16), detailRow.SalesInvoiceID)
        .input("total", sql.Decimal(23, 4), newTotal)
        .query(`UPDATE SalesInvoice SET Amount = @total, Netto = @total WHERE SalesInvoiceID = @siId`);
    }

    await transaction.commit();
    return { stopDeliveryId: existingStopRow.StopDeliveryID, salesInvoiceId };
  } catch (err) {
    await transaction.rollback();
    throw err;
  }
}

export interface StopDeliveryProofItem {
  // Underlying DashboardPengirimanStopDeliveryItem.StopDeliveryItemID —
  // lets a later "jual ulang retur" desktop dialog target this exact row
  // (not just the SalesOrderDetailID, which isn't unique per stop).
  stopDeliveryItemId: number;
  itemId: string;
  name: string;
  qtyDimuat: number;
  qtyDiterima: number;
  qtyRetur: number;
  fotoReturUrl: string | null;
  keteranganRetur: string | null;
  kondisiRetur: "BAIK" | "RUSAK" | null;
}

export interface StopDeliveryProof {
  stopDeliveryId: number;
  jamTiba: string | null;
  // Null when this StopDelivery row exists (so retur/item data can still be
  // shown) but the driver never confirmed it via the driver-app's "Selesai
  // Pembayaran" flow -- e.g. a retur recorded some other way. Confirmed
  // with user 2026-09-23: retur detail must stay visible either way.
  jamSelesai: string | null;
  fotoBuktiUrls: string[];
  tandaTanganUrl: string;
  tanpaPembayaran: boolean;
  salesReturnId: string | null;
  items: StopDeliveryProofItem[];
  // Most recent payment posted against this stop's SalesInvoiceID — read
  // back from the same SalesPayment/SalesPaymentDetail tables
  // recordDriverPaymentAction (pelunasan.ts's recordPayment) writes to.
  // Null when tanpaPembayaran is true, the stop has no invoice (merged
  // external-DO case), or no payment has been recorded yet.
  payment: { voucherNo: string; amount: number; transDate: string } | null;
}

// Read-back for the RouteValidationDialog's proof-of-delivery popup —
// everything confirmStopDelivery wrote for one stop, PLUS any retur data
// recorded some other way (e.g. by office staff, not through the
// driver-app's "Selesai Pembayaran" flow) — no longer requires JamSelesai
// to be set (confirmed with user 2026-09-23: retur detail must stay
// visible even when it isn't the driver's own input). Returns null only
// when no StopDelivery row exists at all for this stop.
export async function getStopDeliveryProof(jadwalDetailId: number): Promise<StopDeliveryProof | null> {
  const pool = await getPool();

  const stopResult = await pool
    .request()
    .input("id", sql.Int, jadwalDetailId).query(`
      SELECT sd.StopDeliveryID, sd.JamTiba, sd.JamSelesai, sd.FotoBuktiUrls, sd.TandaTanganUrl,
             sd.TanpaPembayaran, sd.SalesReturnID, jd.SalesInvoiceID
      FROM DashboardPengirimanStopDelivery sd
      JOIN DashboardPengirimanJadwalDetail jd ON jd.JadwalDetailID = sd.JadwalDetailID
      WHERE sd.JadwalDetailID = @id
    `);
  const stopRow = stopResult.recordset[0] as
    | {
        StopDeliveryID: number;
        JamTiba: Date | null;
        JamSelesai: Date | null;
        FotoBuktiUrls: string | null;
        TandaTanganUrl: string | null;
        TanpaPembayaran: boolean;
        SalesReturnID: string | null;
        SalesInvoiceID: string | null;
      }
    | undefined;
  if (!stopRow) return null;

  const [itemsResult, paymentResult] = await Promise.all([
    pool
      .request()
      .input("stopDeliveryId", sql.Int, stopRow.StopDeliveryID).query(`
        SELECT sdi.StopDeliveryItemID, sdi.ItemID, sod.Name, sdi.QtyDimuat, sdi.QtyDiterima, sdi.QtyRetur, sdi.FotoReturUrl, sdi.KeteranganRetur, sdi.KondisiRetur
        FROM DashboardPengirimanStopDeliveryItem sdi
        LEFT JOIN SalesOrderDetail sod ON sod.SalesOrderDetailID = sdi.SalesOrderDetailID
        WHERE sdi.StopDeliveryID = @stopDeliveryId
      `),
    stopRow.TanpaPembayaran || !stopRow.SalesInvoiceID
      ? Promise.resolve(null)
      : pool
          .request()
          .input("siId", sql.VarChar(16), stopRow.SalesInvoiceID).query(`
            SELECT TOP 1 sp.VoucherNo, spd.Amount, sp.TransDate
            FROM SalesPaymentDetail spd
            JOIN SalesPayment sp ON sp.SalesPaymentID = spd.SalesPaymentID
            WHERE spd.SalesInvoiceID = @siId AND spd.IsDeleted = 0
            ORDER BY sp.TransDate DESC
          `),
  ]);

  const items = (
    itemsResult.recordset as {
      StopDeliveryItemID: number;
      ItemID: string;
      Name: string | null;
      QtyDimuat: number;
      QtyDiterima: number;
      QtyRetur: number;
      FotoReturUrl: string | null;
      KeteranganRetur: string | null;
      KondisiRetur: "BAIK" | "RUSAK" | null;
    }[]
  ).map((r) => ({
    stopDeliveryItemId: r.StopDeliveryItemID,
    itemId: r.ItemID,
    name: r.Name ?? r.ItemID,
    qtyDimuat: r.QtyDimuat,
    qtyDiterima: r.QtyDiterima,
    qtyRetur: r.QtyRetur,
    fotoReturUrl: r.FotoReturUrl,
    keteranganRetur: r.KeteranganRetur,
    kondisiRetur: r.KondisiRetur,
  }));

  const paymentRow = paymentResult?.recordset[0] as { VoucherNo: string; Amount: number; TransDate: Date } | undefined;

  return {
    stopDeliveryId: stopRow.StopDeliveryID,
    jamTiba: stopRow.JamTiba ? new Date(stopRow.JamTiba).toISOString() : null,
    jamSelesai: stopRow.JamSelesai ? new Date(stopRow.JamSelesai).toISOString() : null,
    fotoBuktiUrls: stopRow.FotoBuktiUrls ? (JSON.parse(stopRow.FotoBuktiUrls) as string[]) : [],
    tandaTanganUrl: stopRow.TandaTanganUrl ?? "",
    tanpaPembayaran: stopRow.TanpaPembayaran,
    salesReturnId: stopRow.SalesReturnID,
    items,
    payment: paymentRow
      ? { voucherNo: paymentRow.VoucherNo, amount: paymentRow.Amount, transDate: new Date(paymentRow.TransDate).toISOString() }
      : null,
  };
}

// Total QtyRetur across every stop in this Jadwal — feeds
// route-validation-dialog.tsx's "Total Kantong + Bonus" panel and the "Cek
// Datang" card (replacing MuatanQty there), added 2026-09-23. Counts retur
// regardless of whether the stop's own JamSelesai was ever set by the
// driver (same reasoning as getStopDeliveryProof above), so a retur
// recorded some other way is never silently excluded from this total.
export async function getJadwalTotalRetur(jadwalId: number): Promise<number> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId).query(`
      SELECT ISNULL(SUM(sdi.QtyRetur), 0) AS TotalRetur
      FROM DashboardPengirimanJadwalDetail jd
      JOIN DashboardPengirimanStopDelivery sd ON sd.JadwalDetailID = jd.JadwalDetailID
      JOIN DashboardPengirimanStopDeliveryItem sdi ON sdi.StopDeliveryID = sd.StopDeliveryID
      WHERE jd.JadwalID = @jadwalId AND jd.IsDeleted = 0
    `);
  return (result.recordset[0] as { TotalRetur: number }).TotalRetur;
}

export interface ArmadaUtilisasiHarian {
  waktuOperasionalMenit: number;
  idleMenit: number;
  breakdownMenit: number;
}

type UtilisasiTotalRow = { TotalMenit: number };
type UtilisasiActivityTotalRow = { ActivityType: string; TotalMenit: number };
type WindowBoundsRow = { MinStart: Date | null; MaxEnd: Date | null };

// Shared reduction for getArmadaUtilisasiHarian and getArmadaUtilisasiPeriode
// below — both query this armada's own WO/Activity totals plus a SHARED
// (all-armada) window-bounds row, just clipped to a different window
// (07:00-07:00 Kerja-shift day vs 14:00 WIB Periode Pengiriman), so the
// JS-side math lives in one place.
//
// Idle redefined 2026-09-23 (per user) from "sum of Menganggur/Pencucian/
// IsiBBM activity logs" to a computed residual: total "jam operasional
// papan" window minus WO minus Breakdown for THIS armada. The window itself
// is corrected same day (per user, after live testing showed an
// armada with only one Jadwal that day always came out 100% effective) to
// be the shared earliest-to-latest recorded event across EVERY armada that
// window — the same span the Papan Pengiriman board visibly renders that
// day/periode — rather than only this armada's own first/last event, which
// collapses to zero-width (and therefore zero Idle) whenever an armada has
// just one Jadwal and no logged activity.
//
// Breakdown reclassified same day: "Perawatan", "Pencucian", and "IsiBBM"
// are all Breakdown now (armada isn't available for a route during any of
// them) — previously only "Perawatan" was.
function reduceUtilisasi(
  woRow: UtilisasiTotalRow,
  activityRows: UtilisasiActivityTotalRow[],
  windowBounds: WindowBoundsRow
): ArmadaUtilisasiHarian {
  const waktuOperasionalMenit = woRow.TotalMenit;
  let breakdownMenit = 0;
  for (const r of activityRows) {
    if (r.ActivityType === "Perawatan" || r.ActivityType === "Pencucian" || r.ActivityType === "IsiBBM") {
      breakdownMenit += r.TotalMenit;
    }
  }
  if (windowBounds.MinStart == null || windowBounds.MaxEnd == null) {
    return { waktuOperasionalMenit: 0, idleMenit: 0, breakdownMenit: 0 };
  }

  const windowTotalMenit = Math.round((windowBounds.MaxEnd.getTime() - windowBounds.MinStart.getTime()) / 60000);
  const idleMenit = Math.max(windowTotalMenit - waktuOperasionalMenit - breakdownMenit, 0);

  return { waktuOperasionalMenit, idleMenit, breakdownMenit };
}

// Feeds "Efektifitas Armada" poin 4 (Utility Effectiveness) in
// route-validation-dialog.tsx — confirmed with user 2026-09-18 to be a
// WHOLE-DAY figure for this armada (every Jadwal + activity on the business
// date), not just the single route the dialog happens to be showing.
// Window is the 07:00-07:00 WIB "Kerja shift" day (same as the 3-shift
// system used elsewhere), NOT the 14:00 WIB Periode Pengiriman boundary —
// see getArmadaUtilisasiPeriode below for the periode-scoped variant (poin
// 5), which needs its WO explicitly split at 14:00 since deliveries
// routinely straddle that boundary; a Jadwal crossing 07:00 is rare enough
// that WO here is left unclipped, as before.
//
// WO (Waktu Operasional) sums JamMulaiMuat -> DashboardVehicleCheck's
// "DATANG" scan (same source getJamKembaliAktualMap uses) across every
// Jadwal this armada ran that day; a Jadwal missing either timestamp
// (still in progress, or never checked back in) contributes 0, same
// "not yet computable" treatment the rest of this panel already uses for
// incomplete data rather than guessing.
export async function getArmadaUtilisasiHarian(armadaId: number, businessDate: string): Promise<ArmadaUtilisasiHarian> {
  const pool = await getPool();

  const [woResult, activityResult, boundsResult] = await Promise.all([
    pool
      .request()
      .input("armadaId", sql.Int, armadaId)
      .input("businessDate", sql.Date, businessDate).query(`
        SELECT ISNULL(SUM(DATEDIFF(MINUTE, j.JamMulaiMuat, vc.CheckedAt)), 0) AS TotalMenit
        FROM DashboardPengirimanJadwal j
        JOIN ${SUMBER_TIBA_SQL} vc ON vc.JadwalID = j.JadwalID
        WHERE j.IsDeleted = 0 AND j.ArmadaID = @armadaId AND j.JamMulaiMuat IS NOT NULL
          AND j.JamJadwal >= DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
          AND j.JamJadwal < DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME))
      `),
    pool
      .request()
      .input("armadaId", sql.Int, armadaId)
      .input("businessDate", sql.Date, businessDate).query(`
        SELECT ActivityType,
          SUM(DATEDIFF(MINUTE,
            CASE WHEN StartTime < DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
                 THEN DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME))) ELSE StartTime END,
            CASE WHEN EndTime > DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME))
                 THEN DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME)) ELSE EndTime END
          )) AS TotalMenit
        FROM DashboardArmadaActivity
        WHERE IsDeleted = 0 AND ArmadaID = @armadaId
          AND StartTime < DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME))
          AND EndTime > DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
        GROUP BY ActivityType
      `),
    // Jendela BERSAMA (lintas semua armada, bukan hanya @armadaId) -- sama
    // dengan rentang yang tampak di Papan Pengiriman hari itu, dipakai
    // sebagai total jendela "jam operasional papan" untuk Idle di
    // reduceUtilisasi. Diperbaiki 2026-09-23: sebelumnya jendela ini
    // dihitung per-armada sendiri, yang kolaps jadi nol lebar (Idle selalu
    // 0) kalau armada itu cuma punya 1 Jadwal hari itu.
    pool.request().input("businessDate", sql.Date, businessDate).query(`
      SELECT MIN(EventStart) AS MinStart, MAX(EventEnd) AS MaxEnd
      FROM (
        SELECT j.JamMulaiMuat AS EventStart, vc.CheckedAt AS EventEnd
        FROM DashboardPengirimanJadwal j
        JOIN ${SUMBER_TIBA_SQL} vc ON vc.JadwalID = j.JadwalID
        WHERE j.IsDeleted = 0 AND j.JamMulaiMuat IS NOT NULL
          AND j.JamJadwal >= DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
          AND j.JamJadwal < DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME))
        UNION ALL
        SELECT
          CASE WHEN StartTime < DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
               THEN DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME))) ELSE StartTime END,
          CASE WHEN EndTime > DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME))
               THEN DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME)) ELSE EndTime END
        FROM DashboardArmadaActivity
        WHERE IsDeleted = 0
          AND StartTime < DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME))
          AND EndTime > DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
      ) t
    `),
  ]);

  return reduceUtilisasi(
    woResult.recordset[0] as UtilisasiTotalRow,
    activityResult.recordset as UtilisasiActivityTotalRow[],
    boundsResult.recordset[0] as WindowBoundsRow
  );
}

// Feeds "Efektifitas Armada" poin 5 (Utility Effectiveness Per Periode),
// added 2026-09-23 — same WO/Idle/Breakdown formula as poin 4, but windowed
// to the 14:00 WIB "Periode Pengiriman" that this route's `businessDate`
// belongs to (the same periode boundary Papan Pengiriman already groups
// delivery cards by), instead of the 07:00-07:00 Kerja-shift day.
//
// Unlike getArmadaUtilisasiHarian, WO here IS explicitly clipped/split at
// the periode boundary: a Jadwal that departs before 14:00 and arrives
// after it (e.g. berangkat 13:00, selesai 15:00) contributes only the
// portion before 14:00:00 to THIS periode (13:00-14:00 -> 60 menit); the
// remainder (14:00-15:00) belongs to the NEXT periode and is picked up when
// this function is called with that later businessDate instead — it is
// never double-counted within a single call.
export async function getArmadaUtilisasiPeriode(armadaId: number, businessDate: string): Promise<ArmadaUtilisasiHarian> {
  const pool = await getPool();

  const [woResult, activityResult, boundsResult] = await Promise.all([
    pool
      .request()
      .input("armadaId", sql.Int, armadaId)
      .input("businessDate", sql.Date, businessDate).query(`
        SELECT ISNULL(SUM(DATEDIFF(MINUTE, ClippedStart, ClippedEnd)), 0) AS TotalMenit
        FROM (
          SELECT
            CASE WHEN j.JamMulaiMuat < DATEADD(HOUR, 14, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
                 THEN DATEADD(HOUR, 14, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME))) ELSE j.JamMulaiMuat END AS ClippedStart,
            CASE WHEN vc.CheckedAt > DATEADD(HOUR, 14, CAST(@businessDate AS DATETIME))
                 THEN DATEADD(HOUR, 14, CAST(@businessDate AS DATETIME)) ELSE vc.CheckedAt END AS ClippedEnd
          FROM DashboardPengirimanJadwal j
          JOIN ${SUMBER_TIBA_SQL} vc ON vc.JadwalID = j.JadwalID
          WHERE j.IsDeleted = 0 AND j.ArmadaID = @armadaId AND j.JamMulaiMuat IS NOT NULL
            AND j.JamMulaiMuat < DATEADD(HOUR, 14, CAST(@businessDate AS DATETIME))
            AND vc.CheckedAt > DATEADD(HOUR, 14, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
        ) t
      `),
    pool
      .request()
      .input("armadaId", sql.Int, armadaId)
      .input("businessDate", sql.Date, businessDate).query(`
        SELECT ActivityType,
          SUM(DATEDIFF(MINUTE, ClippedStart, ClippedEnd)) AS TotalMenit
        FROM (
          SELECT ActivityType,
            CASE WHEN StartTime < DATEADD(HOUR, 14, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
                 THEN DATEADD(HOUR, 14, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME))) ELSE StartTime END AS ClippedStart,
            CASE WHEN EndTime > DATEADD(HOUR, 14, CAST(@businessDate AS DATETIME))
                 THEN DATEADD(HOUR, 14, CAST(@businessDate AS DATETIME)) ELSE EndTime END AS ClippedEnd
          FROM DashboardArmadaActivity
          WHERE IsDeleted = 0 AND ArmadaID = @armadaId
            AND StartTime < DATEADD(HOUR, 14, CAST(@businessDate AS DATETIME))
            AND EndTime > DATEADD(HOUR, 14, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
        ) t
        GROUP BY ActivityType
      `),
    // Jendela BERSAMA lintas semua armada (14:00 WIB Periode Pengiriman) --
    // sama seperti getArmadaUtilisasiHarian di atas, lihat komentarnya.
    pool.request().input("businessDate", sql.Date, businessDate).query(`
      SELECT MIN(EventStart) AS MinStart, MAX(EventEnd) AS MaxEnd
      FROM (
        SELECT
          CASE WHEN j.JamMulaiMuat < DATEADD(HOUR, 14, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
               THEN DATEADD(HOUR, 14, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME))) ELSE j.JamMulaiMuat END AS EventStart,
          CASE WHEN vc.CheckedAt > DATEADD(HOUR, 14, CAST(@businessDate AS DATETIME))
               THEN DATEADD(HOUR, 14, CAST(@businessDate AS DATETIME)) ELSE vc.CheckedAt END AS EventEnd
        FROM DashboardPengirimanJadwal j
        JOIN ${SUMBER_TIBA_SQL} vc ON vc.JadwalID = j.JadwalID
        WHERE j.IsDeleted = 0 AND j.JamMulaiMuat IS NOT NULL
          AND j.JamMulaiMuat < DATEADD(HOUR, 14, CAST(@businessDate AS DATETIME))
          AND vc.CheckedAt > DATEADD(HOUR, 14, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
        UNION ALL
        SELECT
          CASE WHEN StartTime < DATEADD(HOUR, 14, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
               THEN DATEADD(HOUR, 14, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME))) ELSE StartTime END,
          CASE WHEN EndTime > DATEADD(HOUR, 14, CAST(@businessDate AS DATETIME))
               THEN DATEADD(HOUR, 14, CAST(@businessDate AS DATETIME)) ELSE EndTime END
        FROM DashboardArmadaActivity
        WHERE IsDeleted = 0
          AND StartTime < DATEADD(HOUR, 14, CAST(@businessDate AS DATETIME))
          AND EndTime > DATEADD(HOUR, 14, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
      ) t
    `),
  ]);

  return reduceUtilisasi(
    woResult.recordset[0] as UtilisasiTotalRow,
    activityResult.recordset as UtilisasiActivityTotalRow[],
    boundsResult.recordset[0] as WindowBoundsRow
  );
}

// Feeds route-validation-dialog.tsx's "Cek Berangkat"/"Cek Datang" placeholder
// text (added 2026-09-23, per user): a check still missing shows "Menunggu
// Inspeksi" while it could still happen, or "Tidak dilaksanakan" once it no
// longer can — defined as this armada having already started loading
// (JamMulaiMuat set) its chronologically NEXT Jadwal, at which point the
// window to record a missed Cek Berangkat/Datang for THIS Jadwal is closed.
// Joins on ArmadaID (not a businessDate window) since the next Jadwal can
// fall on a later calendar day.
export async function getArmadaNextJadwalStarted(currentJadwalId: number): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("currentJadwalId", sql.Int, currentJadwalId).query(`
      SELECT TOP 1 next.JamMulaiMuat
      FROM DashboardPengirimanJadwal cur
      JOIN DashboardPengirimanJadwal next
        ON next.ArmadaID = cur.ArmadaID AND next.IsDeleted = 0 AND next.JadwalID <> cur.JadwalID
        AND next.JamJadwal > cur.JamJadwal
      WHERE cur.JadwalID = @currentJadwalId AND cur.IsDeleted = 0
      ORDER BY next.JamJadwal ASC
    `);

  const row = result.recordset[0] as { JamMulaiMuat: Date | null } | undefined;
  return row?.JamMulaiMuat != null;
}

// Operational status for the GPS Kendaraan tab's map tooltip (delivery/
// vehicle-gps-panel.tsx) — a coarser, driver-facing read of "what is this
// truck doing right now" than the board's own segment labels, using the
// exact vocabulary requested for that tooltip.
export type ArmadaOperationalStatus =
  | { kind: "diam" }
  | { kind: "proses_muat" }
  | { kind: "menunggu_keberangkatan" }
  | { kind: "dalam_pengiriman"; mitraTujuan: string | null }
  | { kind: "perjalanan_kembali" }
  | { kind: "tiba" }
  | { kind: "maintenance"; label: string };

// Deliberately its own lightweight query set rather than reusing
// getPengirimanBoard() — that function also computes OSRM routes and
// farthest-stop lookups for the whole day's board, which this tooltip (and
// its ~45s poll refresh, see vehicle-gps-panel.tsx) doesn't need and
// shouldn't pay for repeatedly.
export async function getArmadaOperationalStatuses(
  armadaIds: number[],
  businessDate: string
): Promise<Map<number, ArmadaOperationalStatus>> {
  const statuses = new Map<number, ArmadaOperationalStatus>();
  if (armadaIds.length === 0) return statuses;

  const pool = await getPool();

  const armadaRequest = pool.request();
  const armadaPlaceholders = armadaIds.map((id, i) => {
    armadaRequest.input(`aid${i}`, sql.Int, id);
    return `@aid${i}`;
  });
  const jadwalRequest = pool.request();
  const jadwalPlaceholders = armadaIds.map((id, i) => {
    jadwalRequest.input(`jaid${i}`, sql.Int, id);
    return `@jaid${i}`;
  });
  jadwalRequest.input("businessDate", sql.Date, businessDate);

  const [armadaResult, jadwalResult, activities] = await Promise.all([
    armadaRequest.query(
      `SELECT ArmadaID, Status FROM DashboardArmada WHERE ArmadaID IN (${armadaPlaceholders.join(",")}) AND IsDeleted = 0`
    ),
    jadwalRequest.query(`
      SELECT JadwalID, ArmadaID, Status, CreatedDate, JamMulaiMuat, JamSelesaiMuat, JamAktualBerangkat
      FROM DashboardPengirimanJadwal
      WHERE IsDeleted = 0
        AND ArmadaID IN (${jadwalPlaceholders.join(",")})
        -- Same 14:00 WIB rollover window as getPengirimanBoard's own businessDate filter.
        AND JamJadwal >= DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
        AND JamJadwal < DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME))
    `),
    getArmadaActivities(businessDate),
  ]);

  const armadaStatusById = new Map(
    (armadaResult.recordset as { ArmadaID: number; Status: ArmadaStatus }[]).map((r) => [r.ArmadaID, r.Status])
  );
  const jadwalRows = jadwalResult.recordset as {
    JadwalID: number;
    ArmadaID: number;
    Status: JadwalStatus;
    CreatedDate: Date;
    JamMulaiMuat: Date | null;
    JamSelesaiMuat: Date | null;
    JamAktualBerangkat: Date | null;
  }[];
  const jamKembaliMap = await getJamKembaliAktualMap(jadwalRows.map((j) => j.JadwalID));

  const now = new Date();
  // Armada whose stop-completion state still needs a lookup (departed, not
  // yet returned) — collected here and resolved in one parallel batch below
  // instead of one sequential getDriverJadwalStops() call per armada, so
  // this function's total latency doesn't scale linearly with how many
  // vehicles are currently out on delivery.
  const pendingStopLookup: { armadaId: number; jadwalId: number }[] = [];

  for (const armadaId of armadaIds) {
    const armadaStatus = armadaStatusById.get(armadaId);
    if (armadaStatus && armadaStatus !== "Baik") {
      statuses.set(armadaId, { kind: "maintenance", label: armadaStatus });
      continue;
    }
    const activity = activities.find(
      (a) => a.ArmadaID === armadaId && new Date(a.StartTime) <= now && now <= new Date(a.EndTime)
    );
    if (activity) {
      statuses.set(armadaId, { kind: "maintenance", label: ARMADA_ACTIVITY_LABEL[activity.ActivityType] });
      continue;
    }

    const jadwalForArmada = jadwalRows.filter((j) => j.ArmadaID === armadaId);
    const active =
      jadwalForArmada.find((j) => j.Status === "Terbit" && jamKembaliMap.get(j.JadwalID) == null) ??
      [...jadwalForArmada.filter((j) => j.Status === "Draft")].sort(
        (a, b) => b.CreatedDate.getTime() - a.CreatedDate.getTime()
      )[0] ??
      null;

    if (!active) {
      statuses.set(armadaId, { kind: "diam" });
      continue;
    }
    if (active.Status === "Draft") {
      statuses.set(armadaId, active.JamMulaiMuat ? { kind: "proses_muat" } : { kind: "diam" });
      continue;
    }
    if (!active.JamAktualBerangkat) {
      statuses.set(armadaId, { kind: "menunggu_keberangkatan" });
      continue;
    }
    if (jamKembaliMap.get(active.JadwalID)) {
      statuses.set(armadaId, { kind: "tiba" });
      continue;
    }

    pendingStopLookup.push({ armadaId, jadwalId: active.JadwalID });
  }

  await Promise.all(
    pendingStopLookup.map(async ({ armadaId, jadwalId }) => {
      const stops = await getDriverJadwalStops(jadwalId, { tanpaCadangan: true });
      const nextStop = stops.find((s) => s.JamSelesai == null);
      statuses.set(
        armadaId,
        nextStop ? { kind: "dalam_pengiriman", mitraTujuan: nextStop.CustomerName } : { kind: "perjalanan_kembali" }
      );
    })
  );

  return statuses;
}

// Rute rencana yang sedang ditugaskan ke satu armada — untuk peta GPS
// Kendaraan, supaya jejak GPS aktual bisa dibandingkan dengan jalur yang
// seharusnya. "Aktif" = Jadwal Terbit hari bisnis ini yang belum kembali
// (sama dengan pilihan getArmadaOperationalStatuses); bila ada beberapa,
// yang sudah berangkat didahulukan, lalu yang JamJadwal-nya paling awal.
// Urutan stop = Urutan yang ditetapkan (sama dengan Validasi Rute), bukan
// UrutanOverride sopir. Stop tanpa titik dilewati dari rute tapi tetap
// dilaporkan (tanpaTitik) agar celahnya terlihat.
export interface StopRuteArmada {
  urutan: number;
  nama: string;
  latitude: number;
  longitude: number;
  selesai: boolean;
}

export interface RuteAktifArmada {
  jadwalId: number;
  sudahBerangkat: boolean;
  // ISO (UTC sebenarnya) — awal jejak aktual GPS yang dibandingkan ke rute.
  jamBerangkat: string | null;
  pabrik: { latitude: number; longitude: number };
  stops: StopRuteArmada[];
  tanpaTitik: number;
  // [lat, lng] siap untuk Leaflet; null bila OSRM gagal.
  geometri: [number, number][] | null;
  jarakKm: number | null;
}

export async function getRuteAktifArmada(armadaId: number, businessDate: string): Promise<RuteAktifArmada | null> {
  const pool = await getPool();
  const jadwalResult = await pool
    .request()
    .input("armadaId", sql.Int, armadaId)
    .input("businessDate", sql.Date, businessDate).query(`
      SELECT JadwalID, JamJadwal, JamAktualBerangkat
      FROM DashboardPengirimanJadwal
      WHERE IsDeleted = 0 AND ArmadaID = @armadaId AND Status = 'Terbit'
        -- Jendela rollover 14:00 WIB yang sama dengan getArmadaOperationalStatuses.
        AND JamJadwal >= DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@businessDate AS DATETIME)))
        AND JamJadwal < DATEADD(HOUR, 7, CAST(@businessDate AS DATETIME))
      ORDER BY JamJadwal ASC
    `);
  const jadwalRows = jadwalResult.recordset as { JadwalID: number; JamJadwal: Date; JamAktualBerangkat: Date | null }[];
  if (jadwalRows.length === 0) return null;
  const jamKembali = await getJamKembaliAktualMap(jadwalRows.map((j) => j.JadwalID));
  const belumKembali = jadwalRows.filter((j) => jamKembali.get(j.JadwalID) == null);
  const aktif = belumKembali.find((j) => j.JamAktualBerangkat != null) ?? belumKembali[0];
  if (!aktif) return null;

  const [stopRows, pabrik] = await Promise.all([
    getDriverJadwalStops(aktif.JadwalID, { tanpaCadangan: true }),
    getPabrikLocation(),
  ]);
  const urut = [...stopRows].sort((a, b) => a.Urutan - b.Urutan);
  const stops: StopRuteArmada[] = [];
  let tanpaTitik = 0;
  urut.forEach((s, i) => {
    if (s.Latitude == null || s.Longitude == null) {
      tanpaTitik++;
      return;
    }
    stops.push({
      urutan: i + 1,
      nama: s.CustomerName,
      latitude: Number(s.Latitude),
      longitude: Number(s.Longitude),
      selesai: s.JamSelesai != null,
    });
  });

  let geometri: [number, number][] | null = null;
  let jarakKm: number | null = null;
  if (stops.length > 0) {
    try {
      const pabrikTitik = { lat: pabrik.latitude, lng: pabrik.longitude };
      const rute = await getMultiPointRoute([
        pabrikTitik,
        ...stops.map((s) => ({ lat: s.latitude, lng: s.longitude })),
        pabrikTitik,
      ]);
      geometri = rute.geometry.map(([lng, lat]) => [lat, lng]);
      jarakKm = rute.distanceKm;
    } catch (err) {
      console.warn("[rute-aktif-armada] OSRM gagal:", err instanceof Error ? err.message : err);
    }
  }

  return {
    jadwalId: aktif.JadwalID,
    sudahBerangkat: aktif.JamAktualBerangkat != null,
    jamBerangkat: aktif.JamAktualBerangkat ? new Date(aktif.JamAktualBerangkat).toISOString() : null,
    pabrik: { latitude: pabrik.latitude, longitude: pabrik.longitude },
    stops,
    tanpaTitik,
    geometri,
    jarakKm,
  };
}
