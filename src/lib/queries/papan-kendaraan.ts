// Papan per Kendaraan di Pemesanan (spec 2026-11-30 "C") — data papan +
// edit langsung (pindah pesanan, ubah qty, urutan drop; lihat bagian bawah).
// SATU putaran paralel kueri batch (armada, jadwal tanggal itu, stop SEMUA
// jadwal itu sekaligus, SO bertanggal operasional itu, qty/DO/sumber per SO
// lewat satu sub-query, tanda "bukan ganda"). Tanpa N+1 per jadwal. Sengaja
// TIDAK memakai getPengirimanBoard: itu ikut menghitung estimasi rute OSRM,
// jam kembali, health check & DO eksternal yang tidak dipakai papan ini —
// hanya helper lokasi terjauhnya (estimateTravelMinutesForJadwal, satu kueri
// stop untuk semua jadwal) yang dipakai ulang.
import { getPool, sql } from "@/lib/db";
import { getArmadaList } from "@/lib/queries/armada";
import { getPabrikLocation } from "@/lib/queries/pabrik-location";
import {
  JADWAL_BONUS_QTY_EXPR,
  JADWAL_KANTONG_10KG_EXPR,
  JADWAL_KANTONG_5KG_EXPR,
  JADWAL_KANTONG_EXPR,
  addSalesOrdersToJadwal,
  cariJadwalTumpangTindih,
  createJadwalDraft,
  estimateTravelMinutesForJadwal,
  findDraftJadwalByArmadaAndTime,
  getLokasiStopSalesOrder,
  perkiraanSelesaiJadwal,
  removeSalesOrderFromJadwal,
  terapkanLokasiStopSalesOrder,
  updateJadwalDriverTime,
  updateJadwalUrutan,
} from "@/lib/queries/pengiriman-jadwal";
import { getDriverOptions } from "@/lib/queries/delivery";
import { KANTONG_VARIANTS, updateSalesOrderDetailQty, type KantongVariant } from "@/lib/queries/sales-order";
import { AppError } from "@/lib/action-result";
import { muat, pilihanSaatPenuh, type PengirimanRingkas } from "@/lib/kapasitas-pengiriman";
import { alasanTolakEdit, alasanTolakUbahQty, dalamTanggalOperasional, galatKapasitas, qtySah, selisihKantong, type StatusJadwal, type TujuanPindah } from "@/lib/papan-kendaraan-edit";
import { MITRA_CADANGAN_EXISTS, STOP_LOKASI_COLUMNS, STOP_LOKASI_JOIN } from "@/lib/queries/mitra-lokasi-pengiriman";
import { getBukanGandaSejak } from "@/lib/queries/pemesanan-sumber";
import { getSalesOrderList, muatKelompokGanda, type SalesOrderListRow } from "@/lib/queries/pemesanan";
import { getBusinessDateISO, shiftDateISO, utcInstantToWibDisplay } from "@/lib/business-date";
import { formatTime } from "@/lib/format";
import { kunciGandaPerSo, tanggalOperasionalSo, uraiKunciGanda, type SoUntukGanda } from "@/lib/pemesanan-ganda";
import {
  susunPapanKendaraan,
  type JadwalMentah,
  type LokasiTerjauh,
  type PapanKendaraan,
  type PesananMentah,
  type StopMentah,
  type SumberPesanan,
} from "@/lib/papan-kendaraan";

export type { KartuPesanan, PapanKendaraan, PengirimanKendaraan, KendaraanPapan } from "@/lib/papan-kendaraan";

// Jendela tanggal operasional d (rollover 14.00 WIB) untuk instan UTC
// (JamJadwal, DueDate): (d-1) 07.00 UTC s/d d 07.00 UTC — sama dengan
// getPengirimanBoard / getAvailableSalesOrders.
const AWAL = `DATEADD(HOUR, 7, DATEADD(DAY, -1, CAST(@tgl AS DATETIME)))`;
const AKHIR = `DATEADD(HOUR, 7, CAST(@tgl AS DATETIME))`;

// SO bertanggal operasional d: DueDate di jendela, atau tanpa DueDate dengan
// tanggal TransDate = d. Pra-saring lewat indeks TransDate (pola
// muatKelompokGanda; SalesOrder hanya berindeks PK & TransDate).
const WHERE_SO_TANGGAL = `so.IsDeleted = 0
  AND so.TransDate >= DATEADD(DAY, -31, CAST(@tgl AS DATETIME))
  AND so.TransDate < DATEADD(DAY, 7, CAST(@tgl AS DATETIME))
  AND (
    (so.DueDate >= ${AWAL} AND so.DueDate < ${AKHIR})
    OR (so.DueDate IS NULL AND so.TransDate >= @tgl AND so.TransDate < DATEADD(DAY, 1, CAST(@tgl AS DATETIME)))
  )`;
const WHERE_JADWAL = `j.IsDeleted = 0 AND j.JamJadwal >= ${AWAL} AND j.JamJadwal < ${AKHIR}`;

// Semua SO yang mungkin tampil di papan (sub-query, bukan daftar IN dari JS).
const SO_PAPAN = `
  SELECT so.SalesOrderID FROM SalesOrder so WHERE ${WHERE_SO_TANGGAL}
  UNION
  SELECT jd.SalesOrderID FROM DashboardPengirimanJadwal j
  JOIN DashboardPengirimanJadwalDetail jd ON jd.JadwalID = j.JadwalID AND jd.IsDeleted = 0
  WHERE ${WHERE_JADWAL}`;

// Diukur live 2026-11-30: qty lewat OUTER APPLY per SO ±6 dtk dan EXISTS
// DeliveryOrder per SO ±2–5 dtk (DeliveryOrder tanpa indeks SalesOrderID →
// pindai per baris). Diagregasi SEKALI lewat sub-query SO_PAPAN: ±1,5 dtk &
// ±0,5 dtk, berjalan sejajar dengan kueri lain.
const KOLOM_SO = `
  so.SalesOrderID, so.VoucherNo, so.BusinessPartnerID, so.DueDate, so.TransDate,
  ISNULL(bp.Name, 'Tidak Diketahui') AS Mitra,
  CASE WHEN ${MITRA_CADANGAN_EXISTS("so")} THEN 1 ELSE 0 END AS IsCadangan`;

