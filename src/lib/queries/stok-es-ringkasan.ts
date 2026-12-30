import { getPool } from "@/lib/db";

export interface AlokasiSOPerItem {
  itemId: string;
  nama: string;
  sisa: number;
}

export interface TrenHarian {
  tanggal: string;
  produksi: number;
  terkirim: number;
}

export interface TitikStok6Jam {
  /** Jam dinding WIB, "YYYY-MM-DD HH:mm"; null = titik "sekarang". */
  waktu: string | null;
  stok: number;
}

export interface StokEsRingkasan {
  /** Setara kantong 10KG (kantong 5KG dihitung 0,5). */
  stokTotal: number;
  /** Kantong 10KG asli di pallet. */
  stok10KG: number;
  /** Kantong 5KG asli di pallet. */
  stok5KG: number;
  alokasiSO: number;
  sisaNonAlokasi: number;
  alokasiPerItem: AlokasiSOPerItem[];
  tren7Hari: TrenHarian[];
  trenStok5Hari: TitikStok6Jam[];
  pctAlokasi: number;
}

// Di pallet varian 5kg kolom Qty10KG/SisaQty10KG (nama historis) bersatuan
// kantong 5kg, jadi setiap penjumlahan gabungan dikali faktor ini. Query yang
// memakainya wajib JOIN DashboardProduksiPalletPosisi dengan alias p.
const FAKTOR_10KG = "CASE WHEN p.Varian = '5kg' THEN 0.5 ELSE 1 END";

