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

export interface TrenStokHarian {
  tanggal: string;
  stok: number;
}

export interface StokEsRingkasan {
  stokTotal: number;
  alokasiSO: number;
  sisaNonAlokasi: number;
  alokasiPerItem: AlokasiSOPerItem[];
  tren7Hari: TrenHarian[];
  trenStok3Hari: TrenStokHarian[];
  pctAlokasi: number;
}

export async function getStokEsRingkasan(): Promise<StokEsRingkasan> {
  const pool = await getPool();
  const [stokResult, alokasiResult, alokasiDetailResult, trenResult] = await Promise.all([
    pool.request().query(`
      SELECT ISNULL(SUM(SisaQty10KG), 0) AS Total
      FROM DashboardProduksiBatch
      WHERE IsDeleted = 0 AND SisaQty10KG > 0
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
        SELECT TanggalProduksi, SUM(Qty10KG) AS produksi
        FROM DashboardProduksiBatch
        WHERE IsDeleted = 0
          AND TanggalProduksi >= DATEADD(DAY, -6, CAST(GETDATE() AS DATE))
        GROUP BY TanggalProduksi
      ) p ON p.TanggalProduksi = dt.d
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
  ]);

  const stokTotal = (stokResult.recordset[0] as { Total: number }).Total;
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

  // Tren stok 3 hari: hitung mundur dari stok sekarang menggunakan delta harian
  // stok(hari) = stokSekarang + sum(terkirim - produksi) untuk hari-hari setelahnya
  const last3 = tren7Hari.slice(-3);
  const trenStok3Hari: TrenStokHarian[] = [];
  let akkumulasi = stokTotal;
  for (let i = last3.length - 1; i >= 0; i--) {
    trenStok3Hari.unshift({ tanggal: last3[i].tanggal, stok: Math.max(akkumulasi, 0) });
    akkumulasi = akkumulasi + last3[i].terkirim - last3[i].produksi;
  }

  return { stokTotal, alokasiSO, sisaNonAlokasi, alokasiPerItem, tren7Hari, trenStok3Hari, pctAlokasi };
}
