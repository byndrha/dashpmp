// Sekali jalan per tenant, SETELAH scripts/create-pengiriman-tiba-table.ts:
// pengiriman lama yang berangkat tanpa Cek Datang, padahal armadanya sudah
// Cek Berangkat lagi sesudahnya, dicatat Tiba OTOMATIS dengan aturan yang
// sama dengan Cek Berangkat baru (catatTibaOtomatisSemua). Pengiriman
// terakhir tiap armada yang belum ada Cek Berangkat sesudahnya tidak
// disentuh (bisa jadi masih di jalan). Idempoten.
//
// Default = pratinjau (rollback). Tulis sungguhan dengan --tulis:
//   npx tsx scripts/backfill-pengiriman-tiba.ts [--tulis]
//   DEPLOYMENT_HOLDING_KODE=demo ESKRISTAL_PERUSAHAAN_KODE=demokristal npx tsx scripts/backfill-pengiriman-tiba.ts [--tulis]
import "dotenv/config";
import { getPool, sql } from "../src/lib/db";
import { catatTibaOtomatisSemua } from "../src/lib/queries/pengiriman-tiba";

async function main() {
  const tulis = process.argv.includes("--tulis");
  const pool = await getPool();
  const db = (await pool.request().query(`SELECT DB_NAME() AS db`)).recordset[0].db as string;
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const n = await catatTibaOtomatisSemua(tx);
    const r = await new sql.Request(tx).query(`
      SELECT a.Nama AS Armada, COUNT(*) AS Jumlah,
        SUM(CASE WHEN t.JamTiba = DATEADD(MINUTE, j.DurasiMenit, j.JamAktualBerangkat) THEN 1 ELSE 0 END) AS PakaiEstimasi,
        MIN(j.JamAktualBerangkat) AS BerangkatTerlama, MAX(j.JamAktualBerangkat) AS BerangkatTerbaru
      FROM DashboardPengirimanTiba t
      JOIN DashboardPengirimanJadwal j ON j.JadwalID = t.JadwalID
      JOIN DashboardArmada a ON a.ArmadaID = j.ArmadaID
      WHERE t.Sumber = 'OTOMATIS' AND t.DicatatPada >= DATEADD(MINUTE, -5, GETDATE())
      GROUP BY a.Nama ORDER BY a.Nama
    `);
    console.log(`${db}: ${n} pengiriman dicatat tiba otomatis.`);
    console.table(r.recordset);
    if (tulis) {
      await tx.commit();
      console.log("DITULIS.");
    } else {
      await tx.rollback();
      console.log("Pratinjau saja (rollback). Jalankan dengan --tulis untuk menyimpan.");
    }
  } catch (e) {
    await tx.rollback();
    throw e;
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
