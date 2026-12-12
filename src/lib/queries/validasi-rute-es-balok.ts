// Data dialog Validasi Rute Es Balok (PMPutra/PMPersada/PMPakis).
// BACA-SAJA atas tabel ERP di DB "utama"; satu-satunya tulis di sini adalah
// salinan qty pesanan ke tabel dashboard DashboardPemesananSalinanBalok.
//
// Pesanan, agen/wilayah, retur, dan setara memakai getPesananBalokHari +
// setaraPesanan (sama dengan Papan). Kolom yang tidak dibawa PesananBalok
// (qty/harga mentah yang bisa NULL, JumlahTotal, Pembayaran, ModifiedDate
// presisi untuk versi) dibaca terpisah per PemesananID.
import { sql } from "@/lib/db";
import { getCompanyPool } from "@/lib/db-company";
import { AppError } from "@/lib/action-result";
import { balokSetara } from "@/lib/balok-setara";
import { gabungAmbang, type AmbangKesimpulan } from "@/lib/kesimpulan/ambang";
import type { MitraKandidat, TempatOverture } from "@/lib/kesimpulan/penjualan";
import { getPgPool } from "@/lib/pg";
import { setaraPesanan } from "@/lib/queries/papan-pengiriman-es-balok";
import { getPesananBalokHari, type KodeEsBalok, type PesananBalok } from "@/lib/queries/pemesanan-es-balok";
import {
  terapkanUrutan,
  versiPesanan,
  versiRit,
  type BarisVersi,
  type QtyPesanan,
  type UrutanSimpan,
} from "@/lib/validasi-rute-es-balok/aturan";

type Pool = Awaited<ReturnType<typeof getCompanyPool>>;
/** Pool atau transaksi: keduanya punya .request(). Dalam transaksi jalankan query berurutan, bukan Promise.all. */
export type Penjalan = Pool | sql.Transaction;

export interface PesananValidasi extends QtyPesanan {
  id: string;
  noDokumen: string;
  agenId: string | null;
  agen: string;
  wilayah: string | null;
  catatan: string | null;
  kecilRetur: number;
  besarRetur: number;
  pembayaran: number;
  alasanErp: string | null;
  setara: number;
  versi: string;
  urutan: UrutanSimpan | null;
  salinan: { kecil: number | null; besar: number | null; jumlahTotal: number | null; pada: string } | null;
  alasan: { kategori: string; teks: string | null; olehNama: string | null; pada: string } | null;
}

export interface RitValidasi {
  id: string;
  noDokumen: string;
  nomor: string;
  tanggal: string; // YYYY-MM-DD dari Tanggal
  kendaraanId: string;
  kendaraanNama: string;
  kapasitas: number | null;
  sopirId: string | null;
  sopir: string | null;
  kernetId: string | null;
  kernet: string | null;
  catatanErp: string | null;
  pesanan: PesananValidasi[]; // sudah diurutkan terapkanUrutan
  versi: string; // versiRit
  selesaiMuat: { olehNama: string | null; pada: string } | null;
  catatan: { teks: string; olehNama: string | null; pada: string } | null;
  urutanRit: string[]; // PenjadwalanID rit kendaraan ini pada tanggal itu, urut NoDokumen (untuk perjalananRit)
  ritLainHariIni: { id: string; nomor: string; kendaraanNama: string; selesaiMuat: boolean }[]; // tujuan Pindah
}

const teks = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim() : "";
  return s || null;
};

const angkaAtauNull = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const iso = (v: unknown): string => new Date(v as Date).toISOString();

// Sama dengan label kartu Papan (getPapanBalok): potongan ke-3 NoDokumen.
const nomorRit = (noDokumen: string) => noDokumen.split("/")[2] ?? noDokumen;

const BATAS_PARAM = 500;

function potong<T>(daftar: T[], ukuran = BATAS_PARAM): T[][] {
  const hasil: T[][] = [];
  for (let i = 0; i < daftar.length; i += ukuran) hasil.push(daftar.slice(i, i + ukuran));
  return hasil;
}

/** Pembungkus teks query (mis. LOCK_TIMEOUT jalur tulis); bawaan = apa adanya. */
export type Bungkus = (query: string) => string;
const apaAdanya: Bungkus = (q) => q;

