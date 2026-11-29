// Status titik mitra (titik utama saja) untuk banyak mitra sekaligus. Spec:
// docs/superpowers/specs/2026-11-28-akurasi-titik-mitra-design.md "Status
// titik & Perlu dicek". SATU batch SQL (dua result set) per potongan
// UKURAN_POTONGAN mitra — daftar Mitra dashboard ~850 mitra = 1 round trip,
// jangan per mitra. Daftar ID dikirim sebagai parameter (@p0..@pN), BUKAN
// STRING_SPLIT: fungsi itu butuh compatibility level ≥ 130 dan database ERP
// tenant bisa lebih rendah. Batas 2100 parameter per request MSSQL →
// potongan ≤ 2000 ID.
//
// Verifikasi (jendela HARI_TERVERIFIKASI hari, dibatasi di SQL):
// - Kunjungan marketing terverifikasi (DashboardMarketingVisitLog
//   IsTerverifikasi=1, VerifiedAt, Latitude/Longitude), KECUALI kunjungan
//   oleh akun yang sama ≤ 12 jam setelah ia sendiri memasang/memindah titik
//   utama (log KUNJUNGAN/MARKETING_PIN). Pemverifikasi = CreatedByUserID
//   (satu-satunya kolom akun di tabel itu; MERGE yang memverifikasi baris
//   lama tidak mengubahnya).
// - Tiba driver NORMAL (DashboardPengirimanStopDelivery JamTiba,
//   TibaLatitude/TibaLongitude) untuk stop mitra itu yang memakai lokasi
//   utama (jd.LokasiPengirimanID IS NULL). Stop "Drop di lokasi ini" (punya
//   log DRIVER_DROP dengan JadwalDetailID yang sama) dikecualikan: titiknya
//   justru dipindah ke posisi drop itu, jadi bukan bukti titik benar.
// Jarak ≤ RADIUS_TIBA_M & urutan terhadap pindah terakhir dinilai di
// statusTitikMitra (modul murni, teruji).
import { getPool, sql } from "@/lib/db";
import { HARI_TERVERIFIKASI, statusTitikMitra, type DataStatusTitik, type StatusTitik } from "@/lib/titik-mitra";

// ≤ 2000 parameter ID + @hari, di bawah batas 2100 parameter MSSQL.
const UKURAN_POTONGAN = 2000;

type Baris0 = { BusinessPartnerID: string; Latitude: number | null; Longitude: number | null; DipindahPada: Date | null };
type Baris1 = { BusinessPartnerID: string; Pada: Date; Latitude: number; Longitude: number };

