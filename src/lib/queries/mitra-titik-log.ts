// Log riwayat titik mitra (DashboardMitraTitikLog, lihat
// scripts/create-mitra-titik-log-table.ts). Spec:
// docs/superpowers/specs/2026-11-28-akurasi-titik-mitra-design.md "Data" &
// "Fungsi bersama". SEMUA penulis titik (pin utama DashboardMitraLocation &
// Latitude/Longitude DashboardMitraLokasiPengiriman) wajib lewat sini:
// ubahTitikMitra / setMitraLocation, atau — bila menulis sendiri dalam
// transaksi pemanggil — bacaTitik sebelum menulis + catatPerubahanTitik
// dengan exec yang sama.
import { getPool, sql } from "@/lib/db";
import { AppError } from "@/lib/action-result";
import type { Exec } from "@/lib/queries/mitra";
import { setMitraLocation } from "@/lib/queries/mitra-location";
import { getAkunNamaMap } from "@/lib/queries/akun";
import { ajukanPerubahanTitik } from "@/lib/queries/mitra-titik-pengajuan";
import { jarakLogM, perluCatat, type Koordinat, type SumberTitik } from "@/lib/titik-mitra";

export { perluCatat } from "@/lib/titik-mitra";

/** Jalankan `fn` dalam `exec` pemanggil, atau dalam transaksi sendiri bila tanpa `exec`. */
export async function denganTransaksi<T>(exec: Exec | undefined, fn: (exec: Exec) => Promise<T>): Promise<T> {
  if (exec) return fn(exec);
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const hasil = await fn(tx);
    await tx.commit();
    return hasil;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

function keKoordinat(lat: unknown, lng: unknown): Koordinat | null {
  if (lat == null || lng == null) return null;
  return { lat: Number(lat), lng: Number(lng) };
}

/**
 * Titik tersimpan saat ini. `lokasiPengirimanId` null = pin utama
 * (DashboardMitraLocation); selain itu baris lokasi tambahan aktif milik
 * `bpId`. Dalam transaksi baris dikunci UPDLOCK (utama + HOLDLOCK) sampai commit.
 */
export async function bacaTitik(exec: Exec, bpId: string, lokasiPengirimanId: number | null): Promise<Koordinat | null> {
  const dalamTx = exec instanceof sql.Transaction;
  // Utama: HOLDLOCK juga mengunci "belum ada baris" agar dua penulis pertama
  // pin kosong tidak sama-sama membaca lama = null.
  const kunciUtama = dalamTx ? "WITH (UPDLOCK, HOLDLOCK)" : "";
  const kunci = dalamTx ? "WITH (UPDLOCK)" : "";
  const req = exec.request().input("bpId", sql.VarChar(16), bpId);
  const res =
    lokasiPengirimanId == null
      ? await req.query(`SELECT Latitude, Longitude FROM DashboardMitraLocation ${kunciUtama} WHERE BusinessPartnerID = @bpId`)
      : await req.input("id", sql.Int, lokasiPengirimanId).query(`
          SELECT Latitude, Longitude FROM DashboardMitraLokasiPengiriman ${kunci}
          WHERE LokasiPengirimanID = @id AND BusinessPartnerID = @bpId AND IsDeleted = 0`);
  const r = res.recordset[0] as { Latitude: number | null; Longitude: number | null } | undefined;
  return r ? keKoordinat(r.Latitude, r.Longitude) : null;
}

export interface PerubahanTitik {
  businessPartnerId: string;
  lokasiPengirimanId: number | null;
  lama: Koordinat | null;
  baru: Koordinat | null;
  sumber: SumberTitik;
  akunId: string;
  akurasiM?: number | null;
  jadwalDetailId?: number | null;
  visitLogId?: number | null;
}

/** INSERT satu baris log; tidak menulis apa pun bila `!perluCatat(lama, baru)`. */
export async function catatPerubahanTitik(exec: Exec, e: PerubahanTitik): Promise<void> {
  if (!perluCatat(e.lama, e.baru)) return;
  const akurasi = e.akurasiM != null && Number.isFinite(e.akurasiM) ? Math.round(e.akurasiM) : null;
  await exec
    .request()
    .input("bpId", sql.VarChar(16), e.businessPartnerId)
    .input("lokasiId", sql.Int, e.lokasiPengirimanId)
    .input("latLama", sql.Decimal(10, 7), e.lama?.lat ?? null)
    .input("lngLama", sql.Decimal(10, 7), e.lama?.lng ?? null)
    .input("latBaru", sql.Decimal(10, 7), e.baru?.lat ?? null)
    .input("lngBaru", sql.Decimal(10, 7), e.baru?.lng ?? null)
    .input("jarakM", sql.Int, jarakLogM(e.lama, e.baru))
    .input("sumber", sql.VarChar(20), e.sumber)
    .input("akurasiM", sql.Int, akurasi)
    .input("jadwalDetailId", sql.Int, e.jadwalDetailId ?? null)
    .input("visitLogRef", sql.Int, e.visitLogId ?? null)
    .input("akunId", sql.VarChar(16), e.akunId).query(`
      INSERT INTO DashboardMitraTitikLog
        (BusinessPartnerID, LokasiPengirimanID, LatLama, LngLama, LatBaru, LngBaru, JarakM,
         Sumber, AkurasiM, JadwalDetailID, VisitLogRef, OlehAkunID)
      VALUES
        (@bpId, @lokasiId, @latLama, @lngLama, @latBaru, @lngBaru, @jarakM,
         @sumber, @akurasiM, @jadwalDetailId, @visitLogRef, @akunId)
    `);
}

export interface UbahTitikInput {
  businessPartnerId: string;
  lokasiPengirimanId: number | null;
  lat: number;
  lng: number;
  sumber: SumberTitik;
  akunId: string;
  akurasiM?: number | null;
  jadwalDetailId?: number | null;
  visitLogId?: number | null;
}

/**
 * Pindahkan titik mitra + catat log, atomik: baca lama → tulis (utama via
 * setMitraLocation, Alamat geocode lama dipertahankan; tambahan via UPDATE
 * Latitude/Longitude) → log. Transaksi sendiri bila tanpa `exec`.
 */
export async function ubahTitikMitra(e: UbahTitikInput, exec?: Exec): Promise<{ lama: Koordinat | null }> {
  return denganTransaksi(exec, async (x) => {
    if (e.lokasiPengirimanId == null) {
      return setMitraLocation(
        {
          businessPartnerId: e.businessPartnerId,
          latitude: e.lat,
          longitude: e.lng,
          userId: e.akunId,
          sumber: e.sumber,
          akurasiM: e.akurasiM,
          jadwalDetailId: e.jadwalDetailId,
          visitLogId: e.visitLogId,
        },
        x
      );
    }
    const lama = await bacaTitik(x, e.businessPartnerId, e.lokasiPengirimanId);
    const res = await x
      .request()
      .input("bpId", sql.VarChar(16), e.businessPartnerId)
      .input("id", sql.Int, e.lokasiPengirimanId)
      .input("lat", sql.Decimal(10, 7), e.lat)
      .input("lng", sql.Decimal(10, 7), e.lng)
      .input("userId", sql.VarChar(16), e.akunId).query(`
        UPDATE DashboardMitraLokasiPengiriman
        SET Latitude = @lat, Longitude = @lng, UpdatedByUserID = @userId, UpdatedAt = GETDATE()
        WHERE LokasiPengirimanID = @id AND BusinessPartnerID = @bpId AND IsDeleted = 0
      `);
    if ((res.rowsAffected[0] ?? 0) === 0) throw new AppError("Lokasi pengiriman tidak ditemukan atau sudah dihapus.");
    await catatPerubahanTitik(x, {
      businessPartnerId: e.businessPartnerId,
      lokasiPengirimanId: e.lokasiPengirimanId,
      lama,
      baru: { lat: e.lat, lng: e.lng },
      sumber: e.sumber,
      akunId: e.akunId,
      akurasiM: e.akurasiM,
      jadwalDetailId: e.jadwalDetailId,
      visitLogId: e.visitLogId,
    });
    return { lama };
  });
}

export interface RiwayatTitikRow {
  titikLogId: number;
  lokasiPengirimanId: number | null;
  latLama: number | null;
  lngLama: number | null;
  latBaru: number | null;
  lngBaru: number | null;
  jarakM: number | null;
  sumber: SumberTitik;
  akurasiM: number | null;
  jadwalDetailId: number | null;
  olehAkunId: string;
  olehNama: string | null;
  /** ISO UTC; kolom Pada = GETDATE() server MSSQL yang berjalan di UTC (dicek 2026-11-28). */
  pada: string;
}

/** Riwayat titik satu mitra, terbaru dulu. Nama akun dari Postgres (null bila tak ketemu). */
export async function getRiwayatTitik(bpId: string, limit = 50): Promise<RiwayatTitikRow[]> {
  const pool = await getPool();
  const res = await pool
    .request()
    .input("bpId", sql.VarChar(16), bpId)
    .input("limit", sql.Int, Math.max(1, Math.min(500, Math.trunc(limit)))).query(`
      SELECT TOP (@limit) TitikLogID, LokasiPengirimanID, LatLama, LngLama, LatBaru, LngBaru, JarakM,
             Sumber, AkurasiM, JadwalDetailID, OlehAkunID, Pada
      FROM DashboardMitraTitikLog
      WHERE BusinessPartnerID = @bpId
      ORDER BY TitikLogID DESC
    `);
  const rows = res.recordset as {
    TitikLogID: number; LokasiPengirimanID: number | null;
    LatLama: number | null; LngLama: number | null; LatBaru: number | null; LngBaru: number | null;
    JarakM: number | null; Sumber: SumberTitik; AkurasiM: number | null; JadwalDetailID: number | null;
    OlehAkunID: string; Pada: Date;
  }[];

  let nama = new Map<number, string>();
  const ids = rows.map((r) => Number(r.OlehAkunID)).filter((n) => Number.isInteger(n));
  try {
    nama = await getAkunNamaMap(ids);
  } catch {
    // Postgres tak terjangkau — riwayat tetap tampil tanpa nama.
  }
  const angka = (v: unknown) => (v == null ? null : Number(v));
  return rows.map((r) => ({
    titikLogId: r.TitikLogID,
    lokasiPengirimanId: r.LokasiPengirimanID,
    latLama: angka(r.LatLama),
    lngLama: angka(r.LngLama),
    latBaru: angka(r.LatBaru),
    lngBaru: angka(r.LngBaru),
    jarakM: r.JarakM,
    sumber: r.Sumber,
    akurasiM: r.AkurasiM,
    jadwalDetailId: r.JadwalDetailID,
    olehAkunId: r.OlehAkunID,
    olehNama: nama.get(Number(r.OlehAkunID)) ?? null,
    pada: new Date(r.Pada).toISOString(),
  }));
}

/**
 * Validasi Rute: titik singgah armada (dugaan lokasi drop) dijadikan titik
 * mitra salah satu tujuan jadwal. Mitra & lokasi (utama / lokasi pengiriman
 * terpilih) diambil dari JadwalDetail di server — klien hanya mengirim ID
 * tujuan + koordinat. Snapshot alamat DO (Kirim*) sengaja tidak diubah:
 * pengiriman yang sudah jalan tetap tercatat dengan titik saat DO dibuat.
 */
function pastikanKoordinat(lat: number, lng: number): void {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new AppError("Koordinat tidak valid.");
  }
}