interface BarisSo {
  SalesOrderID: string;
  VoucherNo: string;
  BusinessPartnerID: string | null;
  DueDate: Date | null;
  TransDate: Date;
  Mitra: string;
  IsCadangan: number;
  StopWilayah: string | null;
  StopKecamatan: string | null;
}

interface BarisQty {
  SalesOrderID: string;
  Qty: number;
  BonusQty: number;
  Qty10KG: number;
  Qty5KG: number;
  Jual10KG: number | null;
  Jual5KG: number | null;
  Baris10KG: number;
  Baris5KG: number;
  Bonus10KG: number;
  Bonus5KG: number;
  Utama10KG: number;
  Utama5KG: number;
}

// Qty baris JUAL per varian (ItemID jual, bukan baris bonus) — sama dengan
// getEditableSalesOrderQty; NULL bila SO tidak punya baris itu. Baris* =
// jumlah baris jual per varian: updateSalesOrderDetailQty hanya mengubah
// satu baris, jadi > 1 baris tidak bisa diubah dari kartu.
const QTY_JUAL_KOLOM = `
  SUM(CASE WHEN sod.ItemID = '${KANTONG_VARIANTS["10kg"].itemId}' THEN sod.Qty END) AS Jual10KG,
  SUM(CASE WHEN sod.ItemID = '${KANTONG_VARIANTS["5kg"].itemId}' THEN sod.Qty END) AS Jual5KG,
  COUNT(CASE WHEN sod.ItemID = '${KANTONG_VARIANTS["10kg"].itemId}' THEN 1 END) AS Baris10KG,
  COUNT(CASE WHEN sod.ItemID = '${KANTONG_VARIANTS["5kg"].itemId}' THEN 1 END) AS Baris5KG`;

// Kantong bonus mentah per kemasan (tanpa /2) — klasifikasi sama dengan
// JADWAL_BONUS_QTY_EXPR: baris bernama "Bonus" seluruhnya bonus, SO lama
// menitipkan bonus di Custom1 baris utama.
const BONUS_CUSTOM1 = `ISNULL(TRY_CAST(NULLIF(sod.Custom1, '') AS FLOAT), 0)`;
const BONUS_PER_KEMASAN = `
  SUM(CASE WHEN sod.Name LIKE '%5 KG%' THEN 0 WHEN sod.Name LIKE '%Bonus%' THEN sod.Qty ELSE ${BONUS_CUSTOM1} END) AS Bonus10KG,
  SUM(CASE WHEN sod.Name NOT LIKE '%5 KG%' THEN 0 WHEN sod.Name LIKE '%Bonus%' THEN sod.Qty ELSE ${BONUS_CUSTOM1} END) AS Bonus5KG,
  SUM(CASE WHEN sod.Name LIKE '%5 KG%' OR sod.Name LIKE '%Bonus%' THEN 0 ELSE sod.Qty END) AS Utama10KG,
  SUM(CASE WHEN sod.Name LIKE '%5 KG%' AND sod.Name NOT LIKE '%Bonus%' THEN sod.Qty ELSE 0 END) AS Utama5KG`;

// Terlambat = SO bertanggal operasional d-7 .. d-1 yang belum masuk pengiriman
// aktif mana pun, belum ber-DO, dan bukan Ambil Sendiri. Jendela dibatasi 7
// hari: SalesOrder yang tidak pernah ditutup menumpuk sejak 2018, jadi tanpa
// batas bawah daftar ini penuh sisa lama. Diukur 2026-11-30: biasanya kosong
// (sisa terakhir 1 Nov) — muncul hanya saat ada pesanan yang benar-benar terlewat.
const HARI_TERLAMBAT = 7;
const WHERE_SO_TERLAMBAT = `so.IsDeleted = 0
  AND so.TransDate >= DATEADD(DAY, -${HARI_TERLAMBAT + 31}, CAST(@tgl AS DATETIME))
  AND so.TransDate < CAST(@tgl AS DATETIME)
  AND (
    (so.DueDate >= DATEADD(HOUR, 7, DATEADD(DAY, -${HARI_TERLAMBAT + 1}, CAST(@tgl AS DATETIME))) AND so.DueDate < ${AWAL})
    OR (so.DueDate IS NULL AND so.TransDate >= DATEADD(DAY, -${HARI_TERLAMBAT}, CAST(@tgl AS DATETIME)))
  )
  AND NOT EXISTS (
    SELECT 1 FROM DashboardPengirimanJadwalDetail jd
    JOIN DashboardPengirimanJadwal jh ON jh.JadwalID = jd.JadwalID AND jh.IsDeleted = 0
    WHERE jd.SalesOrderID = so.SalesOrderID AND jd.IsDeleted = 0
  )
  AND NOT EXISTS (SELECT 1 FROM DeliveryOrder d WHERE d.SalesOrderID = so.SalesOrderID AND d.IsDeleted = 0)
  AND NOT EXISTS (SELECT 1 FROM DashboardTakeAwayMuatan tam WHERE tam.SalesOrderID = so.SalesOrderID AND tam.IsDeleted = 0)`;

/**
 * Papan per kendaraan untuk satu tanggal operasional.
 * - Pengiriman = DashboardPengirimanJadwal aktif dengan JamJadwal di jendela
 *   tanggal itu (sama dengan Papan Pengiriman).
 * - Belum Dijadwalkan = SO aktif bertanggal operasional itu (tanggalOperasionalSo:
 *   DueDate, atau TransDate bila tanpa DueDate) yang tidak ada di jadwal aktif
 *   mana pun, belum punya DO, dan bukan pesanan Ambil Sendiri (TakeAway).
 * - Terlambat = SO tanggal operasional d-7..d-1 dengan syarat yang sama dengan
 *   Belum Dijadwalkan (WHERE_SO_TERLAMBAT); tanpa tanda ganda.
 * - Ganda = kunciGandaPerSo (aturan yang sama dengan Daftar/Papan Pemesanan)
 *   atas SO tanggal itu ∪ SO di pengiriman tanggal itu.
 * - Qty = konvensi kantong cek kapasitas (JADWAL_KANTONG_EXPR, 5 KG = setengah).
 */
