import { getPool, sql } from "@/lib/db";
import { AppError } from "@/lib/action-result";

// Catatan singkat opsional per Jadwal (header Validasi Rute). Murni
// informasi — tidak dibaca alur pengiriman mana pun. Tabel dibuat oleh
// scripts/create-jadwal-catatan-table.ts per tenant.
export interface JadwalCatatan {
  catatan: string;
  olehNama: string | null;
  pada: string; // ISO
}

export const CATATAN_JADWAL_MAKS = 300;

// SQL Server 208 = "Invalid object name": tenant yang tabelnya belum dibuat.
function tabelBelumAda(e: unknown): boolean {
  return typeof e === "object" && e != null && (e as { number?: number }).number === 208;
}

export async function getJadwalCatatan(jadwalId: number): Promise<JadwalCatatan | null> {
  const pool = await getPool();
  try {
    const r = await pool
      .request()
      .input("jadwalId", sql.Int, jadwalId)
      .query(`SELECT Catatan, OlehNama, Pada FROM DashboardPengirimanJadwalCatatan WHERE JadwalID = @jadwalId`);
    const row = r.recordset[0] as { Catatan: string; OlehNama: string | null; Pada: Date } | undefined;
    return row ? { catatan: row.Catatan, olehNama: row.OlehNama, pada: row.Pada.toISOString() } : null;
  } catch (e) {
    if (tabelBelumAda(e)) return null;
    throw e;
  }
}

/** Catatan kosong = hapus. Mengembalikan catatan tersimpan (null bila dihapus). */
export async function simpanJadwalCatatan(input: {
  jadwalId: number;
  catatan: string | null;
  akunId: string;
  nama: string | null;
}): Promise<JadwalCatatan | null> {
  const pool = await getPool();
  try {
    if (input.catatan == null) {
      await pool
        .request()
        .input("jadwalId", sql.Int, input.jadwalId)
        .query(`DELETE FROM DashboardPengirimanJadwalCatatan WHERE JadwalID = @jadwalId`);
      return null;
    }
    await pool
      .request()
      .input("jadwalId", sql.Int, input.jadwalId)
      .input("catatan", sql.NVarChar(CATATAN_JADWAL_MAKS), input.catatan)
      .input("akunId", sql.VarChar(16), input.akunId)
      .input("nama", sql.NVarChar(100), input.nama).query(`
        MERGE DashboardPengirimanJadwalCatatan WITH (HOLDLOCK) AS t
        USING (SELECT @jadwalId AS JadwalID) AS s ON t.JadwalID = s.JadwalID
        WHEN MATCHED THEN UPDATE SET Catatan = @catatan, OlehAkunID = @akunId, OlehNama = @nama, Pada = GETDATE()
        WHEN NOT MATCHED THEN INSERT (JadwalID, Catatan, OlehAkunID, OlehNama) VALUES (@jadwalId, @catatan, @akunId, @nama);
      `);
  } catch (e) {
    if (tabelBelumAda(e)) throw new AppError("Fitur catatan belum diaktifkan untuk perusahaan ini.");
    throw e;
  }
  return getJadwalCatatan(input.jadwalId);
}
