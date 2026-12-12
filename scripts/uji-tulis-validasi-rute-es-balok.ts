// Uji fungsi tulis Validasi Rute Es Balok pada DB produksi PMPutra —
// SELURUHNYA di dalam SATU transaksi yang SELALU di-ROLLBACK (tidak pernah
// commit). Setelah rollback, jumlah baris audit dan baris yang disentuh
// dibandingkan dengan keadaan sebelum uji.
//
// Usage: npx tsx scripts/uji-tulis-validasi-rute-es-balok.ts
import "dotenv/config";
import sql from "mssql";
import { getCompanyPool } from "../src/lib/db-company";
import { AppError } from "../src/lib/action-result";
import {
  bacaDetailRit,
  bacaPesananMentah,
  getPesananBelumTerjadwal,
  getRitValidasi,
  hitungVersiPesanan,
  hitungVersiRit,
  qtyDariBaris,
  sqlModified,
  type Penjalan,
} from "../src/lib/queries/validasi-rute-es-balok";
import {
  keluarkanPesanan,
  pindahPesanan,
  samakanQtyPesanan,
  tambahPesanan,
  tandaiSelesaiMuat,
} from "../src/lib/queries/validasi-rute-es-balok-tulis";
import { hitungSamakanQty, idDetailBerikut } from "../src/lib/validasi-rute-es-balok/aturan";

const KODE = "pmputra" as const;
const OLEH = { id: "uji-validasi-rute-es-balok", nama: "Uji otomatis (rollback)" };

function tanggalKemarinWib(): string {
  const wib = new Date(Date.now() + 7 * 3600_000);
  wib.setUTCDate(wib.getUTCDate() - 1);
  return wib.toISOString().slice(0, 10);
}

function pastikan(kondisi: unknown, pesan: string): asserts kondisi {
  if (!kondisi) throw new Error(`ASSERT GAGAL: ${pesan}`);
}

async function harusDitolak(fn: () => Promise<unknown>, potongan: string): Promise<string> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof AppError && e.message.includes(potongan)) return e.message;
    throw new Error(`ditolak dengan galat yang salah: ${e instanceof Error ? e.message : String(e)}`);
  }
  throw new Error(`tidak ditolak (diharapkan "${potongan}")`);
}

async function versiRitSekarang(p: Penjalan, ritId: string): Promise<string> {
  const r = await p
    .request()
    .input("id", sql.VarChar(16), ritId)
    .query(`SELECT ${sqlModified("ModifiedDate")} AS Modified FROM PMP_Penjadwalan WHERE PenjadwalanID = @id`);
  return hitungVersiRit((r.recordset as { Modified: unknown }[])[0]?.Modified, await bacaDetailRit(p, ritId));
}

async function jumlahAudit(p: Penjalan): Promise<number> {
  const r = await p.request().query(`SELECT COUNT(*) AS N FROM DashboardErpAuditBalok`);
  return Number((r.recordset as { N: number }[])[0].N);
}

async function detailPesanan(p: Penjalan, pemesananId: string) {
  const r = await p
    .request()
    .input("p", sql.VarChar(16), pemesananId)
    .query(`
      SELECT PenjadwalanDetailID AS id, PenjadwalanID AS rit, ISNULL(IsDeleted, 0) AS hapus,
             CONVERT(varchar(20), CAST([Timestamp] AS binary(8)), 1) AS stempel
      FROM PMP_PenjadwalanDetail WHERE PemesananID = @p ORDER BY PenjadwalanDetailID
    `);
  return r.recordset as { id: string; rit: string | null; hapus: boolean; stempel: string }[];
}

async function maksDetail(p: Penjalan): Promise<string | null> {
  const r = await p.request().query(`
    SELECT MAX(CAST(SUBSTRING(PenjadwalanDetailID, 3, 20) AS BIGINT)) AS Maks
    FROM PMP_PenjadwalanDetail WHERE LEFT(PenjadwalanDetailID, 2) = '01'
  `);
  const m = (r.recordset as { Maks: unknown }[])[0]?.Maks;
  return m == null ? null : String(m);
}

