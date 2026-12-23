import { getPool, sql } from "@/lib/db";
import { getBusinessDate, getBusinessDateISO, getBusinessDateWithRollover, monthBoundary } from "@/lib/business-date";
import { pemilikDalamRentang, pemilikPadaTanggal, type KepemilikanBerwaktu } from "@/lib/alih-mitra";
import { getMarketingUsers, getMarketingWilayahAssignments, resolveMitraOverrideSources } from "@/lib/queries/marketing-wilayah";
import { resolveAllMitraOwnership, resolveHybridOwner } from "@/lib/queries/marketing-ownership";

// One (Marketing, Wilayah, Kecamatan) bucket — kept unaggregated (not
// collapsed straight to one row per Marketing) so the panel can filter by
// Wilayah/Kecamatan and re-aggregate client-side without another round trip.
export interface MarketingScopeCell {
  MarketingUserID: string;
  MarketingNama: string;
  Wilayah: string;
  Kecamatan: string | null;
  // Sum of Capacity across mitra in this (Wilayah, Kecamatan) bucket — same
  // aggregation WilayahDeliveryPanel already does per Wilayah.
  TargetHarian: number;
  // Kapasitas x jumlah hari mitra itu benar-benar dipegang Marketing ini
  // dalam periode (mitra yang dialihkan di tengah bulan dibagi per hari).
  TargetPeriode: number;
  DailyQty: number[];
}

// One mitra resolved into a Marketing's Wilayah/Kecamatan coverage — the
// full roster behind the "seluruh mitra di wilayah tanggung jawab" collapse
// in Kinerja Marketing, distinct from the small curated "mitra prioritas"
// list (DashboardMarketingMitra overrides).
export interface MarketingScopeAllMitra {
  BusinessPartnerID: string;
  Name: string;
  Wilayah: string;
  Kecamatan: string | null;
  Capacity: number | null;
  JoinDate: string | null;
  PriceLevel: number | null;
  // Whether this mitra is currently within its 30-day NOO window (see
  // resolveHybridOwner in marketing-ownership.ts) as of the moment this
  // data was fetched — replaces the old JoinDate-in-current-month check
  // client components used to do themselves. Confirmed with user
  // 2026-09-24: a mitra still NOO stays attributed to whoever registered
  // it even outside its own Wilayah/Kecamatan coverage; once Existing it
  // follows live Wilayah/Kecamatan instead.
  IsCurrentlyNoo: boolean;
  // Shown separately in the roster as "Mitra Prioritas", same admin-set
  // DashboardMarketingMitra override desktop already curates.
  IsPriorityOverride: boolean;
  // Indeks hari [HariMulai, HariSelesai) dalam periode saat mitra ini
  // dipegang Marketing pemilik roster. Penuh kecuali pada bulan alih mitra.
  HariMulai: number;
  HariSelesai: number;
}

export interface MarketingPerformanceData {
  periodDays: number;
  rangeStartISO: string;
  todayISO: string;
  cells: MarketingScopeCell[];
  // Daily qty per BusinessPartnerID, for every mitra resolved into ANY
  // Marketing's scope (priority-override or plain Wilayah/Kecamatan match)
  // — covers both the "mitra prioritas" and "seluruh mitra" collapses in
  // Kinerja Marketing. A Wilayah can have hundreds of mitra (e.g. Ponorogo,
  // ~290 live) — still just one extra in-memory pass over the same
  // already-fetched dailyResult/mitraResult rows below, not a new query.
  mitraDailyQty: Record<string, number[]>;
  // Full mitra roster per Marketing (by UserID), for the "seluruh mitra"
  // collapse — sorted by highest Capacity first at the call site, same as
  // mitraPrioritas.
  allMitraByMarketing: Record<string, MarketingScopeAllMitra[]>;
  // Per-day "did this Marketing fill in at least one mitra's visit log that
  // date" — backs the green-dot indicator on their aggregate row in Kinerja
  // Marketing. Same periodDays-length array shape as DailyQty.
  visitLogFilledByMarketing: Record<string, boolean[]>;
  // Per-mitra, per-hari status kunjungan TERVERIFIKASI (GPS+foto) — independen
  // dari visitLogFilledByMarketing di atas (itu per-Marketing aggregate untuk
  // dot hijau di baris Marketing; ini per-(mitra,tanggal) untuk ikon centang
  // di MitraDayCell/DayBox). Index sama persis dengan mitraDailyQty.
  mitraTerverifikasiByDay: Record<string, boolean[]>;
}

// Kantong here counts a 5KG bag as half a kantong — same KANTONG_QTY_EXPR
// convention as mitra-do.ts, required so DailyQty stays directly comparable
// to TargetHarian (aggregated from BusinessPartner.Capacity, itself defined
// in this same halved unit).
const KANTONG_QTY_EXPR = `SUM(CASE WHEN dod.Name LIKE '%5 KG%' THEN dod.Delivered / 2.0 ELSE dod.Delivered END)`;

