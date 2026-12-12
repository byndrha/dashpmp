// Tulis dialog Validasi Rute Es Balok (PMPutra/PMPersada/PMPakis) ke ERP dan
// tabel dashboard di DB "utama" PT itu.
//
// Setiap fungsi berjalan dalam SATU transaksi: bila `tx` diberikan, transaksi
// itu dipakai dan tidak di-commit (pemanggil yang menentukan — skrip uji
// selalu me-ROLLBACK); bila tidak, transaksi dibuat sendiri. Setiap tulis
// menambah tepat satu baris DashboardErpAuditBalok.
//
// Tulis ERP terbatas pada: PMP_Penjadwalan (SopirID, KernetID, Catatan,
// ModifiedDate), PMP_PenjadwalanDetail (DELETE, IsDeleted, PenjadwalanID,
// ModifiedDate, INSERT), PMP_Pemesanan (kolom samakan qty,
// AlasanBedaRealisasi, ModifiedDate). Uang jalan, kas/bank, NoDokumen,
// PMP_Realisasi, PMP_Penyelesaian tidak pernah disentuh.
//
// Versi rit/pesanan dihitung ulang di dalam transaksi dengan bahan yang sama
// persis dengan jalur baca (bacaDetailRit/hitungVersiRit/bacaPesananMentah/
// hitungVersiPesanan dari validasi-rute-es-balok.ts) — beda versi = data
// diubah di ERP desktop sejak dialog dibuka. Tulis baris detail juga dijaga
// jumlah baris terpengaruh (rit + status IsDeleted yang diharapkan di WHERE).
//
// Disiplin kunci (PMP_PenjadwalanDetail tidak berindeks PenjadwalanID/
// PemesananID, jadi petunjuk kunci di sana akan memindai + mengunci seluruh
// tabel milik ERP desktop):
// - sesama penulis dashboard diserialkan dengan sp_getapplock per PT;
// - hanya kepala PMP_Penjadwalan dan baris PMP_Pemesanan yang dikunci
//   (UPDLOCK, ROWLOCK, lewat PK);
// - baris detail dibaca tanpa petunjuk kunci (READ COMMITTED);
// - ID detail baru: MAX biasa lalu INSERT; bentrok dengan ERP desktop
//   (2627) ditangani denganUlangBentrok.
// ERP desktop menghapus keras + menyisipkan ulang baris detail saat simpan,
// maka keluarkan = DELETE.
//
// LOCK_TIMEOUT: request.query() mssql selalu dikirim lewat sp_executesql, dan
// SET LOCK_TIMEOUT di dalamnya hanya berlaku sampai sp_executesql selesai
// (sukses maupun galat) — terbukti di DB: sesi 5000 → query SET 1234 → sesi
// kembali 5000; juga setelah galat. Maka setiap query di sini diawali
// `SET LOCK_TIMEOUT 5000` (denganLockTimeout): batas tunggu berlaku untuk
// statement itu, dan koneksi pool tidak mungkin tertinggal LOCK_TIMEOUT —
// termasuk saat server membatalkan transaksi (deadlock) dan mssql langsung
// mengembalikan koneksi ke pool. (SET LOCK_TIMEOUT di awal transaksi lewat
// request terpisah TIDAK berpengaruh ke request berikutnya karena alasan sama.)
import sql from "mssql";
import { getCompanyPool } from "@/lib/db-company";
import { AppError } from "@/lib/action-result";
import { gabungAmbang } from "@/lib/kesimpulan/ambang";
import type { KodeEsBalok } from "@/lib/queries/pemesanan-es-balok";
import {
  bacaDetailRit,
  bacaPesananMentah,
  hitungVersiPesanan,
  hitungVersiRit,
  qtyDariBaris,
  sqlModified,
  type DetailRit,
} from "@/lib/queries/validasi-rute-es-balok";
import {
  bolehBatalSelesaiMuat,
  bolehUbahIsi,
  denganUlangBentrok,
  hitungSamakanQty,
  idDetailBerikut,
  rencanaUbahKru,
  type UrutanSimpan,
} from "@/lib/validasi-rute-es-balok/aturan";
import { KATEGORI_ALASAN, KODE_ERP_ALASAN } from "@/lib/validasi-rute-es-balok/alasan";

export interface Oleh {
  id: string;
  nama: string | null;
}

type Aksi =
  | "ubah_kru"
  | "keluarkan"
  | "pindah"
  | "tambah"
  | "samakan_qty"
  | "selesai_muat"
  | "batal_selesai_muat"
  | "urutan"
  | "catatan"
  | "ambang";

const PESAN_VERSI = "Data rit sudah berubah di ERP — muat ulang";
const PESAN_SELESAI_MUAT = "Rit sudah Selesai Muat";

const teksAtauNull = (v: string | null | undefined): string | null => {
  const s = typeof v === "string" ? v.trim() : "";
  return s || null;
};

// ---------------------------------------------------------------------------
// Batch & transaksi
// ---------------------------------------------------------------------------

/** LOCK_TIMEOUT 5000 ms untuk query ini saja (lingkup sp_executesql; lihat atas). */
const denganLockTimeout = (q: string) => `SET LOCK_TIMEOUT 5000;\n${q}`;

/** Jalankan query dengan LOCK_TIMEOUT 5000. */
function jalankan(req: sql.Request, q: string) {
  return req.query(denganLockTimeout(q));
}

/** Jumlah baris dari `SELECT @@ROWCOUNT AS Jumlah` di akhir query (tidak bergantung susunan rowsAffected). */
function jumlahBaris(r: sql.IResult<unknown>): number {
  const set = r.recordsets as unknown as Record<string, unknown>[][];
  const akhir = set[set.length - 1];
  return Number(akhir?.[0]?.Jumlah ?? -1);
}

