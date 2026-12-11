import "dotenv/config";
import { getPool } from "../src/lib/db";

// DIAGNOSTIK READ-ONLY: di mana HPP (5xxx), persediaan (14xx) dan 1399 diposting per bulan (tipe dokumen), + HPP yang SEHARUSNYA.
async function main() {
  const pool = await getPool();
  const q = async (s: string) => (await pool.request().query(s)).recordset;
  const P = (t: string, r: unknown) => console.log(`== ${t} ==\n${JSON.stringify(r)}`);

  P("1. Akun 5xxx / 14xx / 1399: debit-kredit per bulan dan tipe dokumen (Sep-Des 2026)", await q(`
    SELECT CONVERT(char(7),g.TransDate,120) bln, g.[Type], CASE WHEN c.AccountNo='1399' THEN '1399' WHEN c.AccountNo LIKE '5%' THEN '5xxx HPP' ELSE '14xx persediaan' END grup,
           COUNT(DISTINCT g.VoucherNo) n_voucher, ROUND(SUM(g.Debit),0) debit, ROUND(SUM(g.Credit),0) kredit
    FROM GeneralLedger g JOIN ChartOfAccount c ON c.ChartOfAccountID=g.ChartOfAccountID
    WHERE g.TransDate>='2026-09-01' AND (c.AccountNo='1399' OR c.AccountNo LIKE '5%' OR c.AccountNo LIKE '14%')
    GROUP BY CONVERT(char(7),g.TransDate,120), g.[Type], CASE WHEN c.AccountNo='1399' THEN '1399' WHEN c.AccountNo LIKE '5%' THEN '5xxx HPP' ELSE '14xx persediaan' END
    ORDER BY 1,2,3`));

  P("2. HPP yang seharusnya per bulan = SUM(Qty SI aktif x ItemAverage bulan itu) dan biaya DO", await q(`
    SELECT '2026-11' bln,
      ROUND((SELECT SUM(x.Qty*a.Average) FROM SalesInvoiceDetail x JOIN SalesInvoice s ON s.SalesInvoiceID=x.SalesInvoiceID JOIN ItemAverage a ON a.ItemID=x.ItemID AND a.Year=2026 AND a.Month=11 AND a.IsDeleted=0
             WHERE s.IsDeleted=0 AND s.TransDate>='2026-11-01' AND s.TransDate<'2026-12-01'),0) hpp_si,
      ROUND((SELECT SUM(x.Qty*a.Average) FROM DeliveryOrderDetail x JOIN DeliveryOrder d ON d.DeliveryOrderID=x.DeliveryOrderID JOIN ItemAverage a ON a.ItemID=x.ItemID AND a.Year=2026 AND a.Month=11 AND a.IsDeleted=0
             WHERE d.IsDeleted=0 AND d.TransDate>='2026-11-01' AND d.TransDate<'2026-12-01'),0) biaya_do
    UNION ALL SELECT '2026-10',
      ROUND((SELECT SUM(x.Qty*a.Average) FROM SalesInvoiceDetail x JOIN SalesInvoice s ON s.SalesInvoiceID=x.SalesInvoiceID JOIN ItemAverage a ON a.ItemID=x.ItemID AND a.Year=2026 AND a.Month=10 AND a.IsDeleted=0
             WHERE s.IsDeleted=0 AND s.TransDate>='2026-10-01' AND s.TransDate<'2026-11-01'),0),
      ROUND((SELECT SUM(x.Qty*a.Average) FROM DeliveryOrderDetail x JOIN DeliveryOrder d ON d.DeliveryOrderID=x.DeliveryOrderID JOIN ItemAverage a ON a.ItemID=x.ItemID AND a.Year=2026 AND a.Month=10 AND a.IsDeleted=0
             WHERE d.IsDeleted=0 AND d.TransDate>='2026-10-01' AND d.TransDate<'2026-11-01'),0)`));
  P("3. Jenis dokumen/tipe GL yang ada di GL sejak 1 Okt (cek tipe lain tempat biaya mungkin diposting)", await q(`
    SELECT g.[Type], COUNT(DISTINCT g.VoucherNo) n_voucher, MIN(CONVERT(char(10),g.TransDate,120)) dari, MAX(CONVERT(char(10),g.TransDate,120)) sampai
    FROM GeneralLedger g WHERE g.TransDate>='2026-10-01' GROUP BY g.[Type] ORDER BY n_voucher DESC`));
  await pool.close();
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