export async function getPapanKendaraan(businessDate: string): Promise<PapanKendaraan> {
  const pool = await getPool();
  const req = () => pool.request().input("tgl", sql.Date, businessDate);

  const diabaikanPromise = getBukanGandaSejak(shiftDateISO(businessDate, -10)).catch((err) => {
    console.error("getPapanKendaraan: bukan ganda", err);
    return new Map<string, string[]>();
  });
  // Gagal (mis. tabel belum dibuat di tenant ini) → tanpa chip Marketing.
  const sumberPromise = req()
    .query(`SELECT SalesOrderID, Sumber FROM DashboardSalesOrderSumber WHERE SalesOrderID IN (${SO_PAPAN})`)
    .then(
      (r) =>
        new Map((r.recordset as { SalesOrderID: string; Sumber: SumberPesanan }[]).map((x) => [x.SalesOrderID, x.Sumber]))
    )
    .catch((err) => {
      console.error("getPapanKendaraan: sumber SO", err);
      return new Map<string, SumberPesanan>();
    });

  // Header jadwal + driver + jam muat/berangkat (tahap pengiriman).
  const jadwalPromise = req().query(`
    SELECT j.JadwalID, j.ArmadaID, j.JamJadwal, j.Status, j.SalesmanID, sm.Name AS DriverNama,
           j.JamMulaiMuat, j.JamAktualBerangkat, j.DurasiMenit
    FROM DashboardPengirimanJadwal j
    LEFT JOIN Salesman sm ON sm.SalesmanID = j.SalesmanID
    WHERE ${WHERE_JADWAL}
  `);
  // Lokasi terjauh per pengiriman: helper yang sama dengan Papan Pengiriman
  // (satu kueri stop untuk semua jadwal tanggal itu), berjalan sejajar dengan
  // kueri lain begitu header jadwal tersedia. Gagal → tanpa lokasi terjauh.
  const terjauhPromise = Promise.all([jadwalPromise, getPabrikLocation()])
    .then(async ([res, pabrik]) => {
      const baris = res.recordset as { JadwalID: number; DurasiMenit: number | null }[];
      const { farthestByJadwalId } = await estimateTravelMinutesForJadwal(pool, pabrik, baris);
      return farthestByJadwalId;
    })
    .catch((err) => {
      console.error("getPapanKendaraan: lokasi terjauh", err);
      return new Map<number, { Wilayah: string; Kecamatan: string | null } | null>();
    });

  // Terlambat: calon (biasanya 0) lalu qty & sumber hanya untuk calon itu.
  // Gagal → papan tetap tampil tanpa baris Terlambat.
  const terlambatPromise = req()
    .query(`
      SELECT ${KOLOM_SO}, bp.NPWPName AS StopWilayah, bp.NPWPAddress AS StopKecamatan
      FROM SalesOrder so
      LEFT JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
      WHERE ${WHERE_SO_TERLAMBAT}
    `)
    .then(async (r) => {
      const awal = shiftDateISO(businessDate, -HARI_TERLAMBAT);
      const calon = (r.recordset as BarisSo[])
        .map((x) => ({ ...x, tanggal: tanggalOperasionalSo(x.DueDate, x.TransDate) }))
        .filter((x) => x.tanggal >= awal && x.tanggal < businessDate);
      if (calon.length === 0) return { calon, qty: [] as BarisQty[], sumber: new Map<string, SumberPesanan>() };
      const reqIds = pool.request();
      const ids = calon.map((x, i) => {
        reqIds.input(`so${i}`, sql.VarChar(16), x.SalesOrderID);
        return `@so${i}`;
      });
      const reqSumber = pool.request();
      calon.forEach((x, i) => reqSumber.input(`so${i}`, sql.VarChar(16), x.SalesOrderID));
      const [qtyR, sumberR] = await Promise.all([
        reqIds.query(`
          SELECT sod.SalesOrderID,
                 ${JADWAL_KANTONG_EXPR} AS Qty, ${JADWAL_BONUS_QTY_EXPR} AS BonusQty,
                 ${JADWAL_KANTONG_10KG_EXPR} AS Qty10KG, ${JADWAL_KANTONG_5KG_EXPR} AS Qty5KG,
                 ${QTY_JUAL_KOLOM},
                 ${BONUS_PER_KEMASAN}
          FROM SalesOrderDetail sod
          WHERE sod.SalesOrderID IN (${ids.join(",")})
          GROUP BY sod.SalesOrderID
        `),
        reqSumber
          .query(`SELECT SalesOrderID, Sumber FROM DashboardSalesOrderSumber WHERE SalesOrderID IN (${ids.join(",")})`)
          .catch(() => ({ recordset: [] })),
      ]);
      return {
        calon,
        qty: qtyR.recordset as BarisQty[],
        sumber: new Map((sumberR.recordset as { SalesOrderID: string; Sumber: SumberPesanan }[]).map((x) => [x.SalesOrderID, x.Sumber])),
      };
    })
    .catch((err) => {
      console.error("getPapanKendaraan: terlambat", err);
      return { calon: [] as (BarisSo & { tanggal: string })[], qty: [] as BarisQty[], sumber: new Map<string, SumberPesanan>() };
    });

  const [armadaList, jadwalRes, stopRes, soRes, qtyRes, doRes, diabaikan, sumber, terjauh, terlambatData] = await Promise.all([
    getArmadaList(),
    jadwalPromise,
    req().query(`
      SELECT jd.JadwalID, jd.JadwalDetailID, jd.Urutan, CAST(so.IsDeleted AS int) AS SoTerhapus,
        CASE WHEN EXISTS (
          SELECT 1 FROM DashboardPengirimanStopDelivery sd
          WHERE sd.JadwalDetailID = jd.JadwalDetailID AND sd.JamSelesai IS NOT NULL
        ) THEN 1 ELSE 0 END AS StopSelesai,
        ${KOLOM_SO},
        -- Wilayah/kecamatan stop: snapshot → lokasi terpilih → utama (sama dengan Validasi Rute).
        ${STOP_LOKASI_COLUMNS("jd")}
      FROM DashboardPengirimanJadwal j
      JOIN DashboardPengirimanJadwalDetail jd ON jd.JadwalID = j.JadwalID AND jd.IsDeleted = 0
      JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
      LEFT JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
      ${STOP_LOKASI_JOIN("jd", "so")}
      WHERE ${WHERE_JADWAL}
    `),
    req().query(`
      SELECT ${KOLOM_SO}, bp.NPWPName AS StopWilayah, bp.NPWPAddress AS StopKecamatan,
        CASE WHEN EXISTS (
          SELECT 1 FROM DashboardPengirimanJadwalDetail jd
          JOIN DashboardPengirimanJadwal jh ON jh.JadwalID = jd.JadwalID AND jh.IsDeleted = 0
          WHERE jd.SalesOrderID = so.SalesOrderID AND jd.IsDeleted = 0
        ) THEN 1 ELSE 0 END AS Berjalan,
        CASE WHEN EXISTS (
          SELECT 1 FROM DashboardTakeAwayMuatan tam WHERE tam.SalesOrderID = so.SalesOrderID AND tam.IsDeleted = 0
        ) THEN 1 ELSE 0 END AS TakeAway
      FROM SalesOrder so
      LEFT JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
      WHERE ${WHERE_SO_TANGGAL}
    `),
    req().query(`
      SELECT sod.SalesOrderID,
             ${JADWAL_KANTONG_EXPR} AS Qty, ${JADWAL_BONUS_QTY_EXPR} AS BonusQty,
             ${JADWAL_KANTONG_10KG_EXPR} AS Qty10KG, ${JADWAL_KANTONG_5KG_EXPR} AS Qty5KG,
             ${QTY_JUAL_KOLOM},
             ${BONUS_PER_KEMASAN}
      FROM SalesOrderDetail sod
      WHERE sod.SalesOrderID IN (${SO_PAPAN})
      GROUP BY sod.SalesOrderID
    `),
    req().query(`SELECT DISTINCT d.SalesOrderID FROM DeliveryOrder d WHERE d.IsDeleted = 0 AND d.SalesOrderID IN (${SO_PAPAN})`),
    diabaikanPromise,
    sumberPromise,
    terjauhPromise,
    terlambatPromise,
  ]);

  const qtyPer = new Map((qtyRes.recordset as BarisQty[]).map((q) => [q.SalesOrderID, q]));
  for (const q of terlambatData.qty) qtyPer.set(q.SalesOrderID, q);
  for (const [id, sb] of terlambatData.sumber) sumber.set(id, sb);
  const punyaDO = new Set((doRes.recordset as { SalesOrderID: string }[]).map((d) => d.SalesOrderID));

  function keMentah(r: BarisSo): PesananMentah {
    const q = qtyPer.get(r.SalesOrderID);
    return {
      salesOrderId: r.SalesOrderID,
      voucherNo: r.VoucherNo,
      mitra: r.Mitra,
      kantong: Number(q?.Qty ?? 0),
      qty10: Number(q?.Qty10KG ?? 0),
      qty5: Number(q?.Qty5KG ?? 0),
      bonus: Number(q?.BonusQty ?? 0),
      bonus10: Number(q?.Bonus10KG ?? 0),
      bonus5: Number(q?.Bonus5KG ?? 0),
      utama10: Number(q?.Utama10KG ?? 0),
      utama5: Number(q?.Utama5KG ?? 0),
      qtyJual10: q?.Jual10KG == null ? null : Number(q.Jual10KG),
      qtyJual5: q?.Jual5KG == null ? null : Number(q.Jual5KG),
      barisJual10: Number(q?.Baris10KG ?? 0),
      barisJual5: Number(q?.Baris5KG ?? 0),
      cadangan: r.IsCadangan === 1,
      jamDiminta: r.DueDate ? new Date(r.DueDate).toISOString() : null,
      wilayah: r.StopWilayah,
      kecamatan: r.StopKecamatan,
    };
  }

  const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
  const jadwal: JadwalMentah[] = (
    jadwalRes.recordset as {
      JadwalID: number;
      ArmadaID: number;
      JamJadwal: Date;
      Status: string;
      SalesmanID: string | null;
      DriverNama: string | null;
      JamMulaiMuat: Date | null;
      JamAktualBerangkat: Date | null;
    }[]
  ).map((j) => {
    const t = terjauh.get(j.JadwalID);
    const lokasiTerjauh: LokasiTerjauh | null = t ? { wilayah: t.Wilayah, kecamatan: t.Kecamatan?.trim() || null } : null;
    return {
      jadwalId: j.JadwalID,
      armadaId: j.ArmadaID,
      jam: new Date(j.JamJadwal).toISOString(),
      status: j.Status === "Draft" ? "Draft" : "Terbit",
      jamMulaiMuat: iso(j.JamMulaiMuat),
      jamAktualBerangkat: iso(j.JamAktualBerangkat),
      salesmanId: j.SalesmanID ?? null,
      driver: j.SalesmanID ? (j.DriverNama?.trim() || j.SalesmanID) : null,
      lokasiTerjauh,
    };
  });

  // Stop yang SO-nya sudah di-soft-delete tetap ditampilkan (dan ikut terisi,
  // sama dengan cek kapasitas), tetapi ditandai.
  const stopRows = stopRes.recordset as (BarisSo & {
    JadwalID: number;
    JadwalDetailID: number;
    Urutan: number;
    SoTerhapus: number;
    StopSelesai: number;
  })[];
  const stops: StopMentah[] = stopRows.map((r) => ({
    ...keMentah(r),
    soTerhapus: r.SoTerhapus === 1,
    jadwalId: r.JadwalID,
    jadwalDetailId: r.JadwalDetailID,
    urutan: r.Urutan,
    selesai: r.StopSelesai === 1,
  }));

  // Saring ulang dengan tanggalOperasionalSo yang sama dengan daftar.
  const soRows = (soRes.recordset as (BarisSo & { Berjalan: number; TakeAway: number })[]).filter(
    (r) => tanggalOperasionalSo(r.DueDate, r.TransDate) === businessDate
  );
  const belum = soRows
    .filter((r) => r.Berjalan === 0 && r.TakeAway === 0 && !punyaDO.has(r.SalesOrderID))
    .map(keMentah);

  const untukGanda: SoUntukGanda[] = [];
  const masuk = (r: BarisSo, berjalan: boolean) => {
    if (!r.BusinessPartnerID) return;
    untukGanda.push({
      salesOrderId: r.SalesOrderID,
      businessPartnerId: r.BusinessPartnerID,
      tanggalOperasional: tanggalOperasionalSo(r.DueDate, r.TransDate),
      berjalan,
      punyaDO: punyaDO.has(r.SalesOrderID),
    });
  };
  for (const r of soRows) masuk(r, r.Berjalan === 1);
  // SO terhapus tidak ikut deteksi ganda — muatKelompokGanda (popup) &
  // daftar hanya memuat SO aktif; tanpa ini chip tidak pernah hilang.
  for (const r of stopRows) if (r.SoTerhapus !== 1) masuk(r, true);
  const gandaPer = kunciGandaPerSo(untukGanda, diabaikan);

  return susunPapanKendaraan({
    businessDate,
    armada: armadaList.map((a) => ({
      armadaId: a.ArmadaID,
      nama: a.Nama,
      plat: a.PlatNomor?.trim() || null,
      kapasitas: a.KapasitasMaks == null ? null : Number(a.KapasitasMaks),
      aktif: a.Status === "Baik",
    })),
    jadwal,
    stops,
    belum,
    terlambat: terlambatData.calon.map((r) => ({ ...keMentah(r), terlambatDari: r.tanggal })),
    sumber,
    gandaPer,
  });
}