function petakanGalat(e: unknown): unknown {
  const n = (e as { number?: number } | null)?.number;
  if (n === 1222) return new AppError("Data sedang dipakai ERP — coba lagi sebentar");
  if (n === 1205) return new AppError("Bentrok dengan penyimpanan lain — coba lagi");
  return e;
}

/**
 * Kunci aplikasi per PT (milik transaksi): menyerialkan semua tulis dialog ini
 * tanpa mengunci tabel ERP. Dapat diambil ulang oleh transaksi yang sama.
 */
async function kunciAplikasi(t: sql.Transaction, kode: KodeEsBalok): Promise<void> {
  const r = await jalankan(
    t.request().input("res", sql.NVarChar(255), `validasi-rute-es-balok:${kode}`),
    `DECLARE @hasil int;
     EXEC @hasil = sp_getapplock @Resource = @res, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 5000;
     SELECT @hasil AS Hasil;`
  );
  const hasil = Number((r.recordset as { Hasil: number }[])[0]?.Hasil);
  if (!(hasil >= 0)) throw new AppError("Sedang ada penyimpanan lain — coba lagi");
}

/**
 * Jalankan `kerja` dalam `tx` bila diberikan (tanpa commit), atau dalam
 * transaksi baru (READ COMMITTED) yang di-commit bila berhasil. Keduanya
 * diawali kunci aplikasi PT; timeout kunci (1222) dan deadlock (1205)
 * menjadi AppError.
 */
async function dalamTransaksi<T>(
  kode: KodeEsBalok,
  tx: sql.Transaction | undefined,
  kerja: (t: sql.Transaction) => Promise<T>
): Promise<T> {
  if (tx) {
    try {
      await kunciAplikasi(tx, kode);
      return await kerja(tx);
    } catch (e) {
      throw petakanGalat(e);
    }
  }
  const pool = await getCompanyPool(kode, "utama");
  const t = new sql.Transaction(pool);
  await t.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  try {
    await kunciAplikasi(t, kode);
    const hasil = await kerja(t);
    await t.commit();
    return hasil;
  } catch (e) {
    try {
      await t.rollback();
    } catch {
      // Sudah di-rollback otomatis oleh server.
    }
    throw petakanGalat(e);
  }
}

async function catatAudit(
  t: sql.Transaction,
  aksi: Aksi,
  tabel: string,
  kunci: string,
  sebelum: unknown,
  sesudah: unknown,
  oleh: Oleh
): Promise<void> {
  await jalankan(
    t
      .request()
      .input("aksi", sql.VarChar(32), aksi)
      .input("tabel", sql.VarChar(64), tabel)
      .input("kunci", sql.VarChar(64), kunci)
      .input("sebelum", sql.NVarChar(sql.MAX), sebelum == null ? null : JSON.stringify(sebelum))
      .input("sesudah", sql.NVarChar(sql.MAX), sesudah == null ? null : JSON.stringify(sesudah))
      .input("olehId", sql.VarChar(64), oleh.id)
      .input("olehNama", sql.NVarChar(100), oleh.nama),
    `INSERT INTO DashboardErpAuditBalok (Aksi, Tabel, Kunci, Sebelum, Sesudah, OlehID, OlehNama)
     VALUES (@aksi, @tabel, @kunci, @sebelum, @sesudah, @olehId, @olehNama);`
  );
}

function cekOleh(oleh: Oleh) {
  if (!oleh?.id) throw new AppError("Pengguna tidak dikenal");
}

// ---------------------------------------------------------------------------
// Bacaan di dalam transaksi
// ---------------------------------------------------------------------------

interface KepalaRit {
  id: string;
  tanggal: string;
  sopirId: string | null;
  kernetId: string | null;
  catatan: string | null;
  modified: unknown;
}

/** Kepala rit tidak terhapus (dikunci UPDLOCK, ROWLOCK bila `kunci`); null bila tidak ada. */
async function bacaKepalaRit(t: sql.Transaction, ritId: string, kunci = true): Promise<KepalaRit | null> {
  const r = await jalankan(
    t.request().input("id", sql.VarChar(16), ritId),
    `SELECT PenjadwalanID, CONVERT(varchar(10), Tanggal, 23) AS Tgl, SopirID, KernetID, Catatan,
            ${sqlModified("ModifiedDate")} AS Modified
     FROM PMP_Penjadwalan${kunci ? " WITH (UPDLOCK, ROWLOCK)" : ""}
     WHERE PenjadwalanID = @id AND ISNULL(IsDeleted, 0) = 0;`
  );
  const j = (r.recordset as Record<string, unknown>[])[0];
  if (!j) return null;
  return {
    id: String(j.PenjadwalanID),
    tanggal: String(j.Tgl),
    sopirId: j.SopirID == null ? null : String(j.SopirID),
    kernetId: j.KernetID == null ? null : String(j.KernetID),
    catatan: j.Catatan == null ? null : String(j.Catatan),
    modified: j.Modified,
  };
}

/** Kunci kepala rit (detail dibaca tanpa kunci), hitung ulang versi, tolak bila beda. */
async function kunciRitBerversi(
  t: sql.Transaction,
  ritId: string,
  versi: string
): Promise<{ kepala: KepalaRit; detail: DetailRit[] }> {
  const kepala = await bacaKepalaRit(t, ritId);
  if (!kepala) throw new AppError("Rit tidak ditemukan");
  const detail = await bacaDetailRit(t, ritId, denganLockTimeout);
  if (hitungVersiRit(kepala.modified, detail) !== versi) throw new AppError(PESAN_VERSI);
  return { kepala, detail };
}

