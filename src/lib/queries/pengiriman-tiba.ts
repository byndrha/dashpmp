import { getPool, sql } from "@/lib/db";
import { AppError } from "@/lib/action-result";

// Kedatangan armada tanpa inspeksi Cek Datang — tabel
// DashboardPengirimanTiba (scripts/create-pengiriman-tiba-table.ts).
// Inspeksi Cek Datang yang sungguhan (DashboardVehicleCheck Tipe='DATANG')
// selalu diutamakan; baris di sini hanya dipakai bila inspeksi itu tidak ada.

export type SumberTiba = "MANUAL" | "OTOMATIS";

export interface PengirimanTiba {
  jamTiba: string; // ISO
  sumber: SumberTiba;
  olehNama: string | null;
  dicatatPada: string; // ISO
}

// Sumber jam kembali aktual per JadwalID (JadwalID, CheckedAt): inspeksi
// Cek Datang, ditambah kedatangan tanpa inspeksi untuk Jadwal yang tidak
// punya Cek Datang. Dipakai sebagai pengganti
// `DashboardVehicleCheck ... Tipe = 'DATANG'` di semua pembaca jam kembali.
export const SUMBER_TIBA_SQL = `(
  SELECT JadwalID, CheckedAt FROM DashboardVehicleCheck WHERE Tipe = 'DATANG'
  UNION ALL
  SELECT t.JadwalID, t.JamTiba AS CheckedAt FROM DashboardPengirimanTiba t
  WHERE NOT EXISTS (SELECT 1 FROM DashboardVehicleCheck v WHERE v.JadwalID = t.JadwalID AND v.Tipe = 'DATANG')
)`;

export async function getPengirimanTiba(jadwalId: number): Promise<PengirimanTiba | null> {
  const pool = await getPool();
  const r = await pool
    .request()
    .input("jadwalId", sql.Int, jadwalId)
    .query(`SELECT JamTiba, Sumber, OlehNama, DicatatPada FROM DashboardPengirimanTiba WHERE JadwalID = @jadwalId`);
  const row = r.recordset[0] as { JamTiba: Date; Sumber: SumberTiba; OlehNama: string | null; DicatatPada: Date } | undefined;
  return row
    ? { jamTiba: row.JamTiba.toISOString(), sumber: row.Sumber, olehNama: row.OlehNama, dicatatPada: row.DicatatPada.toISOString() }
    : null;
}

// Tombol "Tiba" di Validasi Rute — siapa pun yang boleh membuka Pengiriman,
// tanpa kode. Jam tiba = saat tombol ditekan; pencatat & waktunya disimpan.
export async function catatTibaManual(input: { jadwalId: number; akunId: string; nama: string | null }): Promise<PengirimanTiba> {
  const pool = await getPool();
  const r = await pool
    .request()
    .input("jadwalId", sql.Int, input.jadwalId)
    .input("akunId", sql.VarChar(16), input.akunId)
    .input("nama", sql.NVarChar(100), input.nama?.slice(0, 100) ?? null).query(`
      DECLARE @status VARCHAR(10), @berangkat DATETIME;
      SELECT @status = Status, @berangkat = JamAktualBerangkat
      FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalId AND IsDeleted = 0;

      IF @status IS NULL SELECT 'TIDAK_ADA' AS Hasil
      ELSE IF @status <> 'Terbit' OR @berangkat IS NULL SELECT 'BELUM_BERANGKAT' AS Hasil
      ELSE IF EXISTS (SELECT 1 FROM DashboardVehicleCheck WHERE JadwalID = @jadwalId AND Tipe = 'DATANG')
           OR EXISTS (SELECT 1 FROM DashboardPengirimanTiba WITH (UPDLOCK, HOLDLOCK) WHERE JadwalID = @jadwalId)
        SELECT 'SUDAH_TIBA' AS Hasil
      ELSE BEGIN
        INSERT INTO DashboardPengirimanTiba (JadwalID, JamTiba, Sumber, OlehAkunID, OlehNama)
        VALUES (@jadwalId, CASE WHEN GETDATE() > @berangkat THEN GETDATE() ELSE @berangkat END, 'MANUAL', @akunId, @nama);
        SELECT 'OK' AS Hasil;
      END
    `);
  const hasil = (r.recordset[0] as { Hasil: string }).Hasil;
  if (hasil === "TIDAK_ADA") throw new AppError("Keberangkatan tidak ditemukan.");
  if (hasil === "BELUM_BERANGKAT") throw new AppError("Armada belum berangkat untuk pengiriman ini.");
  if (hasil === "SUDAH_TIBA") throw new AppError("Kedatangan pengiriman ini sudah tercatat.");
  const tiba = await getPengirimanTiba(input.jadwalId);
  if (!tiba) throw new AppError("Gagal mencatat kedatangan.");
  return tiba;
}