/**
 * Baris lengkap (SalesOrderListRow) satu kelompok ganda — untuk
 * PemesananGandaPopup dari Papan Kendaraan, yang tidak memuat daftar
 * pemesanan. Anggota dari muatKelompokGanda (DB), rentang TransDate-nya sama
 * dengan pra-saring di sana (-31 s/d +7 hari).
 */
export async function getBarisKelompokGanda(kunci: string): Promise<SalesOrderListRow[]> {
  const urai = uraiKunciGanda(kunci);
  if (!urai) return [];
  const kelompok = await muatKelompokGanda(kunci);
  if (kelompok.length === 0) return [];
  return getSalesOrderList({
    from: shiftDateISO(urai.tanggalOperasional, -31),
    to: shiftDateISO(urai.tanggalOperasional, 7),
    salesOrderIds: kelompok.map((s) => s.salesOrderId),
  });
}

// ───────────────────────── Edit langsung (Task 6) ─────────────────────────
// Kapasitas di papan ini MEMBLOKIR: bila tujuan tidak muat, server
// mengembalikan { hasil: "penuh", pilihan } TANPA mengubah apa pun, dan
// pengguna memilih alternatif. Batas keras assertWithinCapacity di
// addSalesOrdersToJadwal/createJadwalDraft tetap aktif (opsi kosong) sebagai
// pengaman bila dua pengguna mengisi pengiriman yang sama bersamaan.