/** Selesai Muat aktif? (Tulis tandai/batal sudah diserialkan kunci aplikasi.) */
async function selesaiMuatAktif(t: sql.Transaction, ritId: string): Promise<boolean> {
  const r = await jalankan(
    t.request().input("id", sql.VarChar(16), ritId),
    `SELECT 1 AS Ada FROM DashboardPengirimanSelesaiMuatBalok
     WHERE PenjadwalanID = @id AND DibatalkanPada IS NULL;`
  );
  return r.recordset.length > 0;
}

async function tolakBilaSelesaiMuat(t: sql.Transaction, ritId: string) {
  if (!bolehUbahIsi(await selesaiMuatAktif(t, ritId))) throw new AppError(PESAN_SELESAI_MUAT);
}

/** Daftar ID untuk `IN (...)` sebagai parameter. */
function inputDaftar(req: sql.Request, ids: string[], awalan = "d"): string {
  return ids
    .map((id, i) => {
      req.input(`${awalan}${i}`, sql.VarChar(16), id);
      return `@${awalan}${i}`;
    })
    .join(",");
}

const ringkasDetail = (d: DetailRit) => ({
  PenjadwalanDetailID: d.id,
  PenjadwalanID: d.ritId,
  PemesananID: d.pemesananId,
  IsDeleted: d.terhapus,
});

type ModifiedRit = { PenjadwalanID: string; ModifiedDate: string | null };

const modifiedKepala = (k: KepalaRit): ModifiedRit => ({
  PenjadwalanID: k.id,
  ModifiedDate: k.modified == null ? null : String(k.modified),
});

/**
 * Isi rit berubah → ModifiedDate kepala rit = GETDATE() agar ERP/sinkronisasi
 * melihatnya. Kepala sudah dikunci; jumlah baris harus pas.
 */
async function sentuhKepalaRit(t: sql.Transaction, ritIds: string[]): Promise<ModifiedRit[]> {
  const req = t.request();
  const r = await jalankan(
    req,
    `UPDATE PMP_Penjadwalan SET ModifiedDate = GETDATE()
     OUTPUT inserted.PenjadwalanID, ${sqlModified("inserted.ModifiedDate")} AS ModifiedDate
     WHERE PenjadwalanID IN (${inputDaftar(req, ritIds, "r")}) AND ISNULL(IsDeleted, 0) = 0;`
  );
  const baris = r.recordset as ModifiedRit[];
  if (baris.length !== ritIds.length) throw new AppError(PESAN_VERSI);
  return baris.map((b) => ({ PenjadwalanID: String(b.PenjadwalanID), ModifiedDate: b.ModifiedDate }));
}

// ---------------------------------------------------------------------------
// Rit: kru & catatan ERP
// ---------------------------------------------------------------------------

export async function ubahKruRit(
  kode: KodeEsBalok,
  ritId: string,
  versi: string,
  data: { sopirId: string | null; kernetId: string | null; catatanErp: string | null },
  oleh: Oleh,
  tx?: sql.Transaction
): Promise<void> {
  cekOleh(oleh);
  const sopirId = teksAtauNull(data.sopirId);
  const kernetId = teksAtauNull(data.kernetId);
  const catatan = teksAtauNull(data.catatanErp);
  if (catatan && catatan.length > 128) throw new AppError("Catatan ERP maksimal 128 karakter");

  await dalamTransaksi(kode, tx, async (t) => {
    const { kepala } = await kunciRitBerversi(t, ritId, versi);
    // Hanya sopir/kernet yang DIGANTI yang divalidasi: kru sekarang yang sudah
    // nonaktif di PMP_Sopir tetap boleh dibiarkan (mis. saat hanya ubah catatan).
    const { sopirGanti, kernetGanti, perluCek: ids, bentrok } = rencanaUbahKru(kepala, { sopirId, kernetId });
    if (bentrok) throw new AppError("Sopir dan kernet tidak boleh orang yang sama");
    if (ids.length > 0) {
      const req = t.request();
      const r = await jalankan(
        req,
        `SELECT SopirID FROM PMP_Sopir WHERE ISNULL(IsDeleted, 0) = 0 AND SopirID IN (${inputDaftar(req, ids, "s")});`
      );
      const ada = new Set((r.recordset as { SopirID: string }[]).map((s) => String(s.SopirID).trim()));
      if (ids.some((id) => !ada.has(id))) throw new AppError("Sopir/kernet tidak ditemukan");
    }
    // Yang tidak diganti ditulis ulang persis seperti nilai ERP sekarang.
    const sopirTulis = sopirGanti ? sopirId : kepala.sopirId;
    const kernetTulis = kernetGanti ? kernetId : kepala.kernetId;
    // PMP_Penjadwalan.Catatan = varchar(128) di ketiga PT (dicek INFORMATION_SCHEMA).
    const r = await jalankan(
      t
        .request()
        .input("id", sql.VarChar(16), ritId)
        .input("sopir", sql.VarChar(16), sopirTulis)
        .input("kernet", sql.VarChar(16), kernetTulis)
        .input("catatan", sql.VarChar(128), catatan),
      `UPDATE PMP_Penjadwalan
       SET SopirID = @sopir, KernetID = @kernet, Catatan = @catatan, ModifiedDate = GETDATE()
       OUTPUT ${sqlModified("inserted.ModifiedDate")} AS ModifiedDate
       WHERE PenjadwalanID = @id AND ISNULL(IsDeleted, 0) = 0;`
    );
    const baru = (r.recordset as { ModifiedDate: string }[])[0];
    if (!baru) throw new AppError(PESAN_VERSI);
    await catatAudit(
      t,
      "ubah_kru",
      "PMP_Penjadwalan",
      ritId,
      { SopirID: kepala.sopirId, KernetID: kepala.kernetId, Catatan: kepala.catatan, ModifiedDate: modifiedKepala(kepala).ModifiedDate },
      { SopirID: sopirTulis, KernetID: kernetTulis, Catatan: catatan, ModifiedDate: baru.ModifiedDate },
      oleh
    );
  });
}