/** Jalankan query `WHERE kolom IN (@i0, ...)` per potongan ID; `{IN}` diganti daftar parameter. */
async function queryPerId(
  pool: Penjalan,
  ids: string[],
  query: string,
  bungkus: Bungkus = apaAdanya
): Promise<Record<string, unknown>[]> {
  const baris: Record<string, unknown>[] = [];
  for (const bagian of potong([...new Set(ids)])) {
    const req = pool.request();
    const param = bagian.map((id, i) => {
      req.input(`i${i}`, sql.VarChar(16), id);
      return `@i${i}`;
    });
    const r = await req.query(bungkus(query.replace("{IN}", param.join(","))));
    baris.push(...(r.recordset as Record<string, unknown>[]));
  }
  return baris;
}

// ---------------------------------------------------------------------------
// Bahan versi — dipakai bersama jalur baca (dialog) dan jalur tulis
// (validasi-rute-es-balok-tulis.ts) supaya string versi keduanya identik byte
// demi byte untuk data yang sama. Jangan menyalin ekspresi ini ke tempat lain.
// ---------------------------------------------------------------------------

/** Ekspresi SQL ModifiedDate presisi milidetik (bahan versi rit/pesanan). */
export const sqlModified = (kolom: string) => `CONVERT(varchar(23), ${kolom}, 121)`;

/** Ekspresi SQL rowversion detail sebagai teks heksadesimal (bahan versi rit). */
export const SQL_STEMPEL = "CONVERT(varchar(20), CAST([Timestamp] AS binary(8)), 1)";

export interface DetailRit {
  id: string;
  ritId: string | null;
  pemesananId: string;
  terhapus: boolean;
  stempel: string;
}

/**
 * Semua baris PMP_PenjadwalanDetail rit (termasuk terhapus). Tanpa petunjuk
 * kunci, juga di jalur tulis: tabel ini tidak berindeks PenjadwalanID, kunci
 * di sini akan memindai + mengunci seluruh tabel milik ERP desktop.
 */
export async function bacaDetailRit(p: Penjalan, ritId: string, bungkus: Bungkus = apaAdanya): Promise<DetailRit[]> {
  const r = await p
    .request()
    .input("id", sql.VarChar(16), ritId)
    .query(
      bungkus(`
      SELECT PenjadwalanDetailID, PenjadwalanID, PemesananID, ISNULL(IsDeleted, 0) AS Terhapus,
             ${SQL_STEMPEL} AS Stempel
      FROM PMP_PenjadwalanDetail WHERE PenjadwalanID = @id
    `)
    );
  return (r.recordset as Record<string, unknown>[]).map((d) => ({
    id: String(d.PenjadwalanDetailID),
    ritId: d.PenjadwalanID == null ? null : String(d.PenjadwalanID),
    pemesananId: String(d.PemesananID),
    terhapus: !!d.Terhapus,
    stempel: String(d.Stempel ?? ""),
  }));
}

/** Versi rit dari teks `sqlModified(j.ModifiedDate)` mentah + baris bacaDetailRit. */
export function hitungVersiRit(modified: unknown, detail: DetailRit[]): string {
  const baris: BarisVersi[] = detail.map((d) => ({ id: d.id, aktif: !d.terhapus, ritId: d.ritId, stempel: d.stempel }));
  return versiRit(teks(modified), baris);
}

/**
 * Baris mentah PMP_Pemesanan per ID (qty/harga yang bisa NULL, total,
 * Pembayaran, Modified untuk versi, status). `kunci` = WITH (UPDLOCK, ROWLOCK) per PK.
 */
export async function bacaPesananMentah(
  p: Penjalan,
  ids: string[],
  kunci = false,
  bungkus: Bungkus = apaAdanya
): Promise<Record<string, unknown>[]> {
  return queryPerId(
    p,
    ids,
    `SELECT PemesananID, BalokKecilPesanan, BalokBesarPesanan, JumlahPesanan, BalokKecilRealisasi, BalokBesarRealisasi,
            BalokKecilHarga, BalokBesarHarga, BalokKecilTotal, BalokBesarTotal, JumlahTotal, Pembayaran,
            AlasanBedaRealisasi, ISNULL(IsVoid, 0) AS Void, ISNULL(IsDeleted, 0) AS Terhapus,
            CONVERT(varchar(10), Tanggal, 23) AS Tgl, ${sqlModified("ModifiedDate")} AS Modified
     FROM PMP_Pemesanan${kunci ? " WITH (UPDLOCK, ROWLOCK)" : ""} WHERE PemesananID IN ({IN})`,
    bungkus
  );
}