/** Potret semua yang mungkin disentuh uji — dibandingkan sebelum vs sesudah rollback. */
async function potret(p: Penjalan, ritIds: string[], pesananIds: string[]) {
  const satu = async (q: string, id: string) =>
    (await p.request().input("id", sql.VarChar(16), id).query(q)).recordset;
  const hasil: Record<string, unknown> = {
    audit: await jumlahAudit(p),
    maksDetail: await maksDetail(p),
  };
  for (const r of ritIds) {
    hasil[`versiRit:${r}`] = await versiRitSekarang(p, r);
    hasil[`selesaiMuat:${r}`] = await satu(`SELECT * FROM DashboardPengirimanSelesaiMuatBalok WHERE PenjadwalanID = @id`, r);
  }
  for (const id of pesananIds) {
    const [m] = await bacaPesananMentah(p, [id]);
    hasil[`pesanan:${id}`] = m ? { versi: hitungVersiPesanan(m), JumlahPesanan: m.JumlahPesanan, AlasanBeda: m.AlasanBedaRealisasi, BalokKecilTotal: m.BalokKecilTotal, BalokBesarTotal: m.BalokBesarTotal } : null;
    hasil[`detail:${id}`] = await detailPesanan(p, id);
    hasil[`salinan:${id}`] = await satu(`SELECT * FROM DashboardPemesananSalinanBalok WHERE PemesananID = @id`, id);
    hasil[`alasan:${id}`] = await satu(`SELECT * FROM DashboardPemesananAlasanBedaBalok WHERE PemesananID = @id`, id);
  }
  return JSON.stringify(hasil, null, 1);
}