// ---------------------------------------------------------------------------
// Isi rit: keluarkan / pindah / tambah
// ---------------------------------------------------------------------------

export async function keluarkanPesanan(
  kode: KodeEsBalok,
  ritId: string,
  versi: string,
  pemesananId: string,
  oleh: Oleh,
  tx?: sql.Transaction
): Promise<void> {
  cekOleh(oleh);
  await dalamTransaksi(kode, tx, async (t) => {
    const { kepala, detail } = await kunciRitBerversi(t, ritId, versi);
    await tolakBilaSelesaiMuat(t, ritId);
    const baris = detail.filter((d) => d.pemesananId === pemesananId && !d.terhapus);
    if (baris.length === 0) throw new AppError("Pesanan tidak ada di rit ini");
    const ids = baris.map((d) => d.id);

    // Sebelum = baris utuh (semua kolom kecuali rowversion Timestamp).
    const reqBaca = t.request().input("rit", sql.VarChar(16), ritId);
    const lama = await jalankan(
      reqBaca,
      `SELECT * FROM PMP_PenjadwalanDetail
       WHERE PenjadwalanDetailID IN (${inputDaftar(reqBaca, ids)}) AND PenjadwalanID = @rit AND ISNULL(IsDeleted, 0) = 0;`
    );
    const sebelum = (lama.recordset as Record<string, unknown>[]).map((r) => {
      const sisa = { ...r };
      delete sisa.Timestamp;
      return sisa;
    });
    const req = t.request().input("rit", sql.VarChar(16), ritId);
    const hapus = await jalankan(
      req,
      `DELETE FROM PMP_PenjadwalanDetail
       WHERE PenjadwalanDetailID IN (${inputDaftar(req, ids)}) AND PenjadwalanID = @rit AND ISNULL(IsDeleted, 0) = 0;
       SELECT @@ROWCOUNT AS Jumlah;`
    );
    if (jumlahBaris(hapus) !== ids.length || sebelum.length !== ids.length) throw new AppError(PESAN_VERSI);
    const penjadwalan = await sentuhKepalaRit(t, [ritId]);
    await catatAudit(
      t,
      "keluarkan",
      "PMP_PenjadwalanDetail",
      ritId,
      { Detail: sebelum, Penjadwalan: [modifiedKepala(kepala)] },
      { Dihapus: ids, Penjadwalan: penjadwalan },
      oleh
    );
  });
}

export async function pindahPesanan(
  kode: KodeEsBalok,
  ritAsal: string,
  versiAsal: string,
  ritTujuan: string,
  pemesananId: string,
  oleh: Oleh,
  tx?: sql.Transaction
): Promise<void> {
  cekOleh(oleh);
  if (!ritTujuan || ritTujuan === ritAsal) throw new AppError("Rit tujuan harus berbeda dari rit asal");
  await dalamTransaksi(kode, tx, async (t) => {
    const { kepala, detail } = await kunciRitBerversi(t, ritAsal, versiAsal);
    const tujuan = await bacaKepalaRit(t, ritTujuan);
    if (!tujuan) throw new AppError("Rit tujuan tidak ditemukan");
    if (tujuan.tanggal !== kepala.tanggal) throw new AppError("Rit tujuan harus bertanggal sama");
    await tolakBilaSelesaiMuat(t, ritAsal);
    await tolakBilaSelesaiMuat(t, ritTujuan);

    // Hanya baris aktif di rit asal; baris pesanan yang sama di rit lain (data ERP kotor) dibiarkan.
    const baris = detail.filter((d) => d.pemesananId === pemesananId && !d.terhapus);
    if (baris.length === 0) throw new AppError("Pesanan tidak ada di rit ini");
    const diTujuan = await jalankan(
      t.request().input("tujuan", sql.VarChar(16), ritTujuan).input("p", sql.VarChar(16), pemesananId),
      `SELECT TOP 1 1 AS Ada FROM PMP_PenjadwalanDetail
       WHERE PenjadwalanID = @tujuan AND PemesananID = @p AND ISNULL(IsDeleted, 0) = 0;`
    );
    if (diTujuan.recordset.length > 0) throw new AppError("Pesanan sudah ada di rit tujuan");

    const req = t.request().input("tujuan", sql.VarChar(16), ritTujuan).input("asal", sql.VarChar(16), ritAsal);
    const ubah = await jalankan(
      req,
      `UPDATE PMP_PenjadwalanDetail SET PenjadwalanID = @tujuan, ModifiedDate = GETDATE()
       WHERE PenjadwalanDetailID IN (${inputDaftar(req, baris.map((d) => d.id))})
         AND PenjadwalanID = @asal AND ISNULL(IsDeleted, 0) = 0;
       SELECT @@ROWCOUNT AS Jumlah;`
    );
    if (jumlahBaris(ubah) !== baris.length) throw new AppError(PESAN_VERSI);
    const penjadwalan = await sentuhKepalaRit(t, [ritAsal, ritTujuan]);
    await catatAudit(
      t,
      "pindah",
      "PMP_PenjadwalanDetail",
      ritAsal,
      { Detail: baris.map(ringkasDetail), Penjadwalan: [modifiedKepala(kepala), modifiedKepala(tujuan)] },
      { Detail: baris.map((d) => ({ ...ringkasDetail(d), PenjadwalanID: ritTujuan })), Penjadwalan: penjadwalan },
      oleh
    );
  });
}

