import "dotenv/config";
import { getPool } from "../src/lib/db";

// DIAGNOSTIK READ-ONLY: komposisi GL per tipe dokumen dan akun untuk satu bulan + uji silang dengan dokumen sumber.
// npx tsx scripts/diag-akun-bulan.ts 2026-11
const bulan = process.argv.find((a) => /^\d{4}-\d{2}$/.test(a)) ?? "2026-11";
const [thn, bln] = bulan.split("-").map(Number);
const awal = `${bulan}-01`;
const akhir = bln === 12 ? `${thn + 1}-01-01` : `${thn}-${String(bln + 1).padStart(2, "0")}-01`;

async function main() {
  const pool = await getPool();
  const q = async (s: string) => (await pool.request().query(s)).recordset;
  const P = (t: string, r: unknown) => console.log(`== ${t} ==\n${JSON.stringify(r)}`);
  console.log(`BULAN ${bulan}`);

  P("A. GL per tipe dokumen x akun (Debit, Kredit, jumlah voucher)", await q(`
    SELECT g.[Type], c.AccountNo, ROUND(SUM(g.Debit),2) debit, ROUND(SUM(g.Credit),2) kredit, COUNT(DISTINCT g.VoucherNo) n_voucher
    FROM GeneralLedger g JOIN ChartOfAccount c ON c.ChartOfAccountID=g.ChartOfAccountID
    WHERE g.TransDate>='${awal}' AND g.TransDate<'${akhir}' GROUP BY g.[Type], c.AccountNo ORDER BY g.[Type], c.AccountNo`));
  P("B. Dokumen sumber bulan ini (aktif): jumlah dan nilai", await q(`
    SELECT 'SI' dok, COUNT(*) n, SUM(Netto) nilai, SUM(CASE WHEN Netto=0 THEN 1 ELSE 0 END) n_nol FROM SalesInvoice WHERE IsDeleted=0 AND TransDate>='${awal}' AND TransDate<'${akhir}'
    UNION ALL SELECT 'DO', COUNT(*), NULL, NULL FROM DeliveryOrder WHERE IsDeleted=0 AND TransDate>='${awal}' AND TransDate<'${akhir}'
    UNION ALL SELECT 'SR', COUNT(*), NULL, NULL FROM SalesReturn WHERE IsDeleted=0 AND TransDate>='${awal}' AND TransDate<'${akhir}'`));
  P("C. Tanggal batas: pendapatan 4xxx per hari di ujung bulan dan awal bulan berikut", await q(`
    SELECT CONVERT(char(10),g.TransDate,120) tgl, ROUND(SUM(g.Credit-g.Debit),0) pendapatan, COUNT(DISTINCT g.VoucherNo) n
    FROM GeneralLedger g JOIN ChartOfAccount c ON c.ChartOfAccountID=g.ChartOfAccountID
    WHERE c.AccountNo LIKE '4%' AND g.TransDate>=DATEADD(day,-3,'${akhir}') AND g.TransDate<DATEADD(day,3,'${akhir}')
    GROUP BY CONVERT(char(10),g.TransDate,120) ORDER BY 1`));
  P("D. Uji silang per SI bulan ini: piutang 1301 (debit) = Netto?", await q(`
    WITH k AS (SELECT g.VoucherNo, SUM(CASE WHEN c.AccountNo='1301' THEN g.Debit-g.Credit ELSE 0 END) piutang FROM GeneralLedger g JOIN ChartOfAccount c ON c.ChartOfAccountID=g.ChartOfAccountID
               WHERE g.[Type]='SALESINVOICE' AND g.TransDate>='${awal}' AND g.TransDate<'${akhir}' GROUP BY g.VoucherNo)
    SELECT COUNT(*) n_si_dibandingkan, SUM(CASE WHEN ABS(ISNULL(k.piutang,0)-s.Netto)>0.5 THEN 1 ELSE 0 END) n_beda, ROUND(SUM(CASE WHEN ABS(ISNULL(k.piutang,0)-s.Netto)>0.5 THEN ISNULL(k.piutang,0)-s.Netto ELSE 0 END),2) selisih_total
    FROM SalesInvoice s LEFT JOIN k ON k.VoucherNo=s.VoucherNo WHERE s.IsDeleted=0 AND s.Netto<>0 AND s.TransDate>='${awal}' AND s.TransDate<'${akhir}'`));
  P("E. Contoh SI dengan piutang 1301 != Netto (maks 15)", await q(`
    WITH k AS (SELECT g.VoucherNo, SUM(CASE WHEN c.AccountNo='1301' THEN g.Debit-g.Credit ELSE 0 END) piutang FROM GeneralLedger g JOIN ChartOfAccount c ON c.ChartOfAccountID=g.ChartOfAccountID
               WHERE g.[Type]='SALESINVOICE' AND g.TransDate>='${awal}' AND g.TransDate<'${akhir}' GROUP BY g.VoucherNo)
    SELECT TOP 15 s.VoucherNo, s.Netto, ISNULL(k.piutang,0) piutang_1301, ISNULL(k.piutang,0)-s.Netto selisih
    FROM SalesInvoice s LEFT JOIN k ON k.VoucherNo=s.VoucherNo WHERE s.IsDeleted=0 AND s.Netto<>0 AND s.TransDate>='${awal}' AND s.TransDate<'${akhir}' AND ABS(ISNULL(k.piutang,0)-s.Netto)>0.5
    ORDER BY ABS(ISNULL(k.piutang,0)-s.Netto) DESC`));
  await pool.close();
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