// Stok cold storage pada 20 batas 6-jam terakhir (00/06/12/18 WIB, 5 hari),
// dihitung mundur dari log pergerakan pallet yang sebenarnya:
//   stok(T) = sisa sekarang + diambil setelah T - masuk pallet setelah T
// Sengaja BUKAN dari DeliveryOrder: TransDate tidak memuat jam muat nyata, dan
// kantong 5kg / es yang belum dipallet tidak pernah mengurangi stok pallet.
// Semua kolom waktu di sini diisi GETDATE() server (UTC), jadi batas WIB
// digeser -7 jam. Dicocokkan 2026-12-29 dengan 20 snapshot akhir shift
// (DashboardLaporanShiftStokEsSnapshot): 17 persis sama, sisanya selisih
// 40-115 kantong.
async function getTrenStokPer6Jam(): Promise<TitikStok6Jam[]> {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      WITH batas AS (
        SELECT DATEADD(HOUR,
          DATEDIFF(HOUR, 0, DATEADD(HOUR, 7, GETUTCDATE())) / 6 * 6 - v.number * 6, 0) AS wib
        FROM master.dbo.spt_values v
        WHERE v.type = 'P' AND v.number BETWEEN 0 AND 19
      ),
      gerak AS (
        SELECT b.TanggalProduksi AS waktu, -b.Qty10KG * ${FAKTOR_10KG} AS qty
        FROM DashboardProduksiBatch b
        JOIN DashboardProduksiPalletPosisi p ON p.PosisiID = b.PosisiID
        WHERE b.IsDeleted = 0 AND b.TanggalProduksi >= DATEADD(DAY, -6, GETUTCDATE())
        UNION ALL
        SELECT d.ModifiedDate, d.Qty10KGDiambil * ${FAKTOR_10KG}
        FROM DashboardProduksiMuatanDetail d
        JOIN DashboardProduksiBatch b ON b.BatchID = d.BatchID AND b.IsDeleted = 0
        JOIN DashboardProduksiPalletPosisi p ON p.PosisiID = b.PosisiID
        WHERE d.ModifiedDate >= DATEADD(DAY, -6, GETUTCDATE())
        UNION ALL
        SELECT ta.CreatedDate, ta.Qty * ${FAKTOR_10KG}
        FROM DashboardTakeAwayAlokasi ta
        JOIN DashboardProduksiBatch b ON b.BatchID = ta.BatchID AND b.IsDeleted = 0
        JOIN DashboardProduksiPalletPosisi p ON p.PosisiID = b.PosisiID
        WHERE ta.SumberTipe = 'BATCH' AND ta.CreatedDate >= DATEADD(DAY, -6, GETUTCDATE())
        UNION ALL
        -- Muatan armada 5KG dari pallet (BatchID NULL = dari Kualitas, tidak
        -- pernah mengurangi stok pallet).
        SELECT aa.CreatedDate, aa.Qty * ${FAKTOR_10KG}
        FROM DashboardArmadaAlokasi aa
        JOIN DashboardProduksiBatch b ON b.BatchID = aa.BatchID AND b.IsDeleted = 0
        JOIN DashboardProduksiPalletPosisi p ON p.PosisiID = b.PosisiID
        WHERE aa.CreatedDate >= DATEADD(DAY, -6, GETUTCDATE())
      )
      SELECT CONVERT(VARCHAR(16), batas.wib, 120) AS waktu,
        (SELECT ISNULL(SUM(b.SisaQty10KG * ${FAKTOR_10KG}), 0)
         FROM DashboardProduksiBatch b
         JOIN DashboardProduksiPalletPosisi p ON p.PosisiID = b.PosisiID
         WHERE b.IsDeleted = 0 AND b.SisaQty10KG > 0)
        + ISNULL(SUM(g.qty), 0) AS stok
      FROM batas
      LEFT JOIN gerak g ON g.waktu > DATEADD(HOUR, -7, batas.wib)
      GROUP BY batas.wib
      ORDER BY batas.wib ASC
    `);
    return (result.recordset as { waktu: string; stok: number }[]).map((r) => ({
      waktu: r.waktu,
      stok: Math.max(Math.round(r.stok), 0),
    }));
  } catch (err) {
    // Sparkline hanya pelengkap: jangan sampai menjatuhkan seluruh panel stok.
    console.error("[stok-es] gagal menghitung tren stok per 6 jam", err);
    return [];
  }
}

export async function getStokEsRingkasan(): Promise<StokEsRingkasan> {
  const pool = await getPool();
  const [stokResult, alokasiResult, alokasiDetailResult, trenResult, trenStok5Hari] = await Promise.all([
    pool.request().query(`
      SELECT p.Varian, SUM(b.SisaQty10KG) AS Total
      FROM DashboardProduksiBatch b
      JOIN DashboardProduksiPalletPosisi p ON p.PosisiID = b.PosisiID
      WHERE b.IsDeleted = 0 AND b.SisaQty10KG > 0
      GROUP BY p.Varian
    `),
    pool.request().query(`
      SELECT ISNULL(SUM(
        CASE WHEN sod.ItemID IN ('0111','0113') THEN (sod.Qty - ISNULL(d.Delivered, 0)) * 0.5
             ELSE (sod.Qty - ISNULL(d.Delivered, 0))
        END
      ), 0) AS Alokasi
      FROM SalesOrder so
      JOIN SalesOrderDetail sod ON sod.SalesOrderID = so.SalesOrderID
      LEFT JOIN (
        SELECT dod.SalesOrderDetailID, SUM(dod.Delivered) AS Delivered
        FROM DeliveryOrderDetail dod
        JOIN DeliveryOrder do2 ON do2.DeliveryOrderID = dod.DeliveryOrderID AND do2.IsDeleted = 0
        GROUP BY dod.SalesOrderDetailID
      ) d ON d.SalesOrderDetailID = sod.SalesOrderDetailID
      WHERE so.IsDeleted = 0
        AND so.IsClosed = 0
        AND so.TransDate >= DATEADD(DAY, -30, GETDATE())
        AND (sod.Qty - ISNULL(d.Delivered, 0)) > 0
        AND sod.ItemID IN ('019','0111','0110','0113')
    `),
    pool.request().query(`
      SELECT sod.ItemID AS itemId, i.Name AS nama,
        SUM(sod.Qty - ISNULL(d.Delivered, 0)) AS sisa
      FROM SalesOrder so
      JOIN SalesOrderDetail sod ON sod.SalesOrderID = so.SalesOrderID
      JOIN Item i ON i.ItemID = sod.ItemID
      LEFT JOIN (
        SELECT dod.SalesOrderDetailID, SUM(dod.Delivered) AS Delivered
        FROM DeliveryOrderDetail dod
        JOIN DeliveryOrder do2 ON do2.DeliveryOrderID = dod.DeliveryOrderID AND do2.IsDeleted = 0
        GROUP BY dod.SalesOrderDetailID
      ) d ON d.SalesOrderDetailID = sod.SalesOrderDetailID
      WHERE so.IsDeleted = 0
        AND so.IsClosed = 0
        AND so.TransDate >= DATEADD(DAY, -30, GETDATE())
        AND (sod.Qty - ISNULL(d.Delivered, 0)) > 0
        AND sod.ItemID IN ('019','0111','0110','0113')
      GROUP BY sod.ItemID, i.Name
      ORDER BY sisa DESC
    `),
    pool.request().query(`
      SELECT
        CONVERT(VARCHAR(10), dt.d, 23) AS tanggal,
        ISNULL(p.produksi, 0) AS produksi,
        ISNULL(k.terkirim, 0) AS terkirim
      FROM (
        SELECT DATEADD(DAY, -v.number, CAST(GETDATE() AS DATE)) AS d
        FROM master.dbo.spt_values v
        WHERE v.type = 'P' AND v.number BETWEEN 0 AND 6
      ) dt
      LEFT JOIN (
        -- TanggalLabel (DATE), bukan TanggalProduksi: yang terakhir itu waktu
        -- input lengkap dengan jam (UTC) sehingga tidak pernah sama dengan dt.d.
        -- TanggalLabel juga berganti hari pukul 14:00 WIB, sama dengan TransDate DO.
        SELECT b.TanggalLabel, SUM(b.Qty10KG * ${FAKTOR_10KG}) AS produksi
        FROM DashboardProduksiBatch b
        JOIN DashboardProduksiPalletPosisi p ON p.PosisiID = b.PosisiID
        WHERE b.IsDeleted = 0
          AND b.TanggalLabel >= DATEADD(DAY, -6, CAST(GETDATE() AS DATE))
        GROUP BY b.TanggalLabel
      ) p ON p.TanggalLabel = dt.d
      LEFT JOIN (
        SELECT CAST(do2.TransDate AS DATE) AS tgl,
          SUM(CASE WHEN dod.ItemID IN ('0111','0113') THEN CAST(dod.Delivered AS FLOAT) * 0.5
               ELSE dod.Delivered END) AS terkirim
        FROM DeliveryOrder do2
        JOIN DeliveryOrderDetail dod ON dod.DeliveryOrderID = do2.DeliveryOrderID
        WHERE do2.IsDeleted = 0
          AND do2.TransDate >= DATEADD(DAY, -6, CAST(GETDATE() AS DATE))
          AND dod.ItemID IN ('019','0111','0110','0113')
        GROUP BY CAST(do2.TransDate AS DATE)
      ) k ON k.tgl = dt.d
      ORDER BY dt.d ASC
    `),
    getTrenStokPer6Jam(),
  ]);

  const stokPerVarian = stokResult.recordset as { Varian: string; Total: number }[];
  const stok10KG = stokPerVarian.find((r) => r.Varian === "10kg")?.Total ?? 0;
  const stok5KG = stokPerVarian.find((r) => r.Varian === "5kg")?.Total ?? 0;
  const stokTotal = stok10KG + Math.round(stok5KG * 0.5);
  const alokasiSO = Math.round((alokasiResult.recordset[0] as { Alokasi: number }).Alokasi);
  const sisaNonAlokasi = Math.max(stokTotal - alokasiSO, 0);

  const alokasiPerItem: AlokasiSOPerItem[] = alokasiDetailResult.recordset.map(
    (r: { itemId: string; nama: string; sisa: number }) => ({
      itemId: r.itemId,
      nama: r.nama,
      sisa: r.sisa,
    }),
  );

  const tren7Hari: TrenHarian[] = trenResult.recordset.map(
    (r: { tanggal: string; produksi: number; terkirim: number }) => ({
      tanggal: r.tanggal,
      produksi: Math.round(r.produksi),
      terkirim: Math.round(r.terkirim),
    }),
  );

  const pctAlokasi = stokTotal > 0 ? Math.round((alokasiSO / stokTotal) * 100) : 0;

  return {
    stokTotal,
    stok10KG,
    stok5KG,
    alokasiSO,
    sisaNonAlokasi,
    alokasiPerItem,
    tren7Hari,
    // Tanpa riwayat, satu titik "sekarang" saja bukan tren.
    trenStok5Hari: trenStok5Hari.length > 0 ? [...trenStok5Hari, { waktu: null, stok: stokTotal }] : [],
    pctAlokasi,
  };
}