export type PilihanPenuh = { kendaraanSama: PengirimanRingkas[]; jamSama: PengirimanRingkas[] };
/**
 * jamBerikutnya: perkiraan kembali (akhir jendela sibuk, aturan overlap yang
 * sama) pengiriman terakhir kendaraan itu pada tanggal tujuan — jam awal
 * "Kirim di pengiriman berikutnya". null bila tidak ada / gagal diperkirakan.
 */
export type HasilPenuh = { hasil: "penuh"; pilihan: PilihanPenuh; jamBerikutnya: string | null };
export type HasilPindah = { hasil: "dipindah" } | HasilPenuh;
export type HasilUbahQty = { hasil: "diubah" } | HasilPenuh;

/**
 * Semua pengiriman SATU tanggal operasional dalam bentuk ringkas (untuk
 * muat/pilihanSaatPenuh — fungsi itu mengandaikan satu tanggal saja).
 * terisi = jumlah kantong semua stop aktif (konvensi sumSalesOrderQty: SO
 * terhapus & cadangan ikut terhitung); kapasitas = KapasitasMaks armada
 * aktif (armada terhapus → tanpa batas, sama dengan assertWithinCapacity).
 */
export async function getPengirimanRingkasTanggal(businessDate: string): Promise<PengirimanRingkas[]> {
  const pool = await getPool();
  const res = await pool.request().input("tgl", sql.Date, businessDate).query(`
    SELECT j.JadwalID, j.ArmadaID, j.JamJadwal, j.Status, a.Nama, a.KapasitasMaks,
      ISNULL((
        SELECT ${JADWAL_KANTONG_EXPR}
        FROM DashboardPengirimanJadwalDetail jd
        JOIN SalesOrderDetail sod ON sod.SalesOrderID = jd.SalesOrderID
        WHERE jd.JadwalID = j.JadwalID AND jd.IsDeleted = 0
      ), 0) AS Terisi
    FROM DashboardPengirimanJadwal j
    LEFT JOIN DashboardArmada a ON a.ArmadaID = j.ArmadaID AND a.IsDeleted = 0
    WHERE ${WHERE_JADWAL}
  `);
  return (
    res.recordset as {
      JadwalID: number;
      ArmadaID: number;
      JamJadwal: Date;
      Status: string;
      Nama: string | null;
      KapasitasMaks: number | null;
      Terisi: number;
    }[]
  ).map((r) => ({
    jadwalId: r.JadwalID,
    armadaId: r.ArmadaID,
    armadaNama: r.Nama ?? `Armada #${r.ArmadaID}`,
    jam: new Date(r.JamJadwal).toISOString(),
    kapasitas: r.KapasitasMaks == null ? null : Number(r.KapasitasMaks),
    terisi: Number(r.Terisi),
    draf: r.Status === "Draft",
  }));
}

interface InfoSo {
  ada: boolean;
  terhapus: boolean;
  punyaDO: boolean;
  takeAway: boolean;
  kantong: number;
  jual10: number | null;
  jual5: number | null;
  baris10: number;
  baris5: number;
  penugasan: { jadwalId: number; status: StatusJadwal }[];
}