// Tiba OTOMATIS: pengiriman yang sudah berangkat tetapi belum tiba (tanpa
// Cek Datang / Tiba) dianggap tiba begitu armada yang sama melakukan Cek
// Berangkat untuk pengiriman yang lebih baru. Untuk tiap pengiriman,
// pembandingnya adalah Cek Berangkat PERTAMA armada itu setelah ia berangkat:
//   - Cek Berangkat itu lebih awal dari estimasi tiba (JamAktualBerangkat +
//     DurasiMenit, rumus kartu Kedatangan satpam) atau estimasinya tidak ada
//     → tiba tepat sebelumnya (1 menit sebelum Cek Berangkat itu, tidak
//       pernah lebih awal dari jam berangkatnya sendiri);
//   - selain itu → tiba = estimasi tiba.
// Pencatat = satpam yang melakukan Cek Berangkat pemicu.
function sqlTibaOtomatis(filterArmada: string): string {
  return `
    INSERT INTO DashboardPengirimanTiba (JadwalID, JamTiba, Sumber, OlehAkunID, PemicuJadwalID)
    SELECT p.JadwalID,
      CASE
        WHEN p.Estimasi IS NOT NULL AND p.Estimasi <= p.CekBaru THEN p.Estimasi
        WHEN DATEADD(MINUTE, -1, p.CekBaru) > p.JamAktualBerangkat THEN DATEADD(MINUTE, -1, p.CekBaru)
        ELSE p.JamAktualBerangkat
      END,
      'OTOMATIS', p.OlehAkunID, p.PemicuJadwalID
    FROM (
      SELECT j.JadwalID, j.JamAktualBerangkat,
        CASE WHEN j.DurasiMenit IS NULL THEN NULL ELSE DATEADD(MINUTE, j.DurasiMenit, j.JamAktualBerangkat) END AS Estimasi,
        n.CheckedAt AS CekBaru, n.JadwalID AS PemicuJadwalID, n.CheckedByUserID AS OlehAkunID
      FROM DashboardPengirimanJadwal j
      CROSS APPLY (
        SELECT TOP 1 v.CheckedAt, v.JadwalID, v.CheckedByUserID
        FROM DashboardVehicleCheck v
        JOIN DashboardPengirimanJadwal j2 ON j2.JadwalID = v.JadwalID AND j2.IsDeleted = 0
        WHERE v.Tipe = 'BERANGKAT' AND j2.ArmadaID = j.ArmadaID AND j2.JadwalID <> j.JadwalID
          AND v.CheckedAt > j.JamAktualBerangkat
        ORDER BY v.CheckedAt
      ) n
      WHERE j.IsDeleted = 0 AND j.Status = 'Terbit' AND j.JamAktualBerangkat IS NOT NULL
        ${filterArmada}
        AND NOT EXISTS (SELECT 1 FROM DashboardVehicleCheck v WHERE v.JadwalID = j.JadwalID AND v.Tipe = 'DATANG')
        AND NOT EXISTS (SELECT 1 FROM DashboardPengirimanTiba t WHERE t.JadwalID = j.JadwalID)
    ) p
  `;
}

// Dipanggil di dalam transaksi Cek Berangkat (createVehicleCheck), setelah
// baris Cek Berangkat baru disisipkan — hanya armada keberangkatan itu.
export async function catatTibaOtomatisSebelumnya(transaction: sql.Transaction, input: { jadwalIdBaru: number }): Promise<number> {
  const r = await new sql.Request(transaction)
    .input("jadwalIdBaru", sql.Int, input.jadwalIdBaru)
    .query(sqlTibaOtomatis(`AND j.ArmadaID = (SELECT ArmadaID FROM DashboardPengirimanJadwal WHERE JadwalID = @jadwalIdBaru)`));
  return r.rowsAffected[0] ?? 0;
}

// Pengisian sekali jalan untuk semua armada (backlog sebelum fitur ini ada):
// scripts/backfill-pengiriman-tiba.ts.
export async function catatTibaOtomatisSemua(transaction: sql.Transaction): Promise<number> {
  const r = await new sql.Request(transaction).query(sqlTibaOtomatis(""));
  return r.rowsAffected[0] ?? 0;
}
