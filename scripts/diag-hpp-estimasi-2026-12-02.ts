import "dotenv/config";
import { getPool } from "../src/lib/db";

// DIAGNOSTIK READ-ONLY: estimasi HPP/biaya yang TIDAK terposting untuk Okt dan Nov 2026, memakai ItemAverage September (terakhir > 0) sebagai pembanding.
async function main() {
  const pool = await getPool();
  const q = async (s: string) => (await pool.request().query(s)).recordset;
  const P = (t: string, r: unknown) => console.log(`== ${t} ==\n${JSON.stringify(r)}`);
  const bln = [["2026-10-01", "2026-11-01", "2026-10"], ["2026-11-01", "2026-12-01", "2026-11"]];
  for (const [a, b, label] of bln) {
    P(`${label}: HPP SI per item (Qty SI aktif x Average Sep)`, await q(`
      SELECT x.ItemID, ROUND(SUM(x.Qty),0) qty, ROUND(av.Average,4) average_sep, ROUND(SUM(x.Qty*av.Average),0) hpp
      FROM SalesInvoiceDetail x JOIN SalesInvoice s ON s.SalesInvoiceID=x.SalesInvoiceID
      JOIN ItemAverage av ON av.ItemID=x.ItemID AND av.Year=2026 AND av.Month=9 AND av.IsDeleted=0
      WHERE s.IsDeleted=0 AND s.TransDate>='${a}' AND s.TransDate<'${b}' GROUP BY x.ItemID, av.Average ORDER BY hpp DESC`));
    P(`${label}: total HPP SI, biaya DO, biaya SR (estimasi)`, await q(`
      SELECT
       (SELECT ROUND(SUM(x.Qty*av.Average),0) FROM SalesInvoiceDetail x JOIN SalesInvoice s ON s.SalesInvoiceID=x.SalesInvoiceID JOIN ItemAverage av ON av.ItemID=x.ItemID AND av.Year=2026 AND av.Month=9 AND av.IsDeleted=0 WHERE s.IsDeleted=0 AND s.TransDate>='${a}' AND s.TransDate<'${b}') hpp_si,
       (SELECT ROUND(SUM(x.Qty*av.Average),0) FROM DeliveryOrderDetail x JOIN DeliveryOrder d ON d.DeliveryOrderID=x.DeliveryOrderID JOIN ItemAverage av ON av.ItemID=x.ItemID AND av.Year=2026 AND av.Month=9 AND av.IsDeleted=0 WHERE d.IsDeleted=0 AND d.TransDate>='${a}' AND d.TransDate<'${b}') biaya_do,
       (SELECT ROUND(SUM(x.Retur*av.Average),0) FROM SalesReturnDetail x JOIN SalesReturn r ON r.SalesReturnID=x.SalesReturnID JOIN ItemAverage av ON av.ItemID=x.ItemID AND av.Year=2026 AND av.Month=9 AND av.IsDeleted=0 WHERE r.IsDeleted=0 AND r.TransDate>='${a}' AND r.TransDate<'${b}') biaya_sr`));
  }
  P("Akun HPP 5xxx: apa yang terposting Sep vs Okt vs Nov (jumlah, bukan per tipe)", await q(`
    SELECT CONVERT(char(7),g.TransDate,120) bln, ROUND(SUM(g.Debit-g.Credit),0) hpp_gl FROM GeneralLedger g JOIN ChartOfAccount c ON c.ChartOfAccountID=g.ChartOfAccountID
    WHERE c.AccountNo LIKE '5%' AND g.TransDate>='2026-09-01' AND g.TransDate<'2026-12-01' GROUP BY CONVERT(char(7),g.TransDate,120) ORDER BY 1`));
  await pool.close();
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