async function getInfoSo(salesOrderId: string): Promise<InfoSo> {
  const pool = await getPool();
  const req = () => pool.request().input("so", sql.VarChar(16), salesOrderId);
  const [soRes, jdRes] = await Promise.all([
    req().query(`
      SELECT CAST(so.IsDeleted AS int) AS Terhapus,
        CASE WHEN EXISTS (SELECT 1 FROM DeliveryOrder d WHERE d.SalesOrderID = so.SalesOrderID AND d.IsDeleted = 0) THEN 1 ELSE 0 END AS PunyaDO,
        CASE WHEN EXISTS (
          SELECT 1 FROM DashboardTakeAwayMuatan tam WHERE tam.SalesOrderID = so.SalesOrderID AND tam.IsDeleted = 0
        ) THEN 1 ELSE 0 END AS TakeAway,
        q.Kantong, q.Jual10KG, q.Jual5KG, q.Baris10KG, q.Baris5KG
      FROM SalesOrder so
      OUTER APPLY (
        SELECT ISNULL(${JADWAL_KANTONG_EXPR}, 0) AS Kantong, ${QTY_JUAL_KOLOM}
        FROM SalesOrderDetail sod WHERE sod.SalesOrderID = so.SalesOrderID
      ) q
      WHERE so.SalesOrderID = @so
    `),
    req().query(`
      SELECT j.JadwalID, j.Status
      FROM DashboardPengirimanJadwalDetail jd
      JOIN DashboardPengirimanJadwal j ON j.JadwalID = jd.JadwalID AND j.IsDeleted = 0
      WHERE jd.SalesOrderID = @so AND jd.IsDeleted = 0
    `),
  ]);
  const so = soRes.recordset[0] as
    | {
        Terhapus: number;
        PunyaDO: number;
        TakeAway: number;
        Kantong: number;
        Jual10KG: number | null;
        Jual5KG: number | null;
        Baris10KG: number | null;
        Baris5KG: number | null;
      }
    | undefined;
  return {
    ada: !!so,
    terhapus: so?.Terhapus === 1,
    punyaDO: so?.PunyaDO === 1,
    takeAway: so?.TakeAway === 1,
    kantong: Number(so?.Kantong ?? 0),
    jual10: so?.Jual10KG == null ? null : Number(so.Jual10KG),
    jual5: so?.Jual5KG == null ? null : Number(so.Jual5KG),
    baris10: Number(so?.Baris10KG ?? 0),
    baris5: Number(so?.Baris5KG ?? 0),
    penugasan: (jdRes.recordset as { JadwalID: number; Status: string }[]).map((r) => ({
      jadwalId: r.JadwalID,
      status: r.Status === "Draft" ? "Draft" : "Terbit",
    })),
  };
}

function periksaInfoSo(info: InfoSo): { jadwalId: number } | null {
  const alasan = alasanTolakEdit({ ...info, penugasan: info.penugasan.map((p) => p.status) });
  if (alasan) throw new AppError(alasan);
  return info.penugasan[0] ? { jadwalId: info.penugasan[0].jadwalId } : null;
}

// Satu SO bisa tercatat dua kali di draf yang sama bila overlap/merge
// createJadwalDraft memasukkannya kembali ke pengiriman asalnya — hapus baris
// yang BARU saja dibuat saja (JadwalDetailID terbesar), baris lama tetap.
async function hapusBarisKembar(jadwalId: number, salesOrderId: string): Promise<void> {
  const pool = await getPool();
  await pool.request().input("jadwalId", sql.Int, jadwalId).input("so", sql.VarChar(16), salesOrderId).query(`
    UPDATE DashboardPengirimanJadwalDetail SET IsDeleted = 1
    WHERE JadwalDetailID = (
      SELECT MAX(JadwalDetailID) FROM DashboardPengirimanJadwalDetail
      WHERE JadwalID = @jadwalId AND SalesOrderID = @so AND IsDeleted = 0
    )
    AND (
      SELECT COUNT(*) FROM DashboardPengirimanJadwalDetail
      WHERE JadwalID = @jadwalId AND SalesOrderID = @so AND IsDeleted = 0
    ) > 1
  `);
}

/** Pengiriman Draf tujuan + semua pengiriman tanggal operasionalnya. */
async function ringkasJadwalTujuan(jadwalId: number): Promise<{ target: PengirimanRingkas; semua: PengirimanRingkas[] }> {
  const pool = await getPool();
  const header = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT JamJadwal, Status FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const h = header.recordset[0] as { JamJadwal: Date; Status: string } | undefined;
  if (!h) throw new AppError("Pengiriman tujuan sudah tidak ada — muat ulang papan.");
  if (h.Status !== "Draft") throw new AppError("Pengiriman tujuan sudah Terbit — tidak bisa menerima pesanan.");
  const semua = await getPengirimanRingkasTanggal(getBusinessDateISO(new Date(h.JamJadwal)));
  const target = semua.find((p) => p.jadwalId === jadwalId);
  if (!target) throw new AppError("Pengiriman tujuan sudah tidak ada — muat ulang papan.");
  return { target, semua };
}

async function jamBerikutnya(semua: PengirimanRingkas[], armadaId: number): Promise<string | null> {
  const milik = semua
    .filter((p) => p.armadaId === armadaId && !Number.isNaN(Date.parse(p.jam)))
    .sort((a, b) => Date.parse(a.jam) - Date.parse(b.jam));
  const terakhir = milik[milik.length - 1];
  if (!terakhir) return null;
  try {
    const selesai = await perkiraanSelesaiJadwal(terakhir.jadwalId);
    return selesai ? new Date(selesai).toISOString() : null;
  } catch (err) {
    console.error("jamBerikutnya: perkiraan selesai", err);
    return null;
  }
}

/** Jawaban "penuh": pilihan (tanpa pengiriman asal — pesanan sudah di sana) + jam awal pengiriman berikutnya. */
async function jawabPenuh(
  target: PengirimanRingkas,
  semua: PengirimanRingkas[],
  kantong: number,
  asalJadwalId: number | null
): Promise<HasilPenuh> {
  const lain = semua.filter((p) => p.jadwalId !== asalJadwalId);
  return {
    hasil: "penuh",
    pilihan: pilihanSaatPenuh(target, lain, kantong),
    jamBerikutnya: await jamBerikutnya(semua, target.armadaId),
  };
}

/**
 * Pindahkan satu pesanan (seret di Papan per Kendaraan).
 * - Asal: Belum Dijadwalkan atau satu pengiriman Draf (alasanTolakEdit).
 * - Tujuan { jadwalId }: harus Draf. Tujuan { armadaId, jam }: (1) draf
 *   armada itu di jam persis sama (findDraftJadwalByArmadaAndTime), lalu
 *   (2) draf yang jendela sibuknya tumpang tindih (cariJadwalTumpangTindih —
 *   draf yang akan digabungi createJadwalDraft) — keduanya diperlakukan
 *   sebagai tujuan nyata sehingga kapasitasnya dicek; (3) kalau tidak ada,
 *   draf baru (createJadwalDraft) dicek terhadap truk kosong.
 * - Kapasitas: tidak muat → { penuh, pilihan } tanpa perubahan. Galat
 *   kapasitas keras dari add/create (dua pengguna bersamaan) juga dijadikan
 *   "penuh", bukan galat.
 * - Urutan tulis (fungsi yang ada tidak menerima transaksi): MASUK ke tujuan
 *   dulu, baru KELUAR dari asal. Bila keluar gagal (mis. asal baru saja
 *   Selesai Muat → removeSalesOrderFromJadwal menolak), masuknya
 *   dikompensasi (dikeluarkan lagi dari tujuan; draf baru yang jadi kosong
 *   ikut terhapus). Hanya bila kompensasi juga gagal SO tercatat di dua
 *   tempat — galatnya menunjuk Papan Pengiriman untuk membereskannya.
 */