export async function tambahPesanan(
  kode: KodeEsBalok,
  ritId: string,
  versi: string,
  pemesananId: string,
  oleh: Oleh,
  tx?: sql.Transaction
): Promise<void> {
  cekOleh(oleh);
  if (!pemesananId) throw new AppError("Pesanan tidak ditemukan");
  await dalamTransaksi(kode, tx, async (t) => {
    const { kepala } = await kunciRitBerversi(t, ritId, versi);
    await tolakBilaSelesaiMuat(t, ritId);

    const [p] = await bacaPesananMentah(t, [pemesananId], true, denganLockTimeout);
    if (!p || p.Void || p.Terhapus) throw new AppError("Pesanan tidak ditemukan");
    if (String(p.Tgl) !== kepala.tanggal) throw new AppError("Pesanan harus bertanggal sama dengan rit");

    // Semua baris detail pesanan ini di rit mana pun (tanpa kunci; lihat atas).
    const dRes = await jalankan(
      t.request().input("p", sql.VarChar(16), pemesananId),
      `SELECT d.PenjadwalanDetailID, d.PenjadwalanID, d.PemesananID, ISNULL(d.IsDeleted, 0) AS Terhapus,
              CASE WHEN j.PenjadwalanID IS NOT NULL AND ISNULL(j.IsDeleted, 0) = 0 THEN 1 ELSE 0 END AS RitHidup
       FROM PMP_PenjadwalanDetail d
       LEFT JOIN PMP_Penjadwalan j ON j.PenjadwalanID = d.PenjadwalanID
       WHERE d.PemesananID = @p
       ORDER BY d.PenjadwalanDetailID DESC;`
    );
    const baris = dRes.recordset as Record<string, unknown>[];
    const semua: DetailRit[] = baris.map((d) => ({
      id: String(d.PenjadwalanDetailID),
      ritId: d.PenjadwalanID == null ? null : String(d.PenjadwalanID),
      pemesananId: String(d.PemesananID),
      terhapus: !!d.Terhapus,
      stempel: "",
    }));
    // Baris aktif di rit yang terhapus/tidak ada tidak dihitung (sama dengan getPesananBelumTerjadwal).
    const ritHidup = new Set(baris.filter((d) => d.RitHidup).map((d) => String(d.PenjadwalanDetailID)));
    const aktif = semua.filter((d) => !d.terhapus && ritHidup.has(d.id));
    if (aktif.some((d) => d.ritId === ritId)) throw new AppError("Pesanan sudah ada di rit ini");
    if (aktif.length > 0) throw new AppError("Pesanan sudah ada di rit lain");

    // Data lama (PMPersada) masih punya baris IsDeleted = 1: hidupkan lagi
    // (utamakan yang dulu di rit ini). Selain itu INSERT baris baru.
    const lama = semua.find((d) => d.terhapus && d.ritId === ritId) ?? semua.find((d) => d.terhapus);
    if (lama) {
      const hidup = await jalankan(
        t
          .request()
          .input("id", sql.VarChar(16), lama.id)
          .input("rit", sql.VarChar(16), ritId)
          .input("ritLama", sql.VarChar(16), lama.ritId),
        `UPDATE PMP_PenjadwalanDetail SET IsDeleted = 0, PenjadwalanID = @rit, ModifiedDate = GETDATE()
         WHERE PenjadwalanDetailID = @id AND IsDeleted = 1
           AND (PenjadwalanID = @ritLama OR (@ritLama IS NULL AND PenjadwalanID IS NULL));
         SELECT @@ROWCOUNT AS Jumlah;`
      );
      if (jumlahBaris(hidup) !== 1) throw new AppError(PESAN_VERSI);
      const penjadwalan = await sentuhKepalaRit(t, [ritId]);
      await catatAudit(
        t,
        "tambah",
        "PMP_PenjadwalanDetail",
        ritId,
        { Detail: ringkasDetail(lama), Penjadwalan: [modifiedKepala(kepala)] },
        { Detail: { ...ringkasDetail(lama), PenjadwalanID: ritId, IsDeleted: false }, Penjadwalan: penjadwalan },
        oleh
      );
      return;
    }

    // Baris baru: ID = '01' + (maks + 1). MAX dibaca biasa tepat sebelum INSERT
    // (LIKE '01%' = LEFT(..,2) = '01' tetapi bisa seek); bentrok PK → ulang.
    let idBaru: string;
    try {
      idBaru = await denganUlangBentrok(async () => {
        const m = await jalankan(
          t.request(),
          `SELECT MAX(CAST(SUBSTRING(PenjadwalanDetailID, 3, 20) AS BIGINT)) AS Maks
           FROM PMP_PenjadwalanDetail
           WHERE PenjadwalanDetailID LIKE '01%';`
        );
        const maks = (m.recordset as { Maks: unknown }[])[0]?.Maks;
        const id = idDetailBerikut(maks == null ? null : BigInt(String(maks)));
        await jalankan(
          t
            .request()
            .input("id", sql.VarChar(16), id)
            .input("rit", sql.VarChar(16), ritId)
            .input("p", sql.VarChar(16), pemesananId),
          `INSERT INTO PMP_PenjadwalanDetail (PenjadwalanDetailID, PenjadwalanID, PemesananID, IsDeleted, ModifiedDate)
           VALUES (@id, @rit, @p, 0, GETDATE());`
        );
        return id;
      });
    } catch (e) {
      if ((e as { number?: number } | null)?.number === 2627) throw new AppError("Gagal membuat ID detail baru — coba lagi");
      throw e;
    }
    const penjadwalan = await sentuhKepalaRit(t, [ritId]);
    await catatAudit(
      t,
      "tambah",
      "PMP_PenjadwalanDetail",
      ritId,
      { Detail: null, Penjadwalan: [modifiedKepala(kepala)] },
      {
        Detail: { PenjadwalanDetailID: idBaru, PenjadwalanID: ritId, PemesananID: pemesananId, IsDeleted: false },
        Penjadwalan: penjadwalan,
      },
      oleh
    );
  });
}

