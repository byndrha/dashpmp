// Papan per Kendaraan di Pemesanan (spec 2026-11-30 "C") — data baca-saja.
// SATU putaran paralel kueri batch (armada, jadwal tanggal itu, stop SEMUA
// jadwal itu sekaligus, SO bertanggal operasional itu, qty/DO/sumber per SO
// lewat satu sub-query, tanda "bukan ganda"). Tanpa N+1 per jadwal. Sengaja
// TIDAK memakai getPengirimanBoard: itu ikut menghitung estimasi rute OSRM,
// jam kembali, health check & DO eksternal yang tidak dipakai papan ini.
import { getPool, sql } from "@/lib/db";
import { getArmadaList } from "@/lib/queries/armada";
import {
  JADWAL_BONUS_QTY_EXPR,
  JADWAL_KANTONG_10KG_EXPR,
  JADWAL_KANTONG_5KG_EXPR,
  JADWAL_KANTONG_EXPR,
} from "@/lib/queries/pengiriman-jadwal";
import { MITRA_CADANGAN_EXISTS } from "@/lib/queries/mitra-lokasi-pengiriman";
import { getBukanGandaSejak } from "@/lib/queries/pemesanan-sumber";
import { getSalesOrderList, muatKelompokGanda, type SalesOrderListRow } from "@/lib/queries/pemesanan";
import { shiftDateISO } from "@/lib/business-date";
import { kunciGandaPerSo, tanggalOperasionalSo, uraiKunciGanda, type SoUntukGanda } from "@/lib/pemesanan-ganda";
import {
  susunPapanKendaraan,
  type JadwalMentah,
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
}

interface BarisQty {
  SalesOrderID: string;
  Qty: number;
  BonusQty: number;
  Qty10KG: number;
  Qty5KG: number;
}

/**
 * Papan per kendaraan untuk satu tanggal operasional.
 * - Pengiriman = DashboardPengirimanJadwal aktif dengan JamJadwal di jendela
 *   tanggal itu (sama dengan Papan Pengiriman).
 * - Belum Dijadwalkan = SO aktif bertanggal operasional itu (tanggalOperasionalSo:
 *   DueDate, atau TransDate bila tanpa DueDate) yang tidak ada di jadwal aktif
 *   mana pun, belum punya DO, dan bukan pesanan Ambil Sendiri (TakeAway).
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

  const [armadaList, jadwalRes, stopRes, soRes, qtyRes, doRes, diabaikan, sumber] = await Promise.all([
    getArmadaList(),
    req().query(`SELECT j.JadwalID, j.ArmadaID, j.JamJadwal, j.Status FROM DashboardPengirimanJadwal j WHERE ${WHERE_JADWAL}`),
    req().query(`
      SELECT jd.JadwalID, jd.JadwalDetailID, jd.Urutan, CAST(so.IsDeleted AS int) AS SoTerhapus, ${KOLOM_SO}
      FROM DashboardPengirimanJadwal j
      JOIN DashboardPengirimanJadwalDetail jd ON jd.JadwalID = j.JadwalID AND jd.IsDeleted = 0
      JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
      LEFT JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
      WHERE ${WHERE_JADWAL}
    `),
    req().query(`
      SELECT ${KOLOM_SO},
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
             ${JADWAL_KANTONG_10KG_EXPR} AS Qty10KG, ${JADWAL_KANTONG_5KG_EXPR} AS Qty5KG
      FROM SalesOrderDetail sod
      WHERE sod.SalesOrderID IN (${SO_PAPAN})
      GROUP BY sod.SalesOrderID
    `),
    req().query(`SELECT DISTINCT d.SalesOrderID FROM DeliveryOrder d WHERE d.IsDeleted = 0 AND d.SalesOrderID IN (${SO_PAPAN})`),
    diabaikanPromise,
    sumberPromise,
  ]);

  const qtyPer = new Map((qtyRes.recordset as BarisQty[]).map((q) => [q.SalesOrderID, q]));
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
      cadangan: r.IsCadangan === 1,
      jamDiminta: r.DueDate ? new Date(r.DueDate).toISOString() : null,
    };
  }

  const jadwal: JadwalMentah[] = (
    jadwalRes.recordset as { JadwalID: number; ArmadaID: number; JamJadwal: Date; Status: string }[]
  ).map((j) => ({
    jadwalId: j.JadwalID,
    armadaId: j.ArmadaID,
    jam: new Date(j.JamJadwal).toISOString(),
    status: j.Status === "Draft" ? "Draft" : "Terbit",
  }));

  // Stop yang SO-nya sudah di-soft-delete tetap ditampilkan (dan ikut terisi,
  // sama dengan cek kapasitas), tetapi ditandai.
  const stopRows = stopRes.recordset as (BarisSo & {
    JadwalID: number;
    JadwalDetailID: number;
    Urutan: number;
    SoTerhapus: number;
  })[];
  const stops: StopMentah[] = stopRows.map((r) => ({
    ...keMentah(r),
    soTerhapus: r.SoTerhapus === 1,
    jadwalId: r.JadwalID,
    jadwalDetailId: r.JadwalDetailID,
    urutan: r.Urutan,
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
