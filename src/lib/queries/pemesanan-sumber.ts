// Tabel samping Pemesanan (lihat scripts/create-pemesanan-sumber-ganda-tables.ts).
// Spec: docs/superpowers/specs/2026-11-30-pemesanan-marketing-ganda-papan-kendaraan-design.md "Data".
// - DashboardSalesOrderSumber: siapa/dari mana SO dibuat (MARKETING | OO).
//   SO tanpa baris = sumber tidak diketahui (SO lama / dibuat ERP).
// - DashboardPemesananBukanGanda: kelompok mitra+tanggal yang tanda gandanya
//   sudah diabaikan, beserta himpunan SO saat diabaikan.
import { getPool, sql } from "@/lib/db";
import { AppError } from "@/lib/action-result";
import type { Exec } from "@/lib/queries/mitra";
import { getAkunNamaMap } from "@/lib/queries/akun";

export type SumberSo = "MARKETING" | "OO";

export interface InfoSumberSo {
  sumber: SumberSo;
  akunId: string;
  akunNama: string | null;
  createdAt: string;
}

// Batas aman parameter MSSQL (maks 2100 per permintaan).
const UKURAN_POTONGAN = 1000;

function potong<T>(arr: T[]): T[][] {
  const hasil: T[][] = [];
  for (let i = 0; i < arr.length; i += UKURAN_POTONGAN) hasil.push(arr.slice(i, i + UKURAN_POTONGAN));
  return hasil;
}

/** Catat sumber pembuatan SO. Bila sudah ada baris untuk SO itu, dibiarkan (pencatatan pertama yang berlaku). */
export async function catatSumberSo(exec: Exec, salesOrderId: string, sumber: SumberSo, akunId: string): Promise<void> {
  await exec
    .request()
    .input("soId", sql.VarChar(16), salesOrderId)
    .input("sumber", sql.VarChar(12), sumber)
    .input("akunId", sql.VarChar(16), akunId)
    .query(`
      IF NOT EXISTS (SELECT 1 FROM DashboardSalesOrderSumber WHERE SalesOrderID = @soId)
        INSERT INTO DashboardSalesOrderSumber (SalesOrderID, Sumber, AkunID)
        VALUES (@soId, @sumber, @akunId)
    `);
}

/** Sumber SO per SalesOrderID; SO tanpa baris tidak ada di Map. Nama akun null bila Postgres gagal. */
export async function getSumberSo(ids: string[]): Promise<Map<string, InfoSumberSo>> {
  const unik = [...new Set(ids.filter(Boolean))];
  const hasil = new Map<string, InfoSumberSo>();
  if (unik.length === 0) return hasil;

  const pool = await getPool();
  const rows: { SalesOrderID: string; Sumber: SumberSo; AkunID: string; CreatedAt: Date }[] = [];
  for (const bagian of potong(unik)) {
    const req = pool.request();
    const param = bagian.map((id, i) => {
      req.input(`id${i}`, sql.VarChar(16), id);
      return `@id${i}`;
    });
    const res = await req.query(`
      SELECT SalesOrderID, Sumber, AkunID, CreatedAt
      FROM DashboardSalesOrderSumber
      WHERE SalesOrderID IN (${param.join(",")})
    `);
    rows.push(...res.recordset);
  }

  let nama = new Map<number, string>();
  const akunIds = rows.map((r) => Number(r.AkunID)).filter((n) => Number.isInteger(n));
  try {
    nama = await getAkunNamaMap(akunIds);
  } catch {
    // Postgres tak terjangkau — sumber tetap tampil tanpa nama akun.
  }

  for (const r of rows) {
    const n = Number(r.AkunID);
    hasil.set(r.SalesOrderID, {
      sumber: r.Sumber,
      akunId: r.AkunID,
      akunNama: Number.isInteger(n) ? (nama.get(n) ?? null) : null,
      createdAt: new Date(r.CreatedAt).toISOString(),
    });
  }
  return hasil;
}

/**
 * SO yang dicatat dengan sumber tertentu oleh satu akun dalam `hariTerakhir`
 * hari terakhir (menurut CreatedAt, jam server DB), terbaru dulu. Dipakai
 * "Pesanan saya" Aplikasi Marketing. Dibatasi 500 baris (jauh di atas volume
 * wajar satu marketing per 30 hari) agar aman untuk daftar IN berikutnya.
 */