/** QtyPesanan dari baris bacaPesananMentah (NULL tetap null), termasuk JumlahPesanan & total per ukuran. */
export function qtyDariBaris(m: Record<string, unknown>): QtyPesanan {
  return {
    jumlahPesanan: angkaAtauNull(m.JumlahPesanan),
    kecilTotal: angkaAtauNull(m.BalokKecilTotal),
    besarTotal: angkaAtauNull(m.BalokBesarTotal),
    kecilPesanan: angkaAtauNull(m.BalokKecilPesanan),
    besarPesanan: angkaAtauNull(m.BalokBesarPesanan),
    kecilRealisasi: angkaAtauNull(m.BalokKecilRealisasi),
    besarRealisasi: angkaAtauNull(m.BalokBesarRealisasi),
    kecilHarga: angkaAtauNull(m.BalokKecilHarga),
    besarHarga: angkaAtauNull(m.BalokBesarHarga),
    jumlahTotal: angkaAtauNull(m.JumlahTotal),
  };
}

/** Versi pesanan dari baris bacaPesananMentah. */
export function hitungVersiPesanan(m: Record<string, unknown>): string {
  return versiPesanan({ modified: teks(m.Modified), ...qtyDariBaris(m) });
}

/** Lengkapi PesananBalok dengan kolom mentah, salinan, alasan dashboard, dan urutan tersimpan. */
async function lengkapiPesanan(
  pool: Pool,
  daftar: PesananBalok[],
  urutan: Map<string, UrutanSimpan>
): Promise<PesananValidasi[]> {
  if (daftar.length === 0) return [];
  const ids = daftar.map((p) => p.id);
  const [mentah, salinan, alasan] = await Promise.all([
    bacaPesananMentah(pool, ids),
    queryPerId(
      pool,
      ids,
      `SELECT PemesananID, BalokKecilPesanan, BalokBesarPesanan, JumlahTotal, DiambilPada
       FROM DashboardPemesananSalinanBalok WHERE PemesananID IN ({IN})`
    ),
    queryPerId(
      pool,
      ids,
      `SELECT PemesananID, Kategori, Teks, OlehNama, Pada
       FROM DashboardPemesananAlasanBedaBalok WHERE PemesananID IN ({IN})`
    ),
  ]);
  const mentahById = new Map(mentah.map((r) => [String(r.PemesananID), r]));
  const salinanById = new Map(salinan.map((r) => [String(r.PemesananID), r]));
  const alasanById = new Map(alasan.map((r) => [String(r.PemesananID), r]));

  return daftar.map((p) => {
    const m = mentahById.get(p.id) ?? {};
    const qty = qtyDariBaris(m);
    const s = salinanById.get(p.id);
    const a = alasanById.get(p.id);
    return {
      id: p.id,
      noDokumen: p.noDokumen,
      // Di-trim sama dengan kunci pin (getPinAgenEsBalok) dan bpId kandidat.
      agenId: teks(p.agenId),
      agen: p.agen,
      wilayah: p.wilayah,
      catatan: p.catatan,
      ...qty,
      kecilRetur: p.returKecil,
      besarRetur: p.returBesar,
      pembayaran: angkaAtauNull(m.Pembayaran) ?? 0,
      alasanErp: p.alasanBeda,
      setara: setaraPesanan(p),
      versi: hitungVersiPesanan(m),
      urutan: urutan.get(p.id) ?? null,
      salinan: s
        ? {
            kecil: angkaAtauNull(s.BalokKecilPesanan),
            besar: angkaAtauNull(s.BalokBesarPesanan),
            jumlahTotal: angkaAtauNull(s.JumlahTotal),
            pada: iso(s.DiambilPada),
          }
        : null,
      alasan: a
        ? { kategori: String(a.Kategori), teks: teks(a.Teks), olehNama: teks(a.OlehNama), pada: iso(a.Pada) }
        : null,
    };
  });
}

const urutNamaAgen = (a: PesananBalok, b: PesananBalok) => a.agen.localeCompare(b.agen, "id");