// Kinerja Marketing's own rollover cutoff — deliberately 13:00 WIB, not the
// app-wide ROLLOVER_HOUR (14:00) used by Papan Pengiriman. Standing
// business rule (explicit request): the panel's visible range must never
// lag behind "today" WIB, and once it's past 13:00 WIB it must already
// include "tomorrow" too — every render recomputes this off the current
// instant, so it keeps holding as days pass rather than needing a manual
// periodDays bump.
const KINERJA_MARKETING_ROLLOVER_HOUR = 13;

// Per-Marketing counterpart to getMitraDOMonthly() — instead of one row per
// mitra, buckets every mitra resolved (via DashboardMarketingWilayah) to a
// Marketing's Wilayah/Kecamatan scope. The period is always "this calendar
// month, from the 1st through today" (see rangeStart/rangeEnd below) — no
// longer admin-configurable (the old getMarketingPeriodSetting()-backed
// "Atur Periode" control let the range drift arbitrarily, once observed
// stretching data all the way into September while August was still the
// current month; confirmed with the user 2026-08-20 that the range must
// never reach past today in the current month).
//
// Only Marketing with at least one Wilayah/Kecamatan assignment are
// included — one with no scope has no mitra to attribute deliveries to, so
// showing them would just be a confusing all-zero row.
export async function getMarketingPerformance(): Promise<MarketingPerformanceData> {
  const [assignments, marketingUsers] = await Promise.all([getMarketingWilayahAssignments(), getMarketingUsers()]);
  // Single shared source for the crossWilayah/prioritas merge (and the
  // per-source breakdown Task 3's IsCrossWilayahProposal/IsPriorityOverride
  // flags need below) — see resolveMitraOverrideSources() in
  // marketing-wilayah.ts.
  const { prioritasOverrides } = await resolveMitraOverrideSources(assignments);
  const ownerships = await resolveAllMitraOwnership();
  const ownershipByMitra = new Map(ownerships.map((o) => [o.businessPartnerId, o]));
  const today = getBusinessDate();

  const pool = await getPool();
  // Always the 1st of the current WIB business month, self-correcting as
  // months pass.
  const rangeStart = monthBoundary(getBusinessDate());
  const todayISO = getBusinessDateISO();

  // Exclusive upper bound: today, one day later — per the 13:00 WIB
  // rollover above, one more day past that once it's past 13:00 WIB. Never
  // extends any further (no more admin-configurable minimum length here).
  const rolloverLastVisibleDay = getBusinessDateWithRollover(KINERJA_MARKETING_ROLLOVER_HOUR);
  const rangeEnd = new Date(rolloverLastVisibleDay.getTime() + 86400000);
  const periodDays = Math.round((rangeEnd.getTime() - rangeStart.getTime()) / 86400000);

  // Grouped per-mitra (not just per Wilayah/Kecamatan) so a mitra with a
  // priority override (resolveResponsibleMarketing) can be pulled into its
  // overriding Marketing's bucket individually, without dragging the rest of
  // its Wilayah/Kecamatan along with it.
  const [dailyResult, mitraResult, visitLogResult] = await Promise.all([
    pool
      .request()
      .input("rangeStart", sql.Date, rangeStart)
      .input("rangeEnd", sql.Date, rangeEnd)
      .query(`
        SELECT
            bp.BusinessPartnerID,
            ISNULL(NULLIF(LTRIM(RTRIM(bp.NPWPName)), ''), 'Tidak Diketahui') AS Wilayah,
            bp.NPWPAddress AS Kecamatan,
            CAST(do_.TransDate AS DATE) AS TransDate,
            ${KANTONG_QTY_EXPR} AS QtyKantong
        FROM DeliveryOrder do_
        JOIN DeliveryOrderDetail dod ON dod.DeliveryOrderID = do_.DeliveryOrderID
        JOIN BusinessPartner bp ON bp.BusinessPartnerID = do_.BusinessPartnerID
        WHERE do_.IsDeleted = 0
          AND do_.TransDate >= @rangeStart AND do_.TransDate < @rangeEnd
        GROUP BY bp.BusinessPartnerID, bp.NPWPName, bp.NPWPAddress, CAST(do_.TransDate AS DATE)
      `),
    pool.request().query(`
      SELECT
          BusinessPartnerID,
          Name,
          ISNULL(NULLIF(LTRIM(RTRIM(NPWPName)), ''), 'Tidak Diketahui') AS Wilayah,
          NPWPAddress AS Kecamatan,
          Capacity,
          JoinDate,
          PriceLevel
      FROM BusinessPartner
      WHERE ISNULL(IsDeleted, 0) = 0
    `),
    // "Filled" (for the per-Marketing dot) means a real, non-blank
    // HasilKunjungan — saveMarketingVisitLog upserts a row even when the
    // textarea was left empty (trimmed to null), so a row's mere existence
    // isn't enough; see its own comment. A VERIFIED row (IsTerverifikasi=1)
    // must never be excluded by this WHERE regardless of HasilKunjungan's
    // blankness though — otherwise a desktop/telemarketing user later
    // blanking the text via the old manual-text jalur (saveMarketingVisitLog,
    // which never touches IsTerverifikasi/photos/GPS) makes the checkmark
    // disappear here even though the verification is still sitting untouched
    // in the DB (final-review Finding 1). ISNULL(...) makes the blank-check
    // NULL-safe: LTRIM(RTRIM(NULL)) <> '' is NULL/falsy in SQL Server, which
    // would otherwise ALSO wrongly exclude a verified row whose
    // HasilKunjungan happens to be NULL rather than ''. HasilKunjungan itself
    // is now selected too, so the loop below can still gate the dot signal
    // purely on text (see mitraTerverifikasiByDay comment).
    pool
      .request()
      .input("rangeStart", sql.Date, rangeStart)
      .input("rangeEnd", sql.Date, rangeEnd)
      .query(`
        SELECT DISTINCT BusinessPartnerID, LogDate, HasilKunjungan, IsTerverifikasi
        FROM DashboardMarketingVisitLog
        WHERE LogDate >= @rangeStart AND LogDate < @rangeEnd
          AND (LTRIM(RTRIM(ISNULL(HasilKunjungan, ''))) <> '' OR IsTerverifikasi = 1)
      `),
  ]);

  const marketingByName = new Map(marketingUsers.map((u) => [u.Nama, u]));
  const akunIdToNama = new Map(marketingUsers.map((u) => [u.UserID, u.Nama]));
  const cellKey = (marketingUserId: string, wilayah: string, kecamatan: string | null) =>
    `${marketingUserId}|${wilayah}|${kecamatan ?? ""}`;
  const cells = new Map<string, MarketingScopeCell>();

  const marketingById = new Map(marketingUsers.map((u) => [u.UserID, u]));

  // Pemilik mitra SEKARANG + riwayat alihnya; angka per tanggal diturunkan
  // dari sini lewat lib/alih-mitra.ts.
  function resolvePemilik(businessPartnerId: string, wilayah: string, kecamatan: string | null) {
    const resolved = resolveHybridOwner(
      businessPartnerId,
      wilayah,
      kecamatan,
      assignments,
      prioritasOverrides,
      ownershipByMitra,
      akunIdToNama,
      today
    );
    if (!resolved.marketingNama) return null;
    const user = marketingByName.get(resolved.marketingNama);
    if (!user) return null;
    return {
      kepemilikan: { ownerAkunId: user.UserID, pemilikLama: ownershipByMitra.get(businessPartnerId)?.pemilikLama },
      isCurrentlyNoo: resolved.isCurrentlyNoo,
    };
  }

  function getCell(marketingUserId: string, wilayah: string, kecamatan: string | null): MarketingScopeCell | null {
    const user = marketingById.get(marketingUserId);
    if (!user) return null; // pemilik lama yang sudah nonaktif tidak punya baris
    const key = cellKey(user.UserID, wilayah, kecamatan);
    let cell = cells.get(key);
    if (!cell) {
      cell = {
        MarketingUserID: user.UserID,
        MarketingNama: user.Nama,
        Wilayah: wilayah,
        Kecamatan: kecamatan,
        TargetHarian: 0,
        TargetPeriode: 0,
        DailyQty: new Array(periodDays).fill(0),
      };
      cells.set(key, cell);
    }
    return cell;
  }

  // Full roster per Marketing, for the "seluruh mitra" collapse — built
  // alongside TargetHarian in the same pass since both need the same
  // per-mitra Marketing resolution.
  const allMitraByMarketing = new Map<string, MarketingScopeAllMitra[]>();
  const kepemilikanByMitra = new Map<string, KepemilikanBerwaktu>();

  for (const r of mitraResult.recordset as {
    BusinessPartnerID: string;
    Name: string;
    Wilayah: string;
    Kecamatan: string | null;
    Capacity: number | null;
    JoinDate: string | null;
    PriceLevel: number | null;
  }[]) {
    const resolved = resolvePemilik(r.BusinessPartnerID, r.Wilayah, r.Kecamatan);
    if (!resolved) continue;
    const { kepemilikan, isCurrentlyNoo } = resolved;
    kepemilikanByMitra.set(r.BusinessPartnerID, kepemilikan);
    let hariMulai = 0;
    for (const { akunId, hari } of pemilikDalamRentang(kepemilikan, rangeStart, rangeEnd)) {
      const hariSelesai = hariMulai + hari;
      const cell = getCell(akunId, r.Wilayah, r.Kecamatan);
      if (cell) {
        if (r.Capacity) {
          cell.TargetHarian += r.Capacity;
          cell.TargetPeriode += r.Capacity * hari;
        }
        const roster = allMitraByMarketing.get(akunId) ?? [];
        roster.push({
          BusinessPartnerID: r.BusinessPartnerID,
          Name: r.Name,
          Wilayah: r.Wilayah,
          Kecamatan: r.Kecamatan,
          Capacity: r.Capacity,
          JoinDate: r.JoinDate,
          PriceLevel: r.PriceLevel,
          IsCurrentlyNoo: isCurrentlyNoo,
          IsPriorityOverride: akunId === kepemilikan.ownerAkunId && prioritasOverrides.has(r.BusinessPartnerID),
          HariMulai: hariMulai,
          HariSelesai: hariSelesai,
        });
        allMitraByMarketing.set(akunId, roster);
      }
      hariMulai = hariSelesai;
    }
  }

  // Per-mitra daily breakdown for every mitra resolved into any Marketing's
  // scope — covers both the "mitra prioritas" collapse (priority overrides)
  // and the "seluruh mitra" collapse (every other resolved mitra). Reuses
  // dailyResult (already fetched for the cell aggregation above) rather than
  // a second query.
  const mitraDailyQty: Record<string, number[]> = {};
  for (const id of kepemilikanByMitra.keys()) mitraDailyQty[id] = new Array(periodDays).fill(0);

  for (const r of dailyResult.recordset as {
    BusinessPartnerID: string;
    Wilayah: string;
    Kecamatan: string | null;
    TransDate: string;
    QtyKantong: number;
  }[]) {
    const resolved = resolvePemilik(r.BusinessPartnerID, r.Wilayah, r.Kecamatan);
    if (!resolved) continue;
    const dayIndex = Math.round((new Date(r.TransDate).getTime() - rangeStart.getTime()) / 86400000);
    if (dayIndex < 0 || dayIndex >= periodDays) continue;
    const cell = getCell(pemilikPadaTanggal(resolved.kepemilikan, new Date(r.TransDate)), r.Wilayah, r.Kecamatan);
    if (cell) cell.DailyQty[dayIndex] += r.QtyKantong;
    if (mitraDailyQty[r.BusinessPartnerID]) mitraDailyQty[r.BusinessPartnerID][dayIndex] += r.QtyKantong;
  }

  // Same kepemilikanByMitra map the daily-qty pass above already
  // built — one extra in-memory bucketing pass over a small result set
  // (distinct BusinessPartnerID+LogDate pairs only), not a second
  // per-mitra resolution.
  const visitLogFilledByMarketing: Record<string, boolean[]> = {};
  const mitraTerverifikasiByDay: Record<string, boolean[]> = {};
  for (const userId of allMitraByMarketing.keys()) {
    visitLogFilledByMarketing[userId] = new Array(periodDays).fill(false);
  }
  for (const id of kepemilikanByMitra.keys()) mitraTerverifikasiByDay[id] = new Array(periodDays).fill(false);

  for (const r of visitLogResult.recordset as {
    BusinessPartnerID: string;
    LogDate: string;
    HasilKunjungan: string | null;
    IsTerverifikasi: boolean;
  }[]) {
    const kepemilikan = kepemilikanByMitra.get(r.BusinessPartnerID);
    if (!kepemilikan) continue;
    const marketingUserId = pemilikPadaTanggal(kepemilikan, new Date(r.LogDate));
    const dayIndex = Math.round((new Date(r.LogDate).getTime() - rangeStart.getTime()) / 86400000);
    if (dayIndex < 0 || dayIndex >= periodDays) continue;
    // Dot signal stays purely text-gated (a distinct "has a note" signal,
    // not "verified") — WHERE above now also lets verified-but-blank rows
    // through, so that gate has to be re-applied here in JS instead.
    const hasText = r.HasilKunjungan != null && r.HasilKunjungan.trim() !== "";
    if (hasText && visitLogFilledByMarketing[marketingUserId]) visitLogFilledByMarketing[marketingUserId][dayIndex] = true;
    if (r.IsTerverifikasi) mitraTerverifikasiByDay[r.BusinessPartnerID][dayIndex] = true;
  }

  return {
    periodDays,
    rangeStartISO: rangeStart.toISOString().slice(0, 10),
    todayISO,
    cells: [...cells.values()],
    mitraDailyQty,
    allMitraByMarketing: Object.fromEntries(allMitraByMarketing),
    visitLogFilledByMarketing,
    mitraTerverifikasiByDay,
  };
}