export async function pindahkanPesanan(salesOrderId: string, tujuan: TujuanPindah): Promise<HasilPindah> {
  const info = await getInfoSo(salesOrderId);
  const asal = periksaInfoSo(info);
  const asalId = asal?.jadwalId ?? null;

  if (tujuan === "belum") {
    if (asal) await removeSalesOrderFromJadwal(asal.jadwalId, salesOrderId);
    return { hasil: "dipindah" };
  }

  let target: PengirimanRingkas;
  let semua: PengirimanRingkas[];
  let jadwalTujuan: number | null;
  let jamBaru: Date | null = null;

  if ("jadwalId" in tujuan) {
    jadwalTujuan = tujuan.jadwalId;
    if (asalId === jadwalTujuan) return { hasil: "dipindah" };
  } else {
    jamBaru = new Date(tujuan.jam);
    if (Number.isNaN(jamBaru.getTime())) throw new AppError("Jam pengiriman tidak valid.");
    // Pengiriman baru dari papan: jam harus di jendela tanggal operasional
    // papan itu (mis. jam HH:mm yang ditafsirkan ke hari yang salah).
    if (tujuan.tanggal != null && !dalamTanggalOperasional(jamBaru.getTime(), tujuan.tanggal)) {
      throw new AppError("Jam pengiriman di luar tanggal operasional papan ini — pilih jam lain.");
    }
    jadwalTujuan = await findDraftJadwalByArmadaAndTime(tujuan.armadaId, jamBaru);
    if (jadwalTujuan != null && asalId === jadwalTujuan) return { hasil: "dipindah" };
    if (jadwalTujuan == null) {
      const tumpang = await cariJadwalTumpangTindih(tujuan.armadaId, jamBaru, [salesOrderId]);
      if (tumpang?.status === "Terbit") {
        throw new AppError(
          `Kendaraan ini diperkirakan masih dalam perjalanan (estimasi kembali ${formatTime(utcInstantToWibDisplay(tumpang.end))}) — pilih jam lain.`
        );
      }
      if (tumpang) {
        if (tumpang.jadwalId === asalId) {
          throw new AppError(
            "Jam itu tumpang tindih dengan pengiriman asal kendaraan ini — pesanan tetap di pengiriman asal. Pilih jam lain."
          );
        }
        jadwalTujuan = tumpang.jadwalId;
      }
    }
  }

  if (jadwalTujuan != null) {
    ({ target, semua } = await ringkasJadwalTujuan(jadwalTujuan));
  } else {
    const { armadaId } = tujuan as { armadaId: number };
    const jam = jamBaru as Date;
    const pool = await getPool();
    const armada = await pool
      .request()
      .input("armadaId", sql.Int, armadaId)
      .query(`SELECT Nama, KapasitasMaks FROM DashboardArmada WHERE ArmadaID = @armadaId AND IsDeleted = 0`);
    const a = armada.recordset[0] as { Nama: string; KapasitasMaks: number | null } | undefined;
    if (!a) throw new AppError("Kendaraan tidak ditemukan — muat ulang papan.");
    semua = await getPengirimanRingkasTanggal(getBusinessDateISO(jam));
    target = {
      jadwalId: -1,
      armadaId,
      armadaNama: a.Nama,
      jam: jam.toISOString(),
      kapasitas: a.KapasitasMaks == null ? null : Number(a.KapasitasMaks),
      terisi: 0,
      draf: true,
    };
  }

  if (!muat(target, info.kantong)) return jawabPenuh(target, semua, info.kantong, asalId);

  let jadwalBaru: number;
  try {
    if (jadwalTujuan != null) {
      await addSalesOrdersToJadwal(jadwalTujuan, [salesOrderId]);
      jadwalBaru = jadwalTujuan;
    } else {
      jadwalBaru = await createJadwalDraft({
        armadaId: target.armadaId,
        jamJadwal: jamBaru as Date,
        salesOrderIds: [salesOrderId],
      });
    }
  } catch (err) {
    // Batas keras kapasitas (assertWithinCapacity) gagal sebelum baris apa pun ditulis.
    if (err instanceof AppError && galatKapasitas(err.message)) return jawabPenuh(target, semua, info.kantong, asalId);
    throw err;
  }

  if (asal) {
    if (jadwalBaru === asal.jadwalId) {
      // Pengaman balapan: createJadwalDraft tetap menggabungkan ke draf asal
      // (jendela sibuk berubah sejak pratinjau) — kembalikan seperti semula.
      await hapusBarisKembar(asal.jadwalId, salesOrderId);
      throw new AppError(
        "Jam itu tumpang tindih dengan pengiriman asal kendaraan ini — pesanan tetap di pengiriman asal. Pilih jam lain."
      );
    }
    try {
      // Lokasi pengiriman stop ikut terbawa (sama dengan reschedulePemesanan).
      const lokasiLama = await getLokasiStopSalesOrder(asal.jadwalId, salesOrderId);
      if (lokasiLama != null) await terapkanLokasiStopSalesOrder(jadwalBaru, salesOrderId, lokasiLama);
      // removeSalesOrderFromJadwal membaca ulang status asal sebelum menulis
      // dan menolak bila asal sudah Terbit.
      await removeSalesOrderFromJadwal(asal.jadwalId, salesOrderId);
    } catch (err) {
      console.error("pindahkanPesanan: keluar dari asal", err);
      try {
        await removeSalesOrderFromJadwal(jadwalBaru, salesOrderId);
      } catch (errKompensasi) {
        console.error("pindahkanPesanan: kompensasi", errKompensasi);
        throw new AppError(
          "Pesanan kini tercatat di dua pengiriman (asal dan tujuan). Keluarkan dari salah satunya lewat Papan Pengiriman (modul Pengiriman)."
        );
      }
      const alasan = err instanceof AppError ? ` (${err.message})` : "";
      throw new AppError(`Pemindahan dibatalkan — pesanan gagal dikeluarkan dari pengiriman asal${alasan}. Pesanan tetap di pengiriman asal.`);
    }
  }
  return { hasil: "dipindah" };
}