// ---------------------------------------------------------------------------
// Pesanan: samakan qty dengan realisasi
// ---------------------------------------------------------------------------

export async function samakanQtyPesanan(
  kode: KodeEsBalok,
  pemesananId: string,
  versi: string,
  alasan: { kategori: string; teks: string | null },
  oleh: Oleh,
  tx?: sql.Transaction
): Promise<void> {
  cekOleh(oleh);
  const kategori = KATEGORI_ALASAN.find((k) => k.kode === alasan?.kategori);
  if (!kategori) throw new AppError("Kategori alasan tidak dikenal");
  const teksAlasan = teksAtauNull(alasan.teks);
  if (kategori.wajibTeks && !teksAlasan) throw new AppError(`Keterangan wajib diisi untuk alasan "${kategori.label}"`);
  if (teksAlasan && teksAlasan.length > 300) throw new AppError("Keterangan alasan maksimal 300 karakter");
  const kodeErp = KODE_ERP_ALASAN[kategori.kode] ?? null;

  await dalamTransaksi(kode, tx, async (t) => {
    const [p] = await bacaPesananMentah(t, [pemesananId], true, denganLockTimeout);
    if (!p || p.Void || p.Terhapus) throw new AppError("Pesanan tidak ditemukan");
    if (hitungVersiPesanan(p) !== versi) throw new AppError(PESAN_VERSI);

    // Qty (kecil, besar, JumlahPesanan) dan — bila ERP sudah mengisi JumlahTotal —
    // kolom *Total sudah sama → tidak ada yang ditulis (tanpa salinan, tanpa audit).
    const h = hitungSamakanQty(qtyDariBaris(p));
    if (!h.berubah) return;

    // Salinan qty asli sebelum diubah (bila belum pernah disalin).
    await jalankan(
      t.request().input("p", sql.VarChar(16), pemesananId),
      `INSERT INTO DashboardPemesananSalinanBalok (PemesananID, BalokKecilPesanan, BalokBesarPesanan, JumlahTotal, Sumber)
       SELECT PemesananID, BalokKecilPesanan, BalokBesarPesanan, JumlahTotal, 'samakan'
       FROM PMP_Pemesanan
       WHERE PemesananID = @p
         AND NOT EXISTS (SELECT 1 FROM DashboardPemesananSalinanBalok WHERE PemesananID = @p);`
    );

    // Kolom *Total hanya bila ERP sudah mengisinya (JumlahTotal lama ≠ 0).
    const dec = () => sql.Decimal(23, 4);
    const req = t
      .request()
      .input("p", sql.VarChar(16), pemesananId)
      .input("kecil", dec(), h.kecil)
      .input("besar", dec(), h.besar)
      .input("jumlah", dec(), h.jumlah);
    if (h.hitungTotal) {
      req.input("kecilTotal", dec(), h.kecilTotal).input("besarTotal", dec(), h.besarTotal).input("jumlahTotal", dec(), h.jumlahTotal);
    }
    if (kodeErp != null) req.input("alasan", sql.VarChar(16), kodeErp);
    const ubah = await jalankan(
      req,
      `UPDATE PMP_Pemesanan
       SET BalokKecilPesanan = @kecil, BalokBesarPesanan = @besar, JumlahPesanan = @jumlah,
           ${h.hitungTotal ? "BalokKecilTotal = @kecilTotal, BalokBesarTotal = @besarTotal, JumlahTotal = @jumlahTotal," : ""}
           ${kodeErp != null ? "AlasanBedaRealisasi = @alasan," : ""}
           ModifiedDate = GETDATE()
       WHERE PemesananID = @p;
       SELECT @@ROWCOUNT AS Jumlah;`
    );
    if (jumlahBaris(ubah) !== 1) throw new AppError(PESAN_VERSI);

    await jalankan(
      t
        .request()
        .input("p", sql.VarChar(16), pemesananId)
        .input("kategori", sql.VarChar(32), kategori.kode)
        .input("teks", sql.NVarChar(300), teksAlasan)
        .input("kodeErp", sql.VarChar(16), kodeErp)
        .input("olehId", sql.VarChar(64), oleh.id)
        .input("olehNama", sql.NVarChar(100), oleh.nama),
      `UPDATE DashboardPemesananAlasanBedaBalok
       SET Kategori = @kategori, Teks = @teks, KodeErp = @kodeErp, OlehID = @olehId, OlehNama = @olehNama, Pada = GETDATE()
       WHERE PemesananID = @p;
       IF @@ROWCOUNT = 0
         INSERT INTO DashboardPemesananAlasanBedaBalok (PemesananID, Kategori, Teks, KodeErp, OlehID, OlehNama)
         VALUES (@p, @kategori, @teks, @kodeErp, @olehId, @olehNama);`
    );

    const angka = (v: unknown) => (v == null ? null : Number(v));
    await catatAudit(
      t,
      "samakan_qty",
      "PMP_Pemesanan",
      pemesananId,
      {
        BalokKecilPesanan: angka(p.BalokKecilPesanan),
        BalokBesarPesanan: angka(p.BalokBesarPesanan),
        JumlahPesanan: angka(p.JumlahPesanan),
        ...(h.hitungTotal
          ? { BalokKecilTotal: angka(p.BalokKecilTotal), BalokBesarTotal: angka(p.BalokBesarTotal), JumlahTotal: angka(p.JumlahTotal) }
          : {}),
        ...(kodeErp != null ? { AlasanBedaRealisasi: p.AlasanBedaRealisasi ?? null } : {}),
      },
      {
        BalokKecilPesanan: h.kecil,
        BalokBesarPesanan: h.besar,
        JumlahPesanan: h.jumlah,
        ...(h.hitungTotal ? { BalokKecilTotal: h.kecilTotal, BalokBesarTotal: h.besarTotal, JumlahTotal: h.jumlahTotal } : {}),
        ...(kodeErp != null ? { AlasanBedaRealisasi: kodeErp } : {}),
        Alasan: { Kategori: kategori.kode, Teks: teksAlasan },
      },
      oleh
    );
  });
}