export async function ubahTitikDariValidasiRute(input: {
  jadwalDetailId: number;
  lat: number;
  lng: number;
  akunId: string;
}): Promise<{ nama: string; lama: Koordinat | null }> {
  const { jadwalDetailId, lat, lng } = input;
  pastikanKoordinat(lat, lng);
  const pool = await getPool();
  const r = await pool.request().input("id", sql.Int, jadwalDetailId).query<{
    BusinessPartnerID: string;
    LokasiPengirimanID: number | null;
    Nama: string;
    Cadangan: number;
  }>(`
    SELECT so.BusinessPartnerID, jd.LokasiPengirimanID, bp.Name AS Nama,
           CASE WHEN mc.BusinessPartnerID IS NULL THEN 0 ELSE 1 END AS Cadangan
    FROM DashboardPengirimanJadwalDetail jd
    JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
    JOIN BusinessPartner bp ON bp.BusinessPartnerID = so.BusinessPartnerID
    LEFT JOIN DashboardMitraCadangan mc ON mc.BusinessPartnerID = so.BusinessPartnerID
    WHERE jd.JadwalDetailID = @id
  `);
  const row = r.recordset[0];
  if (!row) throw new AppError("Tujuan pengiriman tidak ditemukan.");
  if (row.Cadangan) throw new AppError("Mitra Cadangan tidak memakai titik lokasi.");
  const lama = await bacaTitik(pool, row.BusinessPartnerID, row.LokasiPengirimanID);
  await ajukanPerubahanTitik({
    businessPartnerId: row.BusinessPartnerID,
    lokasiPengirimanId: row.LokasiPengirimanID,
    latLama: lama?.lat ?? null,
    lngLama: lama?.lng ?? null,
    latBaru: lat,
    lngBaru: lng,
    sumber: "VALIDASI_RUTE",
    olehAkunId: input.akunId,
    jadwalDetailId,
  });
  return { nama: row.Nama, lama };
}