(async () => {
  const pool = await getCompanyPool(KODE, "utama");
  const db = (await pool.request().query(`SELECT DB_NAME() AS db`)).recordset[0].db;
  pastikan(db === "FINAC_ES_PO", `DB_NAME()=${db}, diharapkan FINAC_ES_PO`);
  const tanggal = tanggalKemarinWib();
  console.log(`DB ${db}, tanggal uji ${tanggal}`);

  // --- Pilih data (baca-saja, di luar transaksi) ---------------------------
  const ritRes = await pool
    .request()
    .input("tgl", sql.Date, tanggal)
    .query(`
      SELECT j.PenjadwalanID FROM PMP_Penjadwalan j
      WHERE ISNULL(j.IsDeleted, 0) = 0 AND CAST(j.Tanggal AS DATE) = @tgl
        AND NOT EXISTS (SELECT 1 FROM DashboardPengirimanSelesaiMuatBalok m WHERE m.PenjadwalanID = j.PenjadwalanID AND m.DibatalkanPada IS NULL)
      ORDER BY j.NoDokumen
    `);
  const ritIds = (ritRes.recordset as { PenjadwalanID: string }[]).map((r) => r.PenjadwalanID);
  pastikan(ritIds.length >= 2, "butuh ≥2 rit tanggal kemarin tanpa Selesai Muat");

  let ritA: Awaited<ReturnType<typeof getRitValidasi>> | null = null;
  let p1 = "";
  let p2 = "";
  for (const id of ritIds) {
    const r = await getRitValidasi(KODE, id);
    // Pesanan bersih: tepat satu baris detail (aktif) di seluruh tabel.
    const bersih: string[] = [];
    for (const p of r.pesanan) {
      const d = await detailPesanan(pool, p.id);
      if (d.length === 1 && !d[0].hapus) bersih.push(p.id);
      if (bersih.length === 2) break;
    }
    if (bersih.length === 2) {
      ritA = r;
      [p1, p2] = bersih;
      break;
    }
  }
  pastikan(ritA, "tidak ada rit dengan ≥2 pesanan bersih");
  const A = ritA.id;
  const B = ritIds.find((id) => id !== A) as string;
  // Langkah 8 butuh pesanan tanpa baris detail sama sekali. Bila kemarin tak
  // ada, mundur hingga 7 hari untuk tanggal yang punya pesanan seperti itu
  // dan rit tanpa Selesai Muat (rit tujuan INSERT).
  let p8: string | null = null;
  let rit8: string | null = null;
  for (let mundur = 0; mundur < 8 && !p8; mundur++) {
    const tgl = new Date(`${tanggal}T00:00:00Z`);
    tgl.setUTCDate(tgl.getUTCDate() - mundur);
    const t8 = tgl.toISOString().slice(0, 10);
    let kandidat: string | null = null;
    for (const p of await getPesananBelumTerjadwal(KODE, t8)) {
      if ((await detailPesanan(pool, p.id)).length === 0) {
        kandidat = p.id;
        break;
      }
    }
    if (!kandidat) continue;
    const r8 = await pool
      .request()
      .input("tgl", sql.Date, t8)
      .input("a", sql.VarChar(16), A)
      .query(`
        SELECT TOP 1 j.PenjadwalanID FROM PMP_Penjadwalan j
        WHERE ISNULL(j.IsDeleted, 0) = 0 AND CAST(j.Tanggal AS DATE) = @tgl AND j.PenjadwalanID <> @a
          AND NOT EXISTS (SELECT 1 FROM DashboardPengirimanSelesaiMuatBalok m WHERE m.PenjadwalanID = j.PenjadwalanID AND m.DibatalkanPada IS NULL)
        ORDER BY j.NoDokumen
      `);
    const id8 = (r8.recordset as { PenjadwalanID: string }[])[0]?.PenjadwalanID;
    if (id8) {
      p8 = kandidat;
      rit8 = id8;
      console.log(`Langkah 8 memakai tanggal ${t8}`);
    }
  }
  console.log(`Rit A ${A} (${ritA.noDokumen}), rit B ${B}; p1 ${p1}, p2 ${p2}; p8 ${p8 ?? "-"} → rit ${rit8 ?? "-"}`);

  // Jalur baca dan jalur tulis harus menghasilkan versi identik.
  pastikan(ritA.versi === (await versiRitSekarang(pool, A)), "versi rit jalur baca ≠ bahan versi bersama");
  const pesananP2 = ritA.pesanan.find((p) => p.id === p2);
  pastikan(pesananP2, "p2 tidak ada di dialog");
  pastikan(
    pesananP2.versi === hitungVersiPesanan((await bacaPesananMentah(pool, [p2]))[0]),
    "versi pesanan jalur baca ≠ bahan versi bersama"
  );
  console.log("Versi jalur baca = jalur tulis: OK");

  const pesananUji = [p1, p2, ...(p8 ? [p8] : [])];
  const ritUji = [A, B, ...(rit8 && rit8 !== B ? [rit8] : [])];
  const sebelum = await potret(pool, ritUji, pesananUji);

  // --- Uji di dalam transaksi yang di-ROLLBACK -----------------------------
  const tx = new sql.Transaction(pool);
  await tx.begin();
  const hasil: { n: number; nama: string; status: "LULUS" | "GAGAL" | "DILEWATI"; ket?: string }[] = [];
  const langkah = async (n: number, nama: string, fn: () => Promise<string | void>) => {
    const mulai = Date.now();
    try {
      const ket = await fn();
      hasil.push({ n, nama, status: ket === "DILEWATI" ? "DILEWATI" : "LULUS", ket: ket || undefined });
    } catch (e) {
      hasil.push({ n, nama, status: "GAGAL", ket: e instanceof Error ? e.message : String(e) });
    }
    const h = hasil[hasil.length - 1];
    console.log(`  [${h.status}] ${n}. ${nama} (${Date.now() - mulai} ms)${h.ket ? " — " + h.ket : ""}`);
  };

  const t0 = Date.now();
  let rollbackOk = false;
  try {
    await tx.request().query("SET LOCK_TIMEOUT 5000");
    const versiA0 = ritA.versi;

    await langkah(1, "keluarkanPesanan → IsDeleted = 1, audit +1", async () => {
      const a0 = await jumlahAudit(tx);
      await keluarkanPesanan(KODE, A, versiA0, p1, OLEH, tx);
      const d = await detailPesanan(tx, p1);
      pastikan(d.length === 1 && d[0].hapus && d[0].rit === A, `detail p1 ${JSON.stringify(d)}`);
      pastikan((await jumlahAudit(tx)) === a0 + 1, "audit tidak bertambah 1");
    });

    await langkah(4, "versi basi → ditolak 'sudah berubah'", async () =>
      harusDitolak(() => keluarkanPesanan(KODE, A, versiA0, p2, OLEH, tx), "sudah berubah")
    );

    const idP1 = (await detailPesanan(tx, p1))[0]?.id;
    await langkah(2, "tambahPesanan pesanan sama → baris lama hidup lagi (tanpa INSERT)", async () => {
      const a0 = await jumlahAudit(tx);
      await tambahPesanan(KODE, A, await versiRitSekarang(tx, A), p1, OLEH, tx);
      const d = await detailPesanan(tx, p1);
      pastikan(d.length === 1 && d[0].id === idP1 && !d[0].hapus && d[0].rit === A, `detail p1 ${JSON.stringify(d)}`);
      pastikan((await jumlahAudit(tx)) === a0 + 1, "audit tidak bertambah 1");
    });

    await langkah(3, "pindahPesanan → PenjadwalanID pindah ke rit tujuan", async () => {
      await pindahPesanan(KODE, A, await versiRitSekarang(tx, A), B, p1, OLEH, tx);
      const d = await detailPesanan(tx, p1);
      pastikan(d.length === 1 && d[0].id === idP1 && !d[0].hapus && d[0].rit === B, `detail p1 ${JSON.stringify(d)}`);
    });

    await langkah(7, "tambahPesanan pesanan aktif di rit lain → ditolak", async () =>
      harusDitolak(() => versiRitSekarang(tx, A).then((v) => tambahPesanan(KODE, A, v, p1, OLEH, tx)), "sudah ada di rit lain")
    );

    await langkah(5, "tandaiSelesaiMuat lalu keluarkanPesanan → ditolak 'Selesai Muat'", async () => {
      await tandaiSelesaiMuat(KODE, A, OLEH, tx);
      const d0 = await detailPesanan(tx, p2);
      const pesan = await harusDitolak(
        () => versiRitSekarang(tx, A).then((v) => keluarkanPesanan(KODE, A, v, p2, OLEH, tx)),
        "Selesai Muat"
      );
      pastikan(JSON.stringify(await detailPesanan(tx, p2)) === JSON.stringify(d0), "detail p2 berubah padahal ditolak");
      return pesan;
    });

    await langkah(6, "samakanQtyPesanan → kolom sesuai hitungSamakanQty; salinan & alasan tersimpan", async () => {
      const [m0] = await bacaPesananMentah(tx, [p2]);
      const h = hitungSamakanQty(qtyDariBaris(m0));
      await samakanQtyPesanan(KODE, p2, hitungVersiPesanan(m0), { kategori: "lainnya", teks: "uji rollback" }, OLEH, tx);
      const [m1] = await bacaPesananMentah(tx, [p2]);
      const cek: [string, unknown, number][] = [
        ["BalokKecilPesanan", m1.BalokKecilPesanan, h.kecil],
        ["BalokBesarPesanan", m1.BalokBesarPesanan, h.besar],
        ["JumlahPesanan", m1.JumlahPesanan, h.jumlah],
        ["BalokKecilTotal", m1.BalokKecilTotal, h.kecilTotal],
        ["BalokBesarTotal", m1.BalokBesarTotal, h.besarTotal],
        ["JumlahTotal", m1.JumlahTotal, h.jumlahTotal],
      ];
      for (const [kol, nyata, harap] of cek) pastikan(Number(nyata) === harap, `${kol}=${nyata}, diharapkan ${harap}`);
      pastikan(String(m1.AlasanBedaRealisasi ?? "") === String(m0.AlasanBedaRealisasi ?? ""), "AlasanBedaRealisasi berubah padahal kode ERP null");
      const s = await tx.request().input("p", sql.VarChar(16), p2).query(`SELECT Sumber FROM DashboardPemesananSalinanBalok WHERE PemesananID = @p`);
      pastikan(s.recordset.length === 1, "salinan tidak ada");
      const a = await tx.request().input("p", sql.VarChar(16), p2).query(`SELECT Kategori, Teks FROM DashboardPemesananAlasanBedaBalok WHERE PemesananID = @p`);
      pastikan(a.recordset[0]?.Kategori === "lainnya" && a.recordset[0]?.Teks === "uji rollback", "alasan tidak tersimpan");
      // Versi lama dipakai lagi → ditolak.
      await harusDitolak(
        () => samakanQtyPesanan(KODE, p2, hitungVersiPesanan(m0) + "x", { kategori: "rusak", teks: null }, OLEH, tx),
        "sudah berubah"
      );
      return `salinan Sumber=${s.recordset[0].Sumber}; ${h.kecil}/${h.besar} → total ${h.jumlahTotal}`;
    });

    // Terakhir: jalur INSERT mengunci MAX ID (HOLDLOCK) — dibuat sesingkat mungkin sebelum rollback.
    await langkah(8, "tambahPesanan pesanan belum terjadwal → INSERT ID idDetailBerikut(max)", async () => {
      if (!p8 || !rit8) return "DILEWATI";
      const harap = idDetailBerikut(BigInt((await maksDetail(tx)) ?? "0"));
      await tambahPesanan(KODE, rit8, await versiRitSekarang(tx, rit8), p8, OLEH, tx);
      const d = await detailPesanan(tx, p8);
      pastikan(d.length === 1 && d[0].id === harap && d[0].rit === rit8 && !d[0].hapus, `detail p8 ${JSON.stringify(d)}, harap ${harap}`);
      return `ID baru ${harap}`;
    });
  } finally {
    try {
      await tx.request().query("SET LOCK_TIMEOUT -1");
    } catch {
      // abaikan
    }
    try {
      await tx.rollback();
      rollbackOk = true;
    } catch (e) {
      console.error("ROLLBACK melempar galat:", e);
    }
  }
  console.log(`Transaksi uji berlangsung ${Date.now() - t0} ms; ROLLBACK ${rollbackOk ? "dijalankan" : "GAGAL"}`);

  // --- Verifikasi rollback -------------------------------------------------
  const sesudah = await potret(pool, ritUji, pesananUji);
  console.log("Potret sebelum uji:\n" + sebelum);
  const sama = sebelum === sesudah;
  if (!sama) console.log("Potret SESUDAH rollback (BERBEDA!):\n" + sesudah);
  console.log(`Rollback terverifikasi: ${sama ? "YA — audit, detail, pesanan, salinan, alasan, Selesai Muat, MAX ID kembali seperti semula" : "TIDAK — PERIKSA SEGERA"}`);

  const lulus = hasil.filter((h) => h.status !== "GAGAL").length;
  const dilewati = hasil.filter((h) => h.status === "DILEWATI").length;
  console.log(`LULUS ${lulus}/8${dilewati ? ` (${dilewati} dilewati)` : ""}`);
  process.exit(lulus === 8 && sama && rollbackOk ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
