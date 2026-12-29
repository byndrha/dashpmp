import { getPool } from "@/lib/db";

export interface StokEsRingkasan {
  stokTotal: number;
  alokasiSO: number;
  sisaNonAlokasi: number;
}

export async function getStokEsRingkasan(): Promise<StokEsRingkasan> {
  const pool = await getPool();
  const [stokResult, alokasiResult] = await Promise.all([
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
  ]);

  const stokTotal = (stokResult.recordset[0] as { Total: number }).Total;
  const alokasiSO = Math.round((alokasiResult.recordset[0] as { Alokasi: number }).Alokasi);
  const sisaNonAlokasi = Math.max(stokTotal - alokasiSO, 0);

  return { stokTotal, alokasiSO, sisaNonAlokasi };
}