export async function getRitValidasi(kode: KodeEsBalok, ritId: string): Promise<RitValidasi> {
  if (!ritId) throw new AppError("Rit tidak ditemukan");
  const pool = await getCompanyPool(kode, "utama");

  const ritRes = await pool
    .request()
    .input("id", sql.VarChar(16), ritId)
    .query(`
      SELECT j.PenjadwalanID, j.NoDokumen, CONVERT(varchar(10), j.Tanggal, 23) AS Tgl, j.DaftarKendaraanID,
             j.Catatan, j.SopirID, j.KernetID, s.Nama AS Sopir, kn.Nama AS Kernet,
             k.Nama AS Kendaraan, k.MaxQty, ${sqlModified("j.ModifiedDate")} AS Modified
      FROM PMP_Penjadwalan j
      LEFT JOIN PMP_Sopir s ON s.SopirID = j.SopirID
      LEFT JOIN PMP_Sopir kn ON kn.SopirID = j.KernetID
      LEFT JOIN PMP_DaftarKendaraan k ON k.DaftarKendaraanID = j.DaftarKendaraanID
      WHERE j.PenjadwalanID = @id AND ISNULL(j.IsDeleted, 0) = 0
    `);
  const j = (ritRes.recordset as Record<string, unknown>[])[0];
  if (!j) throw new AppError("Rit tidak ditemukan");

  const tanggal = String(j.Tgl);
  const kendaraanId = String(j.DaftarKendaraanID ?? "");
  const mulai = new Date(`${tanggal}T00:00:00Z`);
  const akhir = new Date(mulai);
  akhir.setUTCDate(akhir.getUTCDate() + 1);

  const [detail, pesananHari, ritHariRes, catatanRes, urutanRes] = await Promise.all([
    // Semua baris detail rit ini (termasuk terhapus) — dasar versi rit.
    bacaDetailRit(pool, ritId),
    getPesananBalokHari(kode, tanggal),
    // Semua rit tanggal itu (urutan sama dengan getPapanBalok: NoDokumen).
    pool
      .request()
      .input("mulai", sql.DateTime, mulai)
      .input("akhir", sql.DateTime, akhir)
      .query(`
        SELECT j.PenjadwalanID, j.NoDokumen, j.DaftarKendaraanID, k.Nama AS Kendaraan,
               m.DitandaiOlehNama, m.DitandaiPada,
               CASE WHEN m.PenjadwalanID IS NULL THEN 0 ELSE 1 END AS SelesaiMuat
        FROM PMP_Penjadwalan j
        LEFT JOIN PMP_DaftarKendaraan k ON k.DaftarKendaraanID = j.DaftarKendaraanID
        LEFT JOIN DashboardPengirimanSelesaiMuatBalok m ON m.PenjadwalanID = j.PenjadwalanID AND m.DibatalkanPada IS NULL
        WHERE ISNULL(j.IsDeleted, 0) = 0 AND j.Tanggal >= @mulai AND j.Tanggal < @akhir
        ORDER BY j.NoDokumen
      `),
    pool
      .request()
      .input("id", sql.VarChar(16), ritId)
      .query(`SELECT Catatan, UpdatedByNama, UpdatedAt FROM DashboardPengirimanCatatanBalok WHERE PenjadwalanID = @id`),
    pool
      .request()
      .input("id", sql.VarChar(16), ritId)
      .query(`
        SELECT PemesananID, Urutan, Terkunci, UrutanSebelum
        FROM DashboardPengirimanUrutanBalok WHERE PenjadwalanID = @id
      `),
  ]);


  // Pesanan aktif rit ini; pesanan void/terhapus atau bertanggal lain
  // tidak tampil (sama dengan Papan).
  const idAktif = new Set(detail.filter((d) => !d.terhapus).map((d) => d.pemesananId));
  const daftar = pesananHari.filter((p) => idAktif.has(p.id)).sort(urutNamaAgen);

  const urutanSimpan: UrutanSimpan[] = (urutanRes.recordset as Record<string, unknown>[]).map((u) => ({
    pemesananId: String(u.PemesananID),
    urutan: Number(u.Urutan),
    terkunci: !!u.Terkunci,
    urutanSebelum: angkaAtauNull(u.UrutanSebelum),
  }));
  const pesanan = terapkanUrutan(
    await lengkapiPesanan(pool, daftar, new Map(urutanSimpan.map((u) => [u.pemesananId, u]))),
    urutanSimpan
  );

  const ritHari = ritHariRes.recordset as Record<string, unknown>[];
  const ini = ritHari.find((r) => String(r.PenjadwalanID) === ritId);
  const c = (catatanRes.recordset as Record<string, unknown>[])[0];
  const noDokumen = String(j.NoDokumen ?? "");
  const kapasitas = Number(j.MaxQty);

  return {
    id: ritId,
    noDokumen,
    nomor: nomorRit(noDokumen),
    tanggal,
    kendaraanId,
    kendaraanNama: teks(j.Kendaraan) ?? (kendaraanId || "Tanpa kendaraan"),
    kapasitas: Number.isFinite(kapasitas) && kapasitas > 0 ? kapasitas : null,
    sopirId: teks(j.SopirID),
    sopir: teks(j.Sopir),
    kernetId: teks(j.KernetID),
    kernet: teks(j.Kernet),
    catatanErp: teks(j.Catatan),
    pesanan,
    versi: hitungVersiRit(j.Modified, detail),
    selesaiMuat: ini?.SelesaiMuat ? { olehNama: teks(ini.DitandaiOlehNama), pada: iso(ini.DitandaiPada) } : null,
    catatan: c ? { teks: String(c.Catatan), olehNama: teks(c.UpdatedByNama), pada: iso(c.UpdatedAt) } : null,
    urutanRit: ritHari
      .filter((r) => String(r.DaftarKendaraanID ?? "") === kendaraanId)
      .map((r) => String(r.PenjadwalanID)),
    ritLainHariIni: ritHari
      .filter((r) => String(r.PenjadwalanID) !== ritId)
      .map((r) => {
        const kid = String(r.DaftarKendaraanID ?? "");
        return {
          id: String(r.PenjadwalanID),
          nomor: nomorRit(String(r.NoDokumen ?? "")),
          kendaraanNama: teks(r.Kendaraan) ?? (kid || "Tanpa kendaraan"),
          selesaiMuat: !!r.SelesaiMuat,
        };
      }),
  };
}

