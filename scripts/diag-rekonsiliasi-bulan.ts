import "dotenv/config";
import { getPool } from "../src/lib/db";

// DIAGNOSTIK READ-ONLY per bulan:  npx tsx scripts/diag-rekonsiliasi-bulan.ts 2026-11
// (1) pendapatan GL per akun/tipe vs total SI, (2) klasifikasi selisih per voucher SI, (3) duplikat/yatim/basi,
// (4) jurnal TIDAK BALANCE (Debit != Kredit per jurnal), (5) status ItemAverage/closing.
const bulan = process.argv.find((a) => /^\d{4}-\d{2}$/.test(a)) ?? "2026-11";
const [thn, bln] = bulan.split("-").map(Number);
const awal = `${bulan}-01`;
const akhir = bln === 12 ? `${thn + 1}-01-01` : `${thn}-${String(bln + 1).padStart(2, "0")}-01`;

type Rev = { VoucherNo: string; ID: string; dash: number; pend: number };
type Doc = { id: string; voucherNo: string; terhapus: boolean; netto: number };

async function main() {
  const pool = await getPool();
  const q = async <T = Record<string, unknown>>(s: string) => (await pool.request().query(s)).recordset as T[];
  const P = (t: string, r: unknown) => console.log(`== ${t} ==\n${JSON.stringify(r)}`);
  console.log(`BULAN ${bulan} (${awal} s/d <${akhir})`);

  P("1a. Pendapatan GL per akun 4xxx (Kredit-Debit) dan tipe dokumen", await q(`
    SELECT c.AccountNo, g.[Type], COUNT(DISTINCT g.VoucherNo) n_voucher, SUM(g.Credit-g.Debit) net
    FROM GeneralLedger g JOIN ChartOfAccount c ON c.ChartOfAccountID=g.ChartOfAccountID
    WHERE c.AccountNo LIKE '4%' AND g.TransDate>='${awal}' AND g.TransDate<'${akhir}'
    GROUP BY c.AccountNo, g.[Type] ORDER BY c.AccountNo, g.[Type]`));
  P("1b. Total SI aktif (Netto) dan jumlahnya", await q(`SELECT COUNT(*) n_si, SUM(Netto) netto FROM SalesInvoice WHERE IsDeleted=0 AND TransDate>='${awal}' AND TransDate<'${akhir}'`));
  P("1c. Total pendapatan 4xxx GL (semua akun/tipe) vs hanya SI-tipe 4001+4004", await q(`
    SELECT SUM(g.Credit-g.Debit) semua_4xxx,
      SUM(CASE WHEN g.[Type]='SALESINVOICE' AND c.AccountNo IN ('4001','4004') THEN g.Credit-g.Debit ELSE 0 END) si_4001_4004
    FROM GeneralLedger g JOIN ChartOfAccount c ON c.ChartOfAccountID=g.ChartOfAccountID
    WHERE c.AccountNo LIKE '4%' AND g.TransDate>='${awal}' AND g.TransDate<'${akhir}'`));

  // klasifikasi per voucher SI
  const rev = await q<Rev>(`
    SELECT g.VoucherNo, g.ID, MAX(CASE WHEN LEFT(ISNULL(g.Memo,''),9)='[DASHPMP-' THEN 1 ELSE 0 END) dash, SUM(g.Credit-g.Debit) pend
    FROM GeneralLedger g JOIN ChartOfAccount c ON c.ChartOfAccountID=g.ChartOfAccountID
    WHERE g.[Type]='SALESINVOICE' AND c.AccountNo LIKE '4%' AND g.TransDate>='${awal}' AND g.TransDate<'${akhir}'
    GROUP BY g.VoucherNo, g.ID`);
  const docs = await q<Doc>(`SELECT SalesInvoiceID id, VoucherNo voucherNo, IsDeleted terhapus, Netto netto FROM SalesInvoice WHERE TransDate>='${awal}' AND TransDate<'${akhir}'`);
  const perDoc = new Map<string, Doc[]>(); for (const d of docs) perDoc.set(d.voucherNo, [...(perDoc.get(d.voucherNo) ?? []), d]);
  const perRev = new Map<string, Rev[]>(); for (const r of rev) perRev.set(r.VoucherNo, [...(perRev.get(r.VoucherNo) ?? []), r]);
  const kelas: Record<string, { n: number; selisih: number; contoh: string[] }> = {};
  const catat = (k: string, s: number, c: string) => { const x = (kelas[k] ??= { n: 0, selisih: 0, contoh: [] }); x.n++; x.selisih += s; if (x.contoh.length < 5) x.contoh.push(c); };
  for (const v of new Set<string>([...perDoc.keys(), ...perRev.keys()])) {
    const aktif = (perDoc.get(v) ?? []).filter((d) => !d.terhapus);
    const nettoAktif = aktif.reduce((s, d) => s + d.netto, 0);
    const rs = perRev.get(v) ?? [];
    const gl = rs.reduce((s, r) => s + r.pend, 0);
    const sel = gl - nettoAktif;
    if (Math.abs(sel) < 0.5) continue;
    const dashRs = rs.filter((r) => r.dash === 1), erpRs = rs.filter((r) => r.dash !== 1);
    const dashP = dashRs.reduce((s, r) => s + r.pend, 0), erpP = erpRs.reduce((s, r) => s + r.pend, 0);
    const info = `${v} netto=${nettoAktif} gl=${gl} (dash ${dashP} / ERP ${erpP})`;
    if (aktif.length === 0) catat("1. YATIM (tak ada SI aktif)", sel, info);
    else if (rs.length === 0) catat("2. BELUM TERJURNAL (SI aktif tanpa jurnal pendapatan)", sel, info);
    else if (dashRs.length > 0 && erpRs.length > 0) {
      const ok = aktif.length === 1 && erpRs.every((r) => r.ID === aktif[0].id) && Math.abs(erpP - nettoAktif) < 0.5 && dashRs.every((r) => r.ID !== aktif[0].id);
      catat(ok ? "3a. GANDA voucher kembar (ERP benar) -> hapus sisi dashboard" : "3b. GANDA tapi ERP tidak cocok -> tinjau manual", sel, info);
    } else if (dashRs.length > 0) catat("4. BASI (hanya dashboard, nilai != Netto)", sel, info);
    else catat("5. ERP saja, nilai != Netto", sel, info);
  }
  let tot = 0; for (const k of Object.keys(kelas).sort()) { tot += kelas[k].selisih; console.log(k, JSON.stringify({ n: kelas[k].n, selisih_GL_minus_SI: Math.round(kelas[k].selisih), contoh: kelas[k].contoh })); }
  console.log("TOTAL selisih SI-tipe terklasifikasi (GL 4xxx - SI):", Math.round(tot));

  P("3. Asal jurnal (voucher) bulan ini", await q(`
    SELECT g.[Type], CASE WHEN LEFT(ISNULL(g.Memo,''),9)='[DASHPMP-' THEN 'dashboard' ELSE 'ERP/lain' END asal, COUNT(DISTINCT g.VoucherNo) n
    FROM GeneralLedger g WHERE g.TransDate>='${awal}' AND g.TransDate<'${akhir}' AND g.[Type] IN ('DELIVERYORDER','SALESINVOICE','SALESRETURN')
    GROUP BY g.[Type], CASE WHEN LEFT(ISNULL(g.Memo,''),9)='[DASHPMP-' THEN 'dashboard' ELSE 'ERP/lain' END ORDER BY 1,2`));

  P("4. JURNAL TIDAK BALANCE (Debit != Kredit per Type+ID+Voucher), bulan ini", await q(`
    SELECT TOP 60 g.[Type], g.ID, g.VoucherNo, ROUND(SUM(g.Debit),2) debit, ROUND(SUM(g.Credit),2) kredit, ROUND(SUM(g.Debit-g.Credit),2) selisih,
           LEFT(MAX(ISNULL(g.Memo,'')),28) memo
    FROM GeneralLedger g WHERE g.TransDate>='${awal}' AND g.TransDate<'${akhir}'
    GROUP BY g.[Type], g.ID, g.VoucherNo HAVING ABS(SUM(g.Debit-g.Credit)) > 0.01 ORDER BY ABS(SUM(g.Debit-g.Credit)) DESC`));
  P("4b. Ringkas tidak-balance per Type", await q(`
    SELECT x.[Type], COUNT(*) n_jurnal, ROUND(SUM(x.s),2) total_selisih FROM (
      SELECT g.[Type], g.ID, g.VoucherNo, SUM(g.Debit-g.Credit) s FROM GeneralLedger g WHERE g.TransDate>='${awal}' AND g.TransDate<'${akhir}'
      GROUP BY g.[Type], g.ID, g.VoucherNo HAVING ABS(SUM(g.Debit-g.Credit)) > 0.01) x GROUP BY x.[Type]`));
  P("5. ItemAverage per bulan (closing)", await q(`SELECT Year, Month, COUNT(*) n, MAX(ModifiedDate) md FROM ItemAverage WHERE Year=${thn} AND Month>=${Math.max(bln - 1, 1)} GROUP BY Year, Month ORDER BY Month`));
  P("6. Saldo 1399 (total, s/d akhir bulan, net bulan)", await q(`
    SELECT SUM(CASE WHEN g.TransDate<'${akhir}' THEN g.Debit-g.Credit ELSE 0 END) sampai_akhir_bulan,
           SUM(CASE WHEN g.TransDate>='${awal}' AND g.TransDate<'${akhir}' THEN g.Debit-g.Credit ELSE 0 END) net_bulan
    FROM GeneralLedger g JOIN ChartOfAccount c ON c.ChartOfAccountID=g.ChartOfAccountID WHERE c.AccountNo='1399'`));
  await pool.close();
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