// ---------------------------------------------------------------------------
// Tabel dashboard: urutan, catatan, Selesai Muat, ambang
// ---------------------------------------------------------------------------

/** Cek keberadaan rit untuk tulis dashboard saja — tanpa kunci ERP. */
async function pastikanRitAda(t: sql.Transaction, ritId: string) {
  if (!(await bacaKepalaRit(t, ritId, false))) throw new AppError("Rit tidak ditemukan");
}

/** Ganti semua baris urutan rit (DELETE + INSERT). */
export async function simpanUrutan(
  kode: KodeEsBalok,
  ritId: string,
  urutan: UrutanSimpan[],
  oleh: Oleh,
  tx?: sql.Transaction
): Promise<void> {
  cekOleh(oleh);
  const daftar = Array.isArray(urutan) ? urutan : [];
  const ids = new Set<string>();
  for (const u of daftar) {
    if (!u?.pemesananId || !Number.isInteger(u.urutan)) throw new AppError("Urutan tidak valid");
    if (u.urutanSebelum != null && !Number.isInteger(u.urutanSebelum)) throw new AppError("Urutan tidak valid");
    if (ids.has(u.pemesananId)) throw new AppError("Urutan memuat pesanan ganda");
    ids.add(u.pemesananId);
  }

  await dalamTransaksi(kode, tx, async (t) => {
    await pastikanRitAda(t, ritId);
    await tolakBilaSelesaiMuat(t, ritId);
    if (daftar.length > 0) {
      const isi = new Set((await bacaDetailRit(t, ritId, denganLockTimeout)).filter((d) => !d.terhapus).map((d) => d.pemesananId));
      if (daftar.some((u) => !isi.has(u.pemesananId))) throw new AppError("Urutan memuat pesanan yang tidak ada di rit ini");
    }
    const lama = await jalankan(
      t.request().input("rit", sql.VarChar(16), ritId),
      `SELECT PemesananID, Urutan, Terkunci, UrutanSebelum
       FROM DashboardPengirimanUrutanBalok
       WHERE PenjadwalanID = @rit ORDER BY Urutan;`
    );
    await jalankan(
      t.request().input("rit", sql.VarChar(16), ritId),
      `DELETE FROM DashboardPengirimanUrutanBalok WHERE PenjadwalanID = @rit;`
    );
    for (const u of daftar) {
      await jalankan(
        t
          .request()
          .input("rit", sql.VarChar(16), ritId)
          .input("p", sql.VarChar(16), u.pemesananId)
          .input("urutan", sql.Int, u.urutan)
          .input("terkunci", sql.Bit, !!u.terkunci)
          .input("sebelum", sql.Int, u.urutanSebelum)
          .input("oleh", sql.VarChar(64), oleh.id),
        `INSERT INTO DashboardPengirimanUrutanBalok (PenjadwalanID, PemesananID, Urutan, Terkunci, UrutanSebelum, UpdatedByUserID)
         VALUES (@rit, @p, @urutan, @terkunci, @sebelum, @oleh);`
      );
    }
    await catatAudit(
      t,
      "urutan",
      "DashboardPengirimanUrutanBalok",
      ritId,
      (lama.recordset as Record<string, unknown>[]).map((r) => ({
        PemesananID: String(r.PemesananID),
        Urutan: Number(r.Urutan),
        Terkunci: !!r.Terkunci,
        UrutanSebelum: r.UrutanSebelum == null ? null : Number(r.UrutanSebelum),
      })),
      daftar.map((u) => ({
        PemesananID: u.pemesananId,
        Urutan: u.urutan,
        Terkunci: !!u.terkunci,
        UrutanSebelum: u.urutanSebelum,
      })),
      oleh
    );
  });
}

/** Catatan dashboard rit; teks kosong = hapus; maks 500 karakter. */
export async function simpanCatatanRit(
  kode: KodeEsBalok,
  ritId: string,
  teks: string,
  oleh: Oleh,
  tx?: sql.Transaction
): Promise<void> {
  cekOleh(oleh);
  const isi = teksAtauNull(teks);
  if (isi && isi.length > 500) throw new AppError("Catatan maksimal 500 karakter");

  await dalamTransaksi(kode, tx, async (t) => {
    await pastikanRitAda(t, ritId);
    const lama = await jalankan(
      t.request().input("rit", sql.VarChar(16), ritId),
      `SELECT Catatan FROM DashboardPengirimanCatatanBalok WHERE PenjadwalanID = @rit;`
    );
    const sebelum = (lama.recordset as { Catatan: string }[])[0]?.Catatan ?? null;
    const req = t
      .request()
      .input("rit", sql.VarChar(16), ritId)
      .input("catatan", sql.NVarChar(500), isi)
      .input("olehId", sql.VarChar(64), oleh.id)
      .input("olehNama", sql.NVarChar(100), oleh.nama);
    if (!isi) {
      await jalankan(req, `DELETE FROM DashboardPengirimanCatatanBalok WHERE PenjadwalanID = @rit;`);
    } else if (sebelum != null) {
      await jalankan(
        req,
        `UPDATE DashboardPengirimanCatatanBalok
         SET Catatan = @catatan, UpdatedByUserID = @olehId, UpdatedByNama = @olehNama, UpdatedAt = GETDATE()
         WHERE PenjadwalanID = @rit;`
      );
    } else {
      await jalankan(
        req,
        `INSERT INTO DashboardPengirimanCatatanBalok (PenjadwalanID, Catatan, UpdatedByUserID, UpdatedByNama)
         VALUES (@rit, @catatan, @olehId, @olehNama);`
      );
    }
    await catatAudit(t, "catatan", "DashboardPengirimanCatatanBalok", ritId, { Catatan: sebelum }, { Catatan: isi }, oleh);
  });
}

