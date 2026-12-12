// Uji fungsi tulis Validasi Rute Es Balok pada DB produksi PMPutra —
// SELURUHNYA di dalam SATU transaksi yang SELALU di-ROLLBACK (tidak pernah
// commit). Setelah rollback, jumlah baris audit dan baris yang disentuh
// dibandingkan dengan keadaan sebelum uji. LOCK_TIMEOUT sesi dipasang lewat
// request.batch(): request.query() berjalan di sp_executesql sehingga SET di
// sana tidak bertahan setelah query selesai.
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
  SQL_STEMPEL,
  type Penjalan,
} from "../src/lib/queries/validasi-rute-es-balok";
import {
  keluarkanPesanan,
  simpanUrutan,
  ubahKruRit,
  pindahPesanan,
  samakanQtyPesanan,
  tambahPesanan,
  tandaiSelesaiMuat,
} from "../src/lib/queries/validasi-rute-es-balok-tulis";
import { hitungSamakanQty, idDetailBerikut, perluHitungTotal } from "../src/lib/validasi-rute-es-balok/aturan";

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
             ${SQL_STEMPEL} AS stempel
      FROM PMP_PenjadwalanDetail WHERE PemesananID = @p ORDER BY PenjadwalanDetailID
    `);
  return r.recordset as { id: string; rit: string | null; hapus: boolean; stempel: string }[];
}

async function detailRitPool(p: Penjalan, ritId: string): Promise<string[]> {
  return (await bacaDetailRit(p, ritId)).map((d) => d.id).sort();
}

async function modifiedRit(p: Penjalan, ritId: string): Promise<string> {
  const r = await p
    .request()
    .input("id", sql.VarChar(16), ritId)
    .query(`SELECT ${sqlModified("ModifiedDate")} AS M FROM PMP_Penjadwalan WHERE PenjadwalanID = @id`);
  return String((r.recordset as { M: string }[])[0]?.M);
}

async function lockTimeout(p: Penjalan): Promise<number> {
  const r = await p.request().query(`SELECT @@LOCK_TIMEOUT AS L`);
  return Number((r.recordset as { L: number }[])[0].L);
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
    hasil[`kepala:${r}`] = await satu(`SELECT SopirID, KernetID, Catatan, ${sqlModified("ModifiedDate")} AS M FROM PMP_Penjadwalan WHERE PenjadwalanID = @id`, r);
    hasil[`urutan:${r}`] = await satu(`SELECT * FROM DashboardPengirimanUrutanBalok WHERE PenjadwalanID = @id ORDER BY PemesananID`, r);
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
  // Langkah 6: tiga jenis pesanan (7 hari terakhir), digolongkan dengan aturan murni:
  // total 0 + perlu disamakan, total ≠ 0 + perlu disamakan, dan sudah sama (tanpa tulis).
  const kandidatRes = await pool
    .request()
    .input("tgl", sql.Date, tanggal)
    .query(`
      SELECT PemesananID FROM PMP_Pemesanan
      WHERE ISNULL(IsVoid, 0) = 0 AND ISNULL(IsDeleted, 0) = 0
        AND Tanggal >= DATEADD(day, -7, @tgl) AND Tanggal < DATEADD(day, 1, @tgl)
      ORDER BY Tanggal DESC, PemesananID DESC
    `);
  const kandidat = await bacaPesananMentah(pool, (kandidatRes.recordset as { PemesananID: string }[]).map((r) => r.PemesananID));
  const golong = (fn: (h: ReturnType<typeof hitungSamakanQty>) => boolean) =>
    (kandidat.find((m) => fn(hitungSamakanQty(qtyDariBaris(m))))?.PemesananID as string | undefined) ?? null;
  const pT0 = golong((h) => h.berubah && !h.hitungTotal);
  const pN = golong((h) => h.berubah && h.hitungTotal);
  const pSama = golong((h) => !h.berubah);
  console.log(`Langkah 6: total0+beda ${pT0 ?? "-"}, total≠0+beda ${pN ?? "-"}, sudah sama ${pSama ?? "-"}`);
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

  const pesananUji = [...new Set([p1, p2, p8, pT0, pN, pSama].filter((x): x is string => !!x))];
  // Langkah 10: rit 30 hari terakhir yang sopir/kernetnya sudah nonaktif/tidak ada di PMP_Sopir.
  const kruRes = await pool
    .request()
    .input("tgl", sql.Date, tanggal)
    .query(`
      SELECT TOP 1 j.PenjadwalanID FROM PMP_Penjadwalan j
      LEFT JOIN PMP_Sopir s ON s.SopirID = j.SopirID
      LEFT JOIN PMP_Sopir k ON k.SopirID = j.KernetID
      WHERE ISNULL(j.IsDeleted, 0) = 0 AND j.Tanggal >= DATEADD(day, -30, @tgl) AND j.Tanggal < DATEADD(day, 2, @tgl)
        AND ((NULLIF(LTRIM(RTRIM(j.SopirID)), '') IS NOT NULL AND (s.SopirID IS NULL OR s.IsDeleted = 1))
          OR (NULLIF(LTRIM(RTRIM(j.KernetID)), '') IS NOT NULL AND (k.SopirID IS NULL OR k.IsDeleted = 1)))
      ORDER BY j.Tanggal DESC
    `);
  const ritKru: string | null = (kruRes.recordset as { PenjadwalanID: string }[])[0]?.PenjadwalanID ?? null;
  // Langkah 11: pesanan aktif di dua rit hidup bertanggal sama, keduanya tanpa Selesai Muat (data ERP kotor).
  const gandaRes = await pool.request().query(`
    SELECT TOP 1 d.PemesananID, MIN(d.PenjadwalanID) AS RitA, MAX(d.PenjadwalanID) AS RitB
    FROM PMP_PenjadwalanDetail d
    JOIN PMP_Penjadwalan j ON j.PenjadwalanID = d.PenjadwalanID AND ISNULL(j.IsDeleted, 0) = 0
    WHERE ISNULL(d.IsDeleted, 0) = 0
      AND NOT EXISTS (SELECT 1 FROM DashboardPengirimanSelesaiMuatBalok m WHERE m.PenjadwalanID = d.PenjadwalanID AND m.DibatalkanPada IS NULL)
    GROUP BY d.PemesananID
    HAVING COUNT(DISTINCT d.PenjadwalanID) > 1 AND MIN(CAST(j.Tanggal AS DATE)) = MAX(CAST(j.Tanggal AS DATE))
  `);
  const ganda = (gandaRes.recordset as { PemesananID: string; RitA: string; RitB: string }[])[0] ?? null;
  console.log(`Langkah 10: rit kru nonaktif ${ritKru ?? "-"}; langkah 11: pesanan ganda ${ganda ? `${ganda.PemesananID} (${ganda.RitA}, ${ganda.RitB})` : "-"}`);

  const ritUji = [...new Set([A, B, rit8, ritKru, ganda?.RitA, ganda?.RitB].filter((x): x is string => !!x))];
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

  // Lama tiap panggilan fungsi tulis = lama kunci yang akan ditahan transaksinya di produksi.
  const lamaTulis: { nama: string; ms: number }[] = [];
  const ukur = async <T>(nama: string, fn: () => Promise<T>): Promise<T> => {
    const mulai = Date.now();
    try {
      return await fn();
    } finally {
      lamaTulis.push({ nama, ms: Date.now() - mulai });
    }
  };
  // Bukti tak ada kunci tingkat tabel di PMP_PenjadwalanDetail: dari koneksi LAIN
  // (autocommit, hanya SELECT) minta kunci U satu baris detail lain yang tak
  // disentuh uji — seperti ERP desktop yang mau menulis. Kunci tabel S/U/X dari
  // transaksi uji akan membuatnya menunggu → LOCK_TIMEOUT 1000 → galat 1222.
  const barisLain = (await detailRitPool(pool, B))[0];
  const cobaKunciLain = async (): Promise<string> => {
    const mulai = Date.now();
    try {
      await pool
        .request()
        .input("id", sql.VarChar(16), barisLain)
        .query(`SET LOCK_TIMEOUT 1000; SELECT PenjadwalanDetailID FROM PMP_PenjadwalanDetail WITH (UPDLOCK, ROWLOCK) WHERE PenjadwalanDetailID = @id; SET LOCK_TIMEOUT -1;`);
      return `koneksi lain dapat kunci U baris ${barisLain} dalam ${Date.now() - mulai} ms (tak ada kunci tabel)`;
    } catch (e) {
      throw new Error(`koneksi lain TERHALANG pada ${barisLain}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const t0 = Date.now();
  let rollbackOk = false;
  try {
    await tx.request().batch("SET LOCK_TIMEOUT 5000");
    const versiA0 = ritA.versi;

    await langkah(1, "keluarkanPesanan → baris detail DELETE, audit +1 (Sebelum = baris utuh)", async () => {
      const a0 = await jumlahAudit(tx);
      const modA0 = await modifiedRit(tx, A);
      await ukur("keluarkan", () => keluarkanPesanan(KODE, A, versiA0, p1, OLEH, tx));
      const d = await detailPesanan(tx, p1);
      pastikan(d.length === 0, `detail p1 masih ada ${JSON.stringify(d)}`);
      pastikan((await jumlahAudit(tx)) === a0 + 1, "audit tidak bertambah 1");
      const modA1 = await modifiedRit(tx, A);
      pastikan(modA1 !== modA0, "ModifiedDate kepala rit tidak berubah");
      const au = await tx.request().query(`SELECT TOP 1 Aksi, Sebelum, Sesudah FROM DashboardErpAuditBalok ORDER BY AuditID DESC`);
      const sb = JSON.parse(au.recordset[0].Sebelum);
      const ss = JSON.parse(au.recordset[0].Sesudah);
      const baris = sb.Detail[0];
      pastikan(au.recordset[0].Aksi === "keluarkan" && baris.PemesananID === p1 && baris.PenjadwalanID === A && !("Timestamp" in baris) && "ModifiedDate" in baris, `audit ${au.recordset[0].Sebelum}`);
      pastikan(sb.Penjadwalan[0].ModifiedDate === modA0 && ss.Penjadwalan[0].ModifiedDate === modA1, `audit Penjadwalan ${au.recordset[0].Sesudah}`);
      pastikan((await lockTimeout(tx)) === 5000, "LOCK_TIMEOUT sesi tidak kembali ke 5000 (jalur sukses)");
      return `kepala ${modA0} → ${modA1}; ${await cobaKunciLain()}`;
    });

    await langkah(4, "versi basi → ditolak 'sudah berubah'; LOCK_TIMEOUT sesi kembali di jalur galat", async () => {
      await tx.request().batch("SET LOCK_TIMEOUT -1");
      const pesan = await harusDitolak(() => keluarkanPesanan(KODE, A, versiA0, p2, OLEH, tx), "sudah berubah");
      pastikan((await lockTimeout(tx)) === -1, "LOCK_TIMEOUT bocor (awal -1, jalur galat)");
      await tx.request().batch("SET LOCK_TIMEOUT 5000");
      await harusDitolak(() => keluarkanPesanan(KODE, A, versiA0, p2, OLEH, tx), "sudah berubah");
      pastikan((await lockTimeout(tx)) === 5000, "LOCK_TIMEOUT tidak kembali 5000 (jalur galat)");
      return `${pesan}; LOCK_TIMEOUT -1→-1, 5000→5000`;
    });

    let idP1 = "";
    await langkah(2, "tambahPesanan pesanan yang dikeluarkan → INSERT baris baru ID idDetailBerikut(max)", async () => {
      const a0 = await jumlahAudit(tx);
      const harap = idDetailBerikut(BigInt((await maksDetail(tx)) ?? "0"));
      const v = await versiRitSekarang(tx, A);
      await ukur("tambah (INSERT)", () => tambahPesanan(KODE, A, v, p1, OLEH, tx));
      const d = await detailPesanan(tx, p1);
      pastikan(d.length === 1 && d[0].id === harap && !d[0].hapus && d[0].rit === A, `detail p1 ${JSON.stringify(d)}, harap ${harap}`);
      pastikan((await jumlahAudit(tx)) === a0 + 1, "audit tidak bertambah 1");
      idP1 = harap;
      return `ID baru ${harap}; ${await cobaKunciLain()}`;
    });

    await langkah(3, "pindahPesanan → PenjadwalanID pindah ke rit tujuan", async () => {
      const v = await versiRitSekarang(tx, A);
      const [modA0, modB0] = [await modifiedRit(tx, A), await modifiedRit(tx, B)];
      await tx.request().batch("SET LOCK_TIMEOUT -1");
      await ukur("pindah", () => pindahPesanan(KODE, A, v, B, p1, OLEH, tx));
      pastikan((await lockTimeout(tx)) === -1, "LOCK_TIMEOUT bocor (awal -1, jalur sukses)");
      await tx.request().batch("SET LOCK_TIMEOUT 5000");
      const d = await detailPesanan(tx, p1);
      pastikan(d.length === 1 && d[0].id === idP1 && !d[0].hapus && d[0].rit === B, `detail p1 ${JSON.stringify(d)}`);
      pastikan((await modifiedRit(tx, A)) !== modA0 && (await modifiedRit(tx, B)) !== modB0, "ModifiedDate kepala asal/tujuan tidak berubah");
      return "kepala asal & tujuan tersentuh; LOCK_TIMEOUT -1→-1";
    });

    await langkah(7, "tambahPesanan pesanan aktif di rit lain → ditolak", async () =>
      harusDitolak(() => versiRitSekarang(tx, A).then((v) => tambahPesanan(KODE, A, v, p1, OLEH, tx)), "sudah ada di rit lain")
    );

    await langkah(5, "tandaiSelesaiMuat lalu keluarkanPesanan → ditolak 'Selesai Muat'", async () => {
      await ukur("tandaiSelesaiMuat", () => tandaiSelesaiMuat(KODE, A, OLEH, tx));
      const d0 = await detailPesanan(tx, p2);
      const pesan = await harusDitolak(
        () => versiRitSekarang(tx, A).then((v) => keluarkanPesanan(KODE, A, v, p2, OLEH, tx)),
        "Selesai Muat"
      );
      pastikan(JSON.stringify(await detailPesanan(tx, p2)) === JSON.stringify(d0), "detail p2 berubah padahal ditolak");
      return pesan;
    });

    const ujiSamakan = async (pid: string, harapTotal: boolean) => {
      const [m0] = await bacaPesananMentah(tx, [pid]);
      const q0 = qtyDariBaris(m0);
      pastikan(perluHitungTotal(q0.jumlahTotal) === harapTotal, `JumlahTotal ${q0.jumlahTotal} tidak cocok dengan cabang uji`);
      const h = hitungSamakanQty(q0);
      await ukur("samakanQty", () =>
        samakanQtyPesanan(KODE, pid, hitungVersiPesanan(m0), { kategori: "lainnya", teks: "uji rollback" }, OLEH, tx)
      );
      const [m1] = await bacaPesananMentah(tx, [pid]);
      const cek: [string, unknown, unknown][] = [
        ["BalokKecilPesanan", m1.BalokKecilPesanan, h.kecil],
        ["BalokBesarPesanan", m1.BalokBesarPesanan, h.besar],
        ["JumlahPesanan", m1.JumlahPesanan, h.jumlah],
        // Total dihitung ulang hanya bila JumlahTotal lama ≠ 0; selain itu tak tersentuh.
        ["BalokKecilTotal", m1.BalokKecilTotal, harapTotal ? h.kecilTotal : m0.BalokKecilTotal],
        ["BalokBesarTotal", m1.BalokBesarTotal, harapTotal ? h.besarTotal : m0.BalokBesarTotal],
        ["JumlahTotal", m1.JumlahTotal, harapTotal ? h.jumlahTotal : m0.JumlahTotal],
      ];
      for (const [kol, nyata, harap] of cek) {
        pastikan(nyata === harap || Number(nyata) === Number(harap), `${kol}=${nyata}, diharapkan ${harap}`);
      }
      pastikan(String(m1.AlasanBedaRealisasi ?? "") === String(m0.AlasanBedaRealisasi ?? ""), "AlasanBedaRealisasi berubah padahal kode ERP null");
      const s = await tx.request().input("p", sql.VarChar(16), pid).query(`SELECT Sumber FROM DashboardPemesananSalinanBalok WHERE PemesananID = @p`);
      pastikan(s.recordset.length === 1, "salinan tidak ada");
      const a = await tx.request().input("p", sql.VarChar(16), pid).query(`SELECT Kategori, Teks FROM DashboardPemesananAlasanBedaBalok WHERE PemesananID = @p`);
      pastikan(a.recordset[0]?.Kategori === "lainnya" && a.recordset[0]?.Teks === "uji rollback", "alasan tidak tersimpan");
      // Versi lama dipakai lagi → ditolak.
      await harusDitolak(
        () => samakanQtyPesanan(KODE, pid, hitungVersiPesanan(m0), { kategori: "rusak", teks: null }, OLEH, tx),
        "sudah berubah"
      );
      return `${pid}: salinan ${s.recordset[0].Sumber}, qty ${h.kecil}/${h.besar}, JumlahTotal ${m0.JumlahTotal} → ${m1.JumlahTotal}`;
    };
    await langkah(6, "samakanQtyPesanan → total hanya bila JumlahTotal lama ≠ 0; sudah sama = tanpa tulis", async () => {
      const ket: string[] = [];
      ket.push(pT0 ? `total=0: ${await ujiSamakan(pT0, false)}` : "cabang total=0 dilewati (tak ada data)");
      ket.push(pN ? `total≠0: ${await ujiSamakan(pN, true)}` : "cabang total≠0 dilewati (tak ada data)");
      if (pSama) {
        const [m0] = await bacaPesananMentah(tx, [pSama]);
        const a0 = await jumlahAudit(tx);
        const salinan0 = JSON.stringify((await tx.request().input("p", sql.VarChar(16), pSama).query(`SELECT * FROM DashboardPemesananSalinanBalok WHERE PemesananID = @p`)).recordset);
        await ukur("samakanQty (tanpa tulis)", () =>
          samakanQtyPesanan(KODE, pSama, hitungVersiPesanan(m0), { kategori: "lainnya", teks: "uji rollback" }, OLEH, tx)
        );
        const [m1] = await bacaPesananMentah(tx, [pSama]);
        pastikan(hitungVersiPesanan(m1) === hitungVersiPesanan(m0), "pesanan yang sudah sama ikut ditulis");
        pastikan((await jumlahAudit(tx)) === a0, "audit bertambah padahal tidak ada yang ditulis");
        const salinan1 = JSON.stringify((await tx.request().input("p", sql.VarChar(16), pSama).query(`SELECT * FROM DashboardPemesananSalinanBalok WHERE PemesananID = @p`)).recordset);
        pastikan(salinan1 === salinan0, "salinan berubah padahal tidak ada yang ditulis");
        ket.push(`sudah sama ${pSama}: tidak ada tulis/audit`);
      } else ket.push("cabang sudah-sama dilewati (tak ada data)");
      return ket.join(" | ");
    });

    const kepalaRit = async (id: string) =>
      (
        await tx.request().input("id", sql.VarChar(16), id).query(`SELECT SopirID, KernetID, Catatan, ${sqlModified("ModifiedDate")} AS M FROM PMP_Penjadwalan WHERE PenjadwalanID = @id`)
      ).recordset[0] as { SopirID: string | null; KernetID: string | null; Catatan: string | null; M: string };

    await langkah(9, "ubahKruRit hanya Catatan → kepala rit diperbarui + audit", async () => {
      const k0 = await kepalaRit(B);
      const a0 = await jumlahAudit(tx);
      const v = await versiRitSekarang(tx, B);
      await ukur("ubahKru", () => ubahKruRit(KODE, B, v, { sopirId: k0.SopirID, kernetId: k0.KernetID, catatanErp: "uji rollback" }, OLEH, tx));
      const k1 = await kepalaRit(B);
      pastikan(k1.Catatan === "uji rollback" && k1.M !== k0.M, `kepala ${JSON.stringify(k1)}`);
      pastikan(k1.SopirID === k0.SopirID && k1.KernetID === k0.KernetID, `kru ikut berubah ${JSON.stringify(k0)} → ${JSON.stringify(k1)}`);
      pastikan((await jumlahAudit(tx)) === a0 + 1, "audit tidak bertambah 1");
      return `Catatan ${JSON.stringify(k0.Catatan)} → "uji rollback"; kru tetap ${JSON.stringify(k0.SopirID)}/${JSON.stringify(k0.KernetID)}`;
    });

    await langkah(10, "ubahKruRit rit dengan kru nonaktif, kru dikirim ulang + ubah Catatan → berhasil", async () => {
      if (!ritKru) return "DILEWATI";
      const k0 = await kepalaRit(ritKru);
      const v = await versiRitSekarang(tx, ritKru);
      await ukur("ubahKru", () => ubahKruRit(KODE, ritKru, v, { sopirId: k0.SopirID, kernetId: k0.KernetID, catatanErp: "uji rollback" }, OLEH, tx));
      const k1 = await kepalaRit(ritKru);
      pastikan(k1.Catatan === "uji rollback" && k1.SopirID === k0.SopirID && k1.KernetID === k0.KernetID, `kepala ${JSON.stringify(k1)}`);
      return `${ritKru}: kru ${JSON.stringify(k0.SopirID)}/${JSON.stringify(k0.KernetID)} dibiarkan`;
    });

    await langkah(11, "pindahPesanan ke rit yang sudah memuat pesanan itu → ditolak", async () => {
      if (!ganda) return "DILEWATI";
      return harusDitolak(
        () => versiRitSekarang(tx, ganda.RitA).then((v) => pindahPesanan(KODE, ganda.RitA, v, ganda.RitB, ganda.PemesananID, OLEH, tx)),
        "sudah ada di rit tujuan"
      );
    });

    await langkah(12, "simpanUrutan: tolak Selesai Muat & pesanan asing; simpan urutan rit sendiri", async () => {
      // A sudah Selesai Muat (langkah 5).
      await harusDitolak(
        () => simpanUrutan(KODE, A, [{ pemesananId: p2, urutan: 1, terkunci: false, urutanSebelum: null }], OLEH, tx),
        "Selesai Muat"
      );
      const isiB = (await bacaDetailRit(tx, B)).filter((d) => !d.terhapus).map((d) => d.pemesananId);
      pastikan(isiB.length > 0, "rit B kosong");
      await harusDitolak(
        () => simpanUrutan(KODE, B, [{ pemesananId: p2, urutan: 1, terkunci: false, urutanSebelum: null }], OLEH, tx),
        "tidak ada di rit ini"
      );
      const urutan = isiB.slice(0, 3).map((id, i) => ({ pemesananId: id, urutan: i + 1, terkunci: i === 0, urutanSebelum: null }));
      await ukur("simpanUrutan", () => simpanUrutan(KODE, B, urutan, OLEH, tx));
      const r = await tx.request().input("id", sql.VarChar(16), B).query(`SELECT PemesananID FROM DashboardPengirimanUrutanBalok WHERE PenjadwalanID = @id ORDER BY Urutan`);
      pastikan(JSON.stringify((r.recordset as { PemesananID: string }[]).map((x) => x.PemesananID)) === JSON.stringify(urutan.map((u) => u.pemesananId)), "urutan tersimpan tidak cocok");
      return `${urutan.length} baris urutan tersimpan untuk ${B}`;
    });

    // Pesanan yang belum pernah terjadwal (tanpa baris detail sama sekali).
    await langkah(8, "tambahPesanan pesanan belum terjadwal → INSERT ID idDetailBerikut(max)", async () => {
      if (!p8 || !rit8) return "DILEWATI";
      const harap = idDetailBerikut(BigInt((await maksDetail(tx)) ?? "0"));
      const v = await versiRitSekarang(tx, rit8);
      await ukur("tambah (INSERT)", () => tambahPesanan(KODE, rit8, v, p8, OLEH, tx));
      const d = await detailPesanan(tx, p8);
      pastikan(d.length === 1 && d[0].id === harap && d[0].rit === rit8 && !d[0].hapus, `detail p8 ${JSON.stringify(d)}, harap ${harap}`);
      return `ID baru ${harap}`;
    });
  } finally {
    try {
      await tx.request().batch("SET LOCK_TIMEOUT -1");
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
  console.log(
    `Lama tiap panggilan tulis (= lama kunci per transaksi di produksi): ${lamaTulis.map((x) => `${x.nama} ${x.ms} ms`).join(", ")}; ` +
      `maks ${Math.max(...lamaTulis.map((x) => x.ms))} ms`
  );

  // --- Verifikasi rollback -------------------------------------------------
  const sesudah = await potret(pool, ritUji, pesananUji);
  console.log("Potret sebelum uji:\n" + sebelum);
  const sama = sebelum === sesudah;
  if (!sama) console.log("Potret SESUDAH rollback (BERBEDA!):\n" + sesudah);
  console.log(`Rollback terverifikasi: ${sama ? "YA — audit, detail, pesanan, salinan, alasan, Selesai Muat, MAX ID kembali seperti semula" : "TIDAK — PERIKSA SEGERA"}`);

  const lulus = hasil.filter((h) => h.status !== "GAGAL").length;
  const dilewati = hasil.filter((h) => h.status === "DILEWATI").length;
  console.log(`LULUS ${lulus}/${hasil.length}${dilewati ? ` (${dilewati} dilewati)` : ""}`);
  process.exit(lulus === hasil.length && hasil.length === 12 && sama && rollbackOk ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