/** Sopir/kernet aktif (PMP_Sopir tidak terhapus), urut nama. */
export async function getSopirEsBalok(kode: KodeEsBalok): Promise<{ id: string; nama: string }[]> {
  const pool = await getCompanyPool(kode, "utama");
  const r = await pool.request().query(`
    SELECT SopirID, Nama FROM PMP_Sopir
    WHERE ISNULL(IsDeleted, 0) = 0 AND NULLIF(LTRIM(RTRIM(Nama)), '') IS NOT NULL
    ORDER BY Nama, SopirID
  `);
  // ID di-trim sama dengan getRitValidasi (teks()) supaya pilihan cocok dengan rit.sopirId/kernetId.
  return (r.recordset as { SopirID: string; Nama: string }[]).map((s) => ({ id: String(s.SopirID).trim(), nama: s.Nama.trim() }));
}

/** Pesanan tanggal itu (tidak void/terhapus) yang belum punya detail aktif di rit mana pun, urut nama agen. */
export async function getPesananBelumTerjadwal(kode: KodeEsBalok, tanggal: string): Promise<PesananValidasi[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || Number.isNaN(Date.parse(tanggal))) throw new AppError("Tanggal tidak valid");
  const pool = await getCompanyPool(kode, "utama");
  const daftar = (await getPesananBalokHari(kode, tanggal)).filter((p) => !p.noJadwal).sort(urutNamaAgen);
  return lengkapiPesanan(pool, daftar, new Map());
}

/**
 * Simpan salinan qty pesanan asli (Sumber 'papan') bila belum ada. Pesanan
 * yang rit-nya sudah Selesai Muat dilewati — isinya dianggap sudah final.
 */