export async function getSoSumberMilikAkun(
  sumber: SumberSo,
  akunId: string,
  hariTerakhir: number
): Promise<{ salesOrderId: string; createdAt: string }[]> {
  const pool = await getPool();
  const res = await pool
    .request()
    .input("sumber", sql.VarChar(12), sumber)
    .input("akunId", sql.VarChar(16), akunId)
    .input("hari", sql.Int, hariTerakhir)
    .query(`
      SELECT TOP 500 SalesOrderID, CreatedAt
      FROM DashboardSalesOrderSumber
      WHERE Sumber = @sumber AND AkunID = @akunId
        AND CreatedAt >= DATEADD(day, -@hari, GETDATE())
      ORDER BY CreatedAt DESC
    `);
  return (res.recordset as { SalesOrderID: string; CreatedAt: Date }[]).map((r) => ({
    salesOrderId: r.SalesOrderID,
    createdAt: new Date(r.CreatedAt).toISOString(),
  }));
}

/** Daftar SO yang diabaikan per KunciGanda; kunci tanpa baris tidak ada di Map. */
export async function getBukanGanda(kunci: string[]): Promise<Map<string, string[]>> {
  const unik = [...new Set(kunci.filter(Boolean))];
  const hasil = new Map<string, string[]>();
  if (unik.length === 0) return hasil;

  const pool = await getPool();
  for (const bagian of potong(unik)) {
    const req = pool.request();
    const param = bagian.map((k, i) => {
      req.input(`k${i}`, sql.VarChar(64), k);
      return `@k${i}`;
    });
    const res = await req.query(`
      SELECT KunciGanda, SalesOrderIDs
      FROM DashboardPemesananBukanGanda
      WHERE KunciGanda IN (${param.join(",")})
    `);
    for (const r of res.recordset as { KunciGanda: string; SalesOrderIDs: string }[]) {
      hasil.set(
        r.KunciGanda,
        r.SalesOrderIDs.split(",").map((s) => s.trim()).filter(Boolean)
      );
    }
  }
  return hasil;
}

/**
 * Semua tanda "bukan ganda" yang tanggal operasional kuncinya (bagian
 * "|YYYY-MM-DD") ≥ tanggalMin. Dipakai getSalesOrderList agar bisa berjalan
 * sejajar dengan query utama (tanpa menunggu daftar kunci) — tabelnya kecil
 * (hanya berisi kelompok yang diabaikan manual).
 */
export async function getBukanGandaSejak(tanggalMin: string): Promise<Map<string, string[]>> {
  const pool = await getPool();
  const res = await pool
    .request()
    .input("min", sql.VarChar(10), tanggalMin)
    .query(`
      SELECT KunciGanda, SalesOrderIDs
      FROM DashboardPemesananBukanGanda
      WHERE RIGHT(KunciGanda, 10) >= @min
    `);
  const hasil = new Map<string, string[]>();
  for (const r of res.recordset as { KunciGanda: string; SalesOrderIDs: string }[]) {
    hasil.set(r.KunciGanda, r.SalesOrderIDs.split(",").map((s) => s.trim()).filter(Boolean));
  }
  return hasil;
}

/** Simpan (MERGE) tanda "bukan ganda" untuk satu kelompok, menimpa daftar SO sebelumnya. */
export async function simpanBukanGanda(kunci: string, salesOrderIds: string[], akunId: string): Promise<void> {
  if (!kunci || kunci.length > 64) throw new AppError("Kunci kelompok ganda tidak valid.");
  const daftar = [...new Set(salesOrderIds.map((s) => s.trim()).filter(Boolean))].sort().join(",");
  if (!daftar) throw new AppError("Daftar pesanan kosong.");
  if (daftar.length > 400) throw new AppError("Terlalu banyak pesanan dalam satu kelompok untuk diabaikan.");

  const pool = await getPool();
  await pool
    .request()
    .input("kunci", sql.VarChar(64), kunci)
    .input("daftar", sql.VarChar(400), daftar)
    .input("akunId", sql.VarChar(16), akunId)
    .query(`
      MERGE DashboardPemesananBukanGanda WITH (HOLDLOCK) AS t
      USING (SELECT @kunci AS KunciGanda) AS s
        ON t.KunciGanda = s.KunciGanda
      WHEN MATCHED THEN
        UPDATE SET SalesOrderIDs = @daftar, OlehAkunID = @akunId, Pada = GETDATE()
      WHEN NOT MATCHED THEN
        INSERT (KunciGanda, SalesOrderIDs, OlehAkunID) VALUES (@kunci, @daftar, @akunId);
    `);
}
