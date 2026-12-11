import "dotenv/config";
import { getPool } from "../src/lib/db";

// DIAGNOSTIK READ-ONLY: nilai ItemAverage per bulan (apakah closing biaya sudah menghitung rata-rata?) + sampel item.
async function main() {
  const pool = await getPool();
  const q = async (s: string) => (await pool.request().query(s)).recordset;
  const P = (t: string, r: unknown) => console.log(`== ${t} ==\n${JSON.stringify(r)}`);
  P("1. Ringkasan ItemAverage per bulan", await q(`
    SELECT Year, Month, COUNT(*) n_baris, SUM(CASE WHEN Average>0 THEN 1 ELSE 0 END) n_positif, ROUND(MAX(Average),2) maks, CONVERT(char(16),MAX(ModifiedDate),120) diubah
    FROM ItemAverage WHERE IsDeleted=0 AND Year=2026 AND Month>=8 GROUP BY Year, Month ORDER BY Month`));
  P("2. Sampel per item (Sep-Des)", await q(`
    SELECT a.ItemID, a.Month, ROUND(a.Average,4) average, a.IsDeleted FROM ItemAverage a WHERE a.Year=2026 AND a.Month>=9 AND a.ItemID IN ('019','0110','0111','0112') ORDER BY a.ItemID, a.Month`));
  P("3. Kolom lain di ItemAverage (struktur)", await q(`SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME='ItemAverage' ORDER BY ORDINAL_POSITION`));
  P("4. Contoh baris Oktober (semua kolom, 3 baris)", await q(`SELECT TOP 3 * FROM ItemAverage WHERE Year=2026 AND Month=10 AND IsDeleted=0`));
  P("5. Contoh jurnal dashboard Desember (DO) baris biaya nol", await q(`
    SELECT TOP 4 g.VoucherNo, g.[Type], c.AccountNo, g.Debit, g.Credit, LEFT(g.Memo,40) memo
    FROM GeneralLedger g JOIN ChartOfAccount c ON c.ChartOfAccountID=g.ChartOfAccountID
    WHERE g.[Type]='DELIVERYORDER' AND g.TransDate>='2026-12-01' ORDER BY g.TransDate DESC`));
  await pool.close();
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