export async function tandaiSelesaiMuat(
  kode: KodeEsBalok,
  ritId: string,
  oleh: Oleh,
  tx?: sql.Transaction
): Promise<void> {
  cekOleh(oleh);
  await dalamTransaksi(kode, tx, async (t) => {
    await pastikanRitAda(t, ritId);
    const lama = await jalankan(
      t.request().input("rit", sql.VarChar(16), ritId),
      `SELECT DitandaiOlehID, DitandaiPada, DibatalkanOlehID, DibatalkanPada
       FROM DashboardPengirimanSelesaiMuatBalok WHERE PenjadwalanID = @rit;`
    );
    const b = (lama.recordset as Record<string, unknown>[])[0];
    if (b && b.DibatalkanPada == null) throw new AppError(PESAN_SELESAI_MUAT);
    const req = t
      .request()
      .input("rit", sql.VarChar(16), ritId)
      .input("olehId", sql.VarChar(64), oleh.id)
      .input("olehNama", sql.NVarChar(100), oleh.nama);
    if (b) {
      // Tandai ulang setelah dibatalkan: baris yang sama, pembatalan dikosongkan.
      await jalankan(
        req,
        `UPDATE DashboardPengirimanSelesaiMuatBalok
         SET DitandaiOlehID = @olehId, DitandaiOlehNama = @olehNama, DitandaiPada = GETDATE(),
             DibatalkanOlehID = NULL, DibatalkanPada = NULL
         WHERE PenjadwalanID = @rit;`
      );
    } else {
      await jalankan(
        req,
        `INSERT INTO DashboardPengirimanSelesaiMuatBalok (PenjadwalanID, DitandaiOlehID, DitandaiOlehNama)
         VALUES (@rit, @olehId, @olehNama);`
      );
    }
    await catatAudit(
      t,
      "selesai_muat",
      "DashboardPengirimanSelesaiMuatBalok",
      ritId,
      b ? { Aktif: false } : null,
      { Aktif: true },
      oleh
    );
  });
}

export async function batalSelesaiMuat(
  kode: KodeEsBalok,
  ritId: string,
  sudahKeluarPabrik: boolean,
  oleh: Oleh,
  tx?: sql.Transaction
): Promise<void> {
  cekOleh(oleh);
  if (!bolehBatalSelesaiMuat(sudahKeluarPabrik)) {
    throw new AppError("Rit sudah keluar pabrik — Selesai Muat tidak bisa dibatalkan");
  }
  await dalamTransaksi(kode, tx, async (t) => {
    if (!(await selesaiMuatAktif(t, ritId))) throw new AppError("Rit belum Selesai Muat");
    await jalankan(
      t.request().input("rit", sql.VarChar(16), ritId).input("olehId", sql.VarChar(64), oleh.id),
      `UPDATE DashboardPengirimanSelesaiMuatBalok
       SET DibatalkanOlehID = @olehId, DibatalkanPada = GETDATE()
       WHERE PenjadwalanID = @rit AND DibatalkanPada IS NULL;`
    );
    await catatAudit(
      t,
      "batal_selesai_muat",
      "DashboardPengirimanSelesaiMuatBalok",
      ritId,
      { Aktif: true },
      { Aktif: false },
      oleh
    );
  });
}

/** Simpan ambang Kesimpulan (sudah dirapikan gabungAmbang) sebagai JSON satu baris. */
export async function simpanAmbangBalok(
  kode: KodeEsBalok,
  ambang: unknown,
  oleh: Oleh,
  tx?: sql.Transaction
): Promise<void> {
  cekOleh(oleh);
  const json = JSON.stringify(gabungAmbang(ambang));
  await dalamTransaksi(kode, tx, async (t) => {
    const lama = await jalankan(t.request(), `SELECT AmbangJson FROM DashboardKesimpulanAmbangBalok WHERE Id = 1;`);
    const sebelum = (lama.recordset as { AmbangJson: string }[])[0]?.AmbangJson ?? null;
    const req = t.request().input("json", sql.NVarChar(sql.MAX), json).input("oleh", sql.VarChar(64), oleh.id);
    if (sebelum != null) {
      await jalankan(
        req,
        `UPDATE DashboardKesimpulanAmbangBalok SET AmbangJson = @json, UpdatedByUserID = @oleh, UpdatedAt = GETDATE() WHERE Id = 1;`
      );
    } else {
      await jalankan(req, `INSERT INTO DashboardKesimpulanAmbangBalok (Id, AmbangJson, UpdatedByUserID) VALUES (1, @json, @oleh);`);
    }
    let sebelumObj: unknown = sebelum;
    try {
      sebelumObj = sebelum == null ? null : JSON.parse(sebelum);
    } catch {
      // Simpan teks mentah bila JSON lama rusak.
    }
    await catatAudit(t, "ambang", "DashboardKesimpulanAmbangBalok", "1", sebelumObj, JSON.parse(json), oleh);
  });
}