export interface MitraUntukTitik {
  id: string; // BusinessPartnerID
  nama: string;
  wilayah: string | null;
  lat: number | null;
  lng: number | null;
}

/** Cari mitra (nama memuat `kata`) untuk pilihan "Mitra lain" di popup Validasi Rute. */
export async function cariMitraUntukTitik(kata: string, batas = 8): Promise<MitraUntukTitik[]> {
  const bersih = kata.trim().slice(0, 60);
  if (bersih.length < 2) return [];
  const pola = `%${bersih.replace(/[[\]%_]/g, "[$&]")}%`;
  const pool = await getPool();
  const r = await pool
    .request()
    .input("pola", sql.NVarChar(80), pola)
    .input("batas", sql.Int, batas).query<{
      BusinessPartnerID: string;
      Name: string;
      Wilayah: string | null;
      Latitude: number | null;
      Longitude: number | null;
    }>(`
      SELECT TOP (@batas) bp.BusinessPartnerID, bp.Name, NULLIF(LTRIM(RTRIM(bp.NPWPName)), '') AS Wilayah,
             ml.Latitude, ml.Longitude
      FROM BusinessPartner bp
      LEFT JOIN DashboardMitraLocation ml ON ml.BusinessPartnerID = bp.BusinessPartnerID
      WHERE ISNULL(bp.IsDeleted, 0) = 0
        AND bp.Name LIKE @pola
        AND NOT EXISTS (SELECT 1 FROM DashboardMitraCadangan mc WHERE mc.BusinessPartnerID = bp.BusinessPartnerID)
      ORDER BY CASE WHEN bp.Name LIKE SUBSTRING(@pola, 2, 80) THEN 0 ELSE 1 END, bp.Name
    `);
  return r.recordset.map((x) => ({
    id: x.BusinessPartnerID,
    nama: x.Name,
    wilayah: x.Wilayah,
    lat: x.Latitude != null ? Number(x.Latitude) : null,
    lng: x.Longitude != null ? Number(x.Longitude) : null,
  }));
}