/**
 * Ubah qty jual satu varian dari kartu. Hanya SO Belum Dijadwalkan atau di
 * pengiriman Draf. Bila bertambah dan pengiriman Draf-nya tidak muat →
 * { penuh, pilihan } (pengiriman lain yang muat untuk total kantong BARU)
 * tanpa perubahan.
 */
export async function ubahQtyPesanan(salesOrderId: string, variant: KantongVariant, qty: number): Promise<HasilUbahQty> {
  if (variant !== "10kg" && variant !== "5kg") throw new AppError("Varian kantong tidak valid.");
  if (!qtySah(qty)) throw new AppError("Qty harus bilangan bulat lebih dari 0.");
  const info = await getInfoSo(salesOrderId);
  const asal = periksaInfoSo(info);
  const qtyLama = variant === "10kg" ? info.jual10 : info.jual5;
  if (qtyLama == null) throw new AppError(`Pesanan ini tidak memiliki baris ${variant === "10kg" ? "10 KG" : "5 KG"}.`);
  const tolakBaris = alasanTolakUbahQty(variant === "10kg" ? info.baris10 : info.baris5);
  if (tolakBaris) throw new AppError(tolakBaris);
  if (qtyLama === qty) return { hasil: "diubah" };

  const selisih = selisihKantong(variant, qtyLama, qty);
  if (asal && selisih > 0) {
    const pool = await getPool();
    const header = await pool
      .request()
      .input("jadwalId", sql.Int, asal.jadwalId)
      .query(`SELECT JamJadwal FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
    const h = header.recordset[0] as { JamJadwal: Date } | undefined;
    if (!h) throw new AppError("Pengiriman pesanan ini sudah tidak ada — muat ulang papan.");
    const semua = await getPengirimanRingkasTanggal(getBusinessDateISO(new Date(h.JamJadwal)));
    const sekarang = semua.find((p) => p.jadwalId === asal.jadwalId);
    if (sekarang && !muat(sekarang, selisih)) {
      return {
        hasil: "penuh",
        pilihan: pilihanSaatPenuh(sekarang, semua, info.kantong + selisih),
        jamBerikutnya: await jamBerikutnya(semua, sekarang.armadaId),
      };
    }
  }
  await updateSalesOrderDetailQty(salesOrderId, variant, qty);
  return { hasil: "diubah" };
}

/**
 * Simpan urutan drop satu pengiriman Draf (updateJadwalUrutan). Daftar harus
 * persis stop aktif pengiriman itu; muatan cadangan ditaruh di akhir oleh
 * server juga (aturan Validasi Rute), apa pun urutan kirimannya.
 */
export async function aturUrutanDrop(jadwalId: number, urutanJadwalDetailIds: number[]): Promise<void> {
  const pool = await getPool();
  const [header, detail] = await Promise.all([
    pool
      .request()
      .input("jadwalId", sql.Int, jadwalId)
      .query(`SELECT Status FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`),
    pool.request().input("jadwalId", sql.Int, jadwalId).query(`
      SELECT jd.JadwalDetailID, CASE WHEN ${MITRA_CADANGAN_EXISTS("so")} THEN 1 ELSE 0 END AS IsCadangan
      FROM DashboardPengirimanJadwalDetail jd
      JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
      WHERE jd.JadwalID = @jadwalId AND jd.IsDeleted = 0
    `),
  ]);
  const status = (header.recordset[0] as { Status: string } | undefined)?.Status;
  if (!status) throw new AppError("Pengiriman sudah tidak ada — muat ulang papan.");
  if (status !== "Draft") throw new AppError("Pengiriman sudah Terbit — urutan drop terkunci.");
  const baris = detail.recordset as { JadwalDetailID: number; IsCadangan: number }[];
  const cadangan = new Set(baris.filter((b) => b.IsCadangan === 1).map((b) => b.JadwalDetailID));
  const unik = new Set(urutanJadwalDetailIds);
  if (
    unik.size !== urutanJadwalDetailIds.length ||
    unik.size !== baris.length ||
    !baris.every((b) => unik.has(b.JadwalDetailID))
  ) {
    throw new AppError("Isi pengiriman sudah berubah — muat ulang papan lalu atur ulang urutannya.");
  }
  const urutan = [
    ...urutanJadwalDetailIds.filter((id) => !cadangan.has(id)),
    ...urutanJadwalDetailIds.filter((id) => cadangan.has(id)),
  ];
  await updateJadwalUrutan(jadwalId, urutan);
}

/**
 * Ganti driver satu pengiriman dari kartu — boleh sampai Selesai Muat (Status
 * Draft, termasuk setelah Mulai Muat). Lewat updateJadwalDriverTime dengan
 * JamJadwal yang SAMA: tanpa perubahan jam, cek tumpang tindih/gabung tidak
 * berjalan (jadwal tidak pindah/menyatu), dan aturan Draft-saja-nya tetap
 * berlaku. skipOrderTimeCheck: jam tidak berubah, jadi cek "jam sebelum SO"
 * hanya bisa menolak karena TransDate SO digeser ERP (lihat komentar di
 * updateJadwalDriverTime) — bukan karena keputusan di sini. SalesOrder.
 * SalesmanID ikut disinkronkan oleh fungsi itu.
 */
export async function ubahDriverPengiriman(jadwalId: number, salesmanId: string | null): Promise<void> {
  const pool = await getPool();
  const header = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT JamJadwal, Status FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0`);
  const h = header.recordset[0] as { JamJadwal: Date; Status: string } | undefined;
  if (!h) throw new AppError("Pengiriman sudah tidak ada — muat ulang papan.");
  if (h.Status !== "Draft") throw new AppError("Pengiriman sudah Selesai Muat — driver tidak bisa diganti lagi.");
  if (salesmanId != null) {
    const drivers = await getDriverOptions();
    if (!drivers.some((d) => d.SalesmanID === salesmanId)) throw new AppError("Driver tidak ditemukan — muat ulang papan.");
  }
  await updateJadwalDriverTime(jadwalId, { jamJadwal: new Date(h.JamJadwal), salesmanId }, { skipOrderTimeCheck: true });
}