export async function simpanSalinanPesanan(kode: KodeEsBalok, pesananIds: string[]): Promise<void> {
  const ids = [...new Set(pesananIds.filter(Boolean))];
  if (ids.length === 0) return;
  const pool = await getCompanyPool(kode, "utama");
  for (const bagian of potong(ids)) {
    const req = pool.request();
    const param = bagian.map((id, i) => {
      req.input(`i${i}`, sql.VarChar(16), id);
      return `@i${i}`;
    });
    try {
      await req.query(`
        INSERT INTO DashboardPemesananSalinanBalok (PemesananID, BalokKecilPesanan, BalokBesarPesanan, JumlahTotal, Sumber)
        SELECT p.PemesananID, p.BalokKecilPesanan, p.BalokBesarPesanan, p.JumlahTotal, 'papan'
        FROM PMP_Pemesanan p
        WHERE p.PemesananID IN (${param.join(",")})
          AND ISNULL(p.IsDeleted, 0) = 0 AND ISNULL(p.IsVoid, 0) = 0
          AND NOT EXISTS (SELECT 1 FROM DashboardPemesananSalinanBalok s WHERE s.PemesananID = p.PemesananID)
          AND NOT EXISTS (
            SELECT 1 FROM PMP_PenjadwalanDetail d
            JOIN DashboardPengirimanSelesaiMuatBalok m ON m.PenjadwalanID = d.PenjadwalanID AND m.DibatalkanPada IS NULL
            WHERE d.PemesananID = p.PemesananID AND ISNULL(d.IsDeleted, 0) = 0
          )
      `);
    } catch (e) {
      // Bentrok PK = pemanggilan bersamaan sudah menyimpan salinan yang sama.
      if ((e as { number?: number } | null)?.number !== 2627) throw e;
    }
  }
}

/** Pin mitra (DashboardAgenLocation, DB utama) per AgenID — sama dengan pin Papan. */
export async function getPinAgenEsBalok(
  kode: KodeEsBalok,
  agenIds: string[]
): Promise<Record<string, { lat: number; lng: number }>> {
  const ids = [...new Set(agenIds.filter(Boolean))];
  const pin: Record<string, { lat: number; lng: number }> = {};
  if (ids.length === 0) return pin;
  const pool = await getCompanyPool(kode, "utama");
  const baris = await queryPerId(pool, ids, `SELECT AgenID, Latitude, Longitude FROM DashboardAgenLocation WHERE AgenID IN ({IN})`);
  for (const r of baris) {
    if (r.Latitude != null && r.Longitude != null) pin[String(r.AgenID).trim()] = { lat: Number(r.Latitude), lng: Number(r.Longitude) };
  }
  return pin;
}

/** Ambang Kesimpulan Es Balok (DashboardKesimpulanAmbangBalok), dirapikan gabungAmbang; galat/kosong → bawaan. */
export async function getAmbangBalok(kode: KodeEsBalok): Promise<AmbangKesimpulan> {
  try {
    const pool = await getCompanyPool(kode, "utama");
    const r = await pool.request().query(`SELECT AmbangJson FROM DashboardKesimpulanAmbangBalok WHERE Id = 1`);
    const json = (r.recordset as { AmbangJson: string | null }[])[0]?.AmbangJson;
    return gabungAmbang(json ? JSON.parse(json) : null);
  } catch (err) {
    console.warn("[validasi-rute-es-balok] ambang gagal dibaca, pakai bawaan:", err instanceof Error ? err.message : err);
    return gabungAmbang(null);
  }
}

export interface KotakWilayah {
  latMin: number;
  latMax: number;
  lngMin: number;
  lngMax: number;
}

const HARI_RIWAYAT = 180;

/**
 * Kandidat Penjualan Es Balok: agen ber-pin (DashboardAgenLocation) di dalam
 * kotak, dengan tanggal pesanan 180 hari s.d. `tanggal` (satu tanggal per
 * hari, terbaru dulu) dan rata-rata balok setara (realisasi − retur) per
 * pesanan yang terealisasi. Agen pada `kecuali` tidak diikutkan.
 */