/** Popup Validasi Rute, pilihan "Mitra lain": pindahkan titik UTAMA mitra di luar jadwal. */
export async function ubahTitikMitraLainDariValidasiRute(input: {
  businessPartnerId: string;
  lat: number;
  lng: number;
  akunId: string;
}): Promise<{ nama: string; lama: Koordinat | null }> {
  pastikanKoordinat(input.lat, input.lng);
  const pool = await getPool();
  const r = await pool.request().input("id", sql.VarChar(16), input.businessPartnerId).query<{ Nama: string; Cadangan: number }>(`
    SELECT bp.Name AS Nama,
           CASE WHEN EXISTS (SELECT 1 FROM DashboardMitraCadangan mc WHERE mc.BusinessPartnerID = bp.BusinessPartnerID) THEN 1 ELSE 0 END AS Cadangan
    FROM BusinessPartner bp
    WHERE bp.BusinessPartnerID = @id AND ISNULL(bp.IsDeleted, 0) = 0
  `);
  const row = r.recordset[0];
  if (!row) throw new AppError("Mitra tidak ditemukan.");
  if (row.Cadangan) throw new AppError("Mitra Cadangan tidak memakai titik lokasi.");
  const lama = await bacaTitik(pool, input.businessPartnerId, null);
  await ajukanPerubahanTitik({
    businessPartnerId: input.businessPartnerId,
    lokasiPengirimanId: null,
    latLama: lama?.lat ?? null,
    lngLama: lama?.lng ?? null,
    latBaru: input.lat,
    lngBaru: input.lng,
    sumber: "VALIDASI_RUTE",
    olehAkunId: input.akunId,
  });
  return { nama: row.Nama, lama };
}
