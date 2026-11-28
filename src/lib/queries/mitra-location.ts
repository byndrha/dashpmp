import { getPool, sql } from "@/lib/db";
import type { Exec } from "@/lib/queries/mitra";
import { bacaTitik, catatPerubahanTitik, denganTransaksi } from "@/lib/queries/mitra-titik-log";
import type { Koordinat, SumberTitik } from "@/lib/titik-mitra";

export interface MitraLocation {
  BusinessPartnerID: string;
  Latitude: number;
  Longitude: number;
  Alamat: string | null;
}

export async function getMitraLocation(businessPartnerId: string): Promise<MitraLocation | null> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input("id", sql.VarChar(16), businessPartnerId)
    .query(`
      SELECT BusinessPartnerID, Latitude, Longitude, Alamat
      FROM DashboardMitraLocation
      WHERE BusinessPartnerID = @id
    `);
  return (result.recordset[0] as MitraLocation | undefined) ?? null;
}

export async function getMitraLocations(): Promise<Map<string, MitraLocation>> {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT BusinessPartnerID, Latitude, Longitude, Alamat
    FROM DashboardMitraLocation
  `);
  const rows = result.recordset as MitraLocation[];
  return new Map(rows.map((r) => [r.BusinessPartnerID, r]));
}

/**
 * Upsert pin utama + catat DashboardMitraTitikLog (baca titik lama dalam exec
 * yang sama, UPDLOCK). Tanpa `exec` → transaksi sendiri. `alamat` undefined =
 * Alamat geocode lama dipertahankan (mis. drop driver yang tak punya alamat).
 */
export async function setMitraLocation(input: {
  businessPartnerId: string;
  latitude: number;
  longitude: number;
  alamat?: string | null;
  userId: string;
  sumber: SumberTitik;
  akurasiM?: number | null;
  jadwalDetailId?: number | null;
  visitLogId?: number | null;
}, exec?: Exec): Promise<{ lama: Koordinat | null }> {
  // `exec` opsional: transaksi pemanggil (form mitra / Jadikan Utama).
  return denganTransaksi(exec, async (x) => {
    const lama = await bacaTitik(x, input.businessPartnerId, null);
    const pertahankanAlamat = input.alamat === undefined;
    await x
      .request()
      .input("id", sql.VarChar(16), input.businessPartnerId)
      .input("lat", sql.Decimal(10, 7), input.latitude)
      .input("lng", sql.Decimal(10, 7), input.longitude)
      .input("alamat", sql.VarChar(512), input.alamat ?? null)
      .input("pertahankan", sql.Bit, pertahankanAlamat)
      .input("userId", sql.VarChar(16), input.userId).query(`
        MERGE DashboardMitraLocation AS target
        USING (SELECT @id AS BusinessPartnerID) AS src
        ON target.BusinessPartnerID = src.BusinessPartnerID
        WHEN MATCHED THEN
          UPDATE SET Latitude = @lat, Longitude = @lng,
                     Alamat = CASE WHEN @pertahankan = 1 THEN target.Alamat ELSE @alamat END,
                     UpdatedAt = GETDATE()
        WHEN NOT MATCHED THEN
          INSERT (BusinessPartnerID, Latitude, Longitude, Alamat, CreatedByUserID)
          VALUES (@id, @lat, @lng, @alamat, @userId);
      `);
    await catatPerubahanTitik(x, {
      businessPartnerId: input.businessPartnerId,
      lokasiPengirimanId: null,
      lama,
      baru: { lat: input.latitude, lng: input.longitude },
      sumber: input.sumber,
      akunId: input.userId,
      akurasiM: input.akurasiM,
      jadwalDetailId: input.jadwalDetailId,
      visitLogId: input.visitLogId,
    });
    return { lama };
  });
}