export async function getKandidatAgenEsBalok(
  kode: KodeEsBalok,
  kotak: KotakWilayah,
  tanggal: string,
  kecuali: Set<string>
): Promise<MitraKandidat[]> {
  const pool = await getCompanyPool(kode, "utama");
  const r = await pool
    .request()
    .input("latMin", sql.Float, kotak.latMin)
    .input("latMax", sql.Float, kotak.latMax)
    .input("lngMin", sql.Float, kotak.lngMin)
    .input("lngMax", sql.Float, kotak.lngMax)
    .input("tgl", sql.DateTime, new Date(`${tanggal}T00:00:00Z`))
    .query(`
      SELECT a.AgenID, a.Nama, loc.Latitude, loc.Longitude,
             (SELECT TOP 1 w.Nama FROM PMP_AgenDetail ad JOIN PMP_Wilayah w ON w.WilayahID = ad.RegionID
              WHERE ad.AgenID = a.AgenID AND ISNULL(ad.IsDeleted, 0) = 0) AS Wilayah
      FROM DashboardAgenLocation loc
      JOIN PMP_Agen a ON a.AgenID = loc.AgenID
      WHERE ISNULL(a.IsDeleted, 0) = 0
        AND loc.Latitude BETWEEN @latMin AND @latMax AND loc.Longitude BETWEEN @lngMin AND @lngMax;
      SELECT p.AgenID, CONVERT(varchar(10), p.Tanggal, 23) AS Tgl,
             p.BalokKecilRealisasi, p.BalokBesarRealisasi, p.BalokKecilRetur, p.BalokBesarRetur
      FROM PMP_Pemesanan p
      WHERE ISNULL(p.IsDeleted, 0) = 0 AND ISNULL(p.IsVoid, 0) = 0
        AND p.Tanggal >= DATEADD(DAY, -${HARI_RIWAYAT}, @tgl) AND p.Tanggal < DATEADD(DAY, 1, @tgl)
        AND p.AgenID IN (
          SELECT loc.AgenID FROM DashboardAgenLocation loc
          WHERE loc.Latitude BETWEEN @latMin AND @latMax AND loc.Longitude BETWEEN @lngMin AND @lngMax
        );
    `);
  const [agenRows, pesananRows] = r.recordsets as unknown as Record<string, unknown>[][];
  const kumpul = new Map<string, { tgl: Set<string>; jumlah: number; n: number }>();
  for (const p of pesananRows) {
    const id = String(p.AgenID).trim();
    let k = kumpul.get(id);
    if (!k) kumpul.set(id, (k = { tgl: new Set(), jumlah: 0, n: 0 }));
    k.tgl.add(String(p.Tgl));
    const setara = Math.max(
      0,
      balokSetara(
        (angkaAtauNull(p.BalokKecilRealisasi) ?? 0) - (angkaAtauNull(p.BalokKecilRetur) ?? 0),
        (angkaAtauNull(p.BalokBesarRealisasi) ?? 0) - (angkaAtauNull(p.BalokBesarRetur) ?? 0)
      )
    );
    // Pesanan belum terealisasi (setara 0) tidak ikut dirata-rata.
    if (setara > 0) {
      k.jumlah += setara;
      k.n++;
    }
  }
  return agenRows
    .filter((a) => a.Latitude != null && a.Longitude != null && !kecuali.has(String(a.AgenID).trim()))
    .map((a) => {
      const id = String(a.AgenID).trim();
      const k = kumpul.get(id);
      return {
        bpId: id,
        nama: String(a.Nama ?? "Mitra tidak diketahui").trim(),
        marketing: null,
        lat: Number(a.Latitude),
        lng: Number(a.Longitude),
        tanggalPesanan: k ? [...k.tgl].sort().reverse() : [],
        rataKantong: k && k.n > 0 ? k.jumlah / k.n : null,
        wilayah: teks(a.Wilayah),
        kecamatan: null,
      };
    });
}

/** Tempat Overture (Postgres) di dalam kotak dengan confidence ≥ batas — SQL sama dengan Kesimpulan Es Kristal. */
export async function getTempatOvertureEsBalok(kotak: KotakWilayah, confidenceMin: number): Promise<TempatOverture[]> {
  const r = await getPgPool().query<TempatOverture>(
    `SELECT id, nama, kategori, confidence, lat, lng, alamat,
            to_jsonb(t) ->> 'telepon' AS telepon, to_jsonb(t) ->> 'jam_buka' AS "jamBuka"
     FROM tempat_overture t
     WHERE lat BETWEEN $1 AND $2 AND lng BETWEEN $3 AND $4 AND confidence >= $5`,
    [kotak.latMin, kotak.latMax, kotak.lngMin, kotak.lngMax, confidenceMin]
  );
  return r.rows.map((o) => ({
    ...o,
    confidence: Number(o.confidence),
    lat: Number(o.lat),
    lng: Number(o.lng),
    telepon: o.telepon ?? null,
    jamBuka: o.jamBuka ?? null,
  }));
}