export async function getStatusTitikMitra(bpIds: string[], sekarang = new Date()): Promise<Map<string, StatusTitik>> {
  const unik = [...new Set(bpIds.filter((id) => id && !id.includes(",")))];
  const hasil = new Map<string, StatusTitik>();
  if (unik.length === 0) return hasil;

  const pool = await getPool();
  const baris0: Baris0[] = [];
  const baris1: Baris1[] = [];
  // Berurutan (bukan paralel): potongan kedua hanya muncul di atas 2000 mitra.
  for (let i = 0; i < unik.length; i += UKURAN_POTONGAN) {
    const potongan = unik.slice(i, i + UKURAN_POTONGAN);
    const req = pool.request().input("hari", sql.Int, HARI_TERVERIFIKASI);
    potongan.forEach((id, j) => req.input(`p${j}`, sql.VarChar(16), id));
    // INSERT ... VALUES dibatasi 1000 baris per pernyataan.
    const sisip: string[] = [];
    for (let j = 0; j < potongan.length; j += 1000) {
      const nilai = potongan.slice(j, j + 1000).map((_, k) => `(@p${j + k})`).join(",");
      sisip.push(`INSERT INTO @ids (BusinessPartnerID) VALUES ${nilai};`);
    }
    const res = await req.query(`
      SET NOCOUNT ON;
      DECLARE @ids TABLE (BusinessPartnerID VARCHAR(16) NOT NULL PRIMARY KEY);
      ${sisip.join("\n      ")}
      DECLARE @batas DATETIME = DATEADD(DAY, -@hari, GETDATE());

      -- 1) Titik utama + waktu log pindah titik utama terakhir.
      SELECT i.BusinessPartnerID, l.Latitude, l.Longitude, lg.DipindahPada
      FROM @ids i
      LEFT JOIN DashboardMitraLocation l ON l.BusinessPartnerID = i.BusinessPartnerID
      LEFT JOIN (
        SELECT t.BusinessPartnerID, MAX(t.Pada) AS DipindahPada
        FROM DashboardMitraTitikLog t
        JOIN @ids i2 ON i2.BusinessPartnerID = t.BusinessPartnerID
        WHERE t.LokasiPengirimanID IS NULL
        GROUP BY t.BusinessPartnerID
      ) lg ON lg.BusinessPartnerID = i.BusinessPartnerID;

      -- 2) Verifikasi dalam jendela.
      SELECT v.BusinessPartnerID, v.VerifiedAt AS Pada, v.Latitude, v.Longitude
      FROM DashboardMarketingVisitLog v
      JOIN @ids i ON i.BusinessPartnerID = v.BusinessPartnerID
      WHERE v.IsTerverifikasi = 1 AND v.VerifiedAt >= @batas
        AND v.Latitude IS NOT NULL AND v.Longitude IS NOT NULL
        -- Kunjungan yang titiknya baru saja dipasang/dipindah oleh marketing
        -- yang sama (KUNJUNGAN / MARKETING_PIN, ≤ 12 jam sebelumnya) bukan
        -- bukti titik benar: posisinya memang posisi marketing itu sendiri.
        AND NOT EXISTS (
          SELECT 1 FROM DashboardMitraTitikLog t
          WHERE t.BusinessPartnerID = v.BusinessPartnerID AND t.LokasiPengirimanID IS NULL
            AND t.Sumber IN ('KUNJUNGAN', 'MARKETING_PIN')
            AND t.OlehAkunID = v.CreatedByUserID
            AND v.VerifiedAt >= t.Pada AND v.VerifiedAt < DATEADD(HOUR, 12, t.Pada)
        )
      UNION ALL
      SELECT so.BusinessPartnerID, sd.JamTiba AS Pada, sd.TibaLatitude AS Latitude, sd.TibaLongitude AS Longitude
      FROM DashboardPengirimanStopDelivery sd
      JOIN DashboardPengirimanJadwalDetail jd ON jd.JadwalDetailID = sd.JadwalDetailID
      JOIN SalesOrder so ON so.SalesOrderID = jd.SalesOrderID
      JOIN @ids i ON i.BusinessPartnerID = so.BusinessPartnerID
      WHERE sd.JamTiba >= @batas
        AND sd.TibaLatitude IS NOT NULL AND sd.TibaLongitude IS NOT NULL
        AND jd.LokasiPengirimanID IS NULL AND jd.IsDeleted = 0
        AND NOT EXISTS (
          SELECT 1 FROM DashboardMitraTitikLog t
          WHERE t.JadwalDetailID = sd.JadwalDetailID AND t.Sumber = 'DRIVER_DROP'
        );
    `);
    const sets = res.recordsets as unknown as [Baris0[], Baris1[]];
    baris0.push(...(sets[0] ?? []));
    baris1.push(...(sets[1] ?? []));
  }

  const data = new Map<string, DataStatusTitik>();
  for (const r of baris0) {
    data.set(r.BusinessPartnerID, {
      titik: r.Latitude != null && r.Longitude != null ? { lat: Number(r.Latitude), lng: Number(r.Longitude) } : null,
      // Pada = GETDATE() server MSSQL yang berjalan di UTC → toISOString benar.
      dipindahPada: r.DipindahPada ? new Date(r.DipindahPada).toISOString() : null,
      verifikasi: [],
    });
  }
  for (const v of baris1) {
    data.get(v.BusinessPartnerID)?.verifikasi.push({
      pada: new Date(v.Pada).toISOString(),
      lat: Number(v.Latitude),
      lng: Number(v.Longitude),
    });
  }
  for (const id of unik) {
    const d = data.get(id) ?? { titik: null, dipindahPada: null, verifikasi: [] };
    hasil.set(id, statusTitikMitra(d, sekarang));
  }
  return hasil;
}
