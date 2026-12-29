// Pengajuan perubahan titik mitra (DashboardMitraTitikPengajuan, lihat
// scripts/create-mitra-titik-pengajuan-table.ts). Spec:
// docs/superpowers/specs/2026-12-29-persetujuan-titik-mitra-design.md.
// Titik & DashboardMitraTitikLog baru ditulis saat pengajuan disetujui.
// Hak approve (WILAYAH_MANAGER_ROLE_IDS) diperiksa pemanggil, bukan di sini.
import { getPool, sql } from "@/lib/db";
import { AppError } from "@/lib/action-result";
import type { Exec } from "@/lib/queries/mitra";
import { setMitraLocation } from "@/lib/queries/mitra-location";
import { denganTransaksi, ubahTitikMitra } from "@/lib/queries/mitra-titik-log";
import { getAkunNamaMap } from "@/lib/queries/akun";
import { isMitraCadangan } from "@/lib/queries/mitra-cadangan";
import { jarakMeter, type Koordinat, type SumberTitik } from "@/lib/titik-mitra";

export type StatusPengajuan = "MENUNGGU" | "DISETUJUI" | "DITOLAK";

export interface AjukanTitikInput {
  businessPartnerId: string;
  lokasiPengirimanId: number | null;
  latLama: number | null;
  lngLama: number | null;
  latBaru: number;
  lngBaru: number;
  sumber: SumberTitik;
  akurasiM?: number | null;
  jadwalDetailId?: number | null;
  visitLogRef?: number | null;
  olehAkunId: string;
}

export interface PengajuanTitikRow {
  pengajuanId: number;
  lokasiPengirimanId: number | null;
  /** Saat diajukan; setelah disetujui = titik yang benar-benar ditimpa. */
  latLama: number | null;
  lngLama: number | null;
  latBaru: number;
  lngBaru: number;
  sumber: SumberTitik;
  akurasiM: number | null;
  olehAkunId: string;
  olehNama: string | null;
  status: StatusPengajuan;
  diputuskanOleh: string | null;
  diputuskanNama: string | null;
  /** ISO UTC (GETDATE() server MSSQL berjalan di UTC). */
  diputuskanPada: string | null;
  catatan: string | null;
  dibuatPada: string;
}

function angka(v: unknown): number | null {
  return v == null ? null : Number(v);
}

async function sisipkan(
  exec: Exec,
  input: AjukanTitikInput,
  status: StatusPengajuan,
  diputuskanOleh: string | null
): Promise<number> {
  const { latBaru, lngBaru } = input;
  if (!Number.isFinite(latBaru) || !Number.isFinite(lngBaru) || Math.abs(latBaru) > 90 || Math.abs(lngBaru) > 180) {
    throw new AppError("Koordinat tidak valid.");
  }
  const akurasi = input.akurasiM != null && Number.isFinite(input.akurasiM) ? Math.round(input.akurasiM) : null;
  const res = await exec
    .request()
    .input("bpId", sql.VarChar(16), input.businessPartnerId)
    .input("lokasiId", sql.Int, input.lokasiPengirimanId)
    .input("latLama", sql.Decimal(10, 7), input.latLama)
    .input("lngLama", sql.Decimal(10, 7), input.lngLama)
    .input("latBaru", sql.Decimal(10, 7), latBaru)
    .input("lngBaru", sql.Decimal(10, 7), lngBaru)
    .input("sumber", sql.VarChar(20), input.sumber)
    .input("akurasiM", sql.Int, akurasi)
    .input("jadwalDetailId", sql.Int, input.jadwalDetailId ?? null)
    .input("visitLogRef", sql.Int, input.visitLogRef ?? null)
    .input("akunId", sql.VarChar(16), input.olehAkunId)
    .input("status", sql.VarChar(10), status)
    .input("diputuskanOleh", sql.VarChar(16), diputuskanOleh).query(`
      INSERT INTO DashboardMitraTitikPengajuan
        (BusinessPartnerID, LokasiPengirimanID, LatLama, LngLama, LatBaru, LngBaru,
         Sumber, AkurasiM, JadwalDetailID, VisitLogRef, OlehAkunID, Status, DiputuskanOleh, DiputuskanPada)
      VALUES
        (@bpId, @lokasiId, @latLama, @lngLama, @latBaru, @lngBaru,
         @sumber, @akurasiM, @jadwalDetailId, @visitLogRef, @akunId, @status, @diputuskanOleh,
         CASE WHEN @diputuskanOleh IS NULL THEN NULL ELSE GETDATE() END);
      SELECT CAST(SCOPE_IDENTITY() AS INT) AS id;
    `);
  return (res.recordset[0] as { id: number }).id;
}

/** Ajukan perubahan titik (status MENUNGGU); titik mitra belum berubah. */
export async function ajukanPerubahanTitik(input: AjukanTitikInput, exec?: Exec): Promise<number> {
  return sisipkan(exec ?? (await getPool()), input, "MENUNGGU", null);
}

/**
 * Baca satu pengajuan dan kunci barisnya sampai transaksi selesai, supaya dua
 * approver tidak memutuskan pengajuan yang sama bersamaan.
 */
async function bacaUntukDiputuskan(
  exec: Exec,
  pengajuanId: number,
  harusStatus: StatusPengajuan
): Promise<AjukanTitikInput> {
  const res = await exec.request().input("id", sql.Int, pengajuanId).query(`
    SELECT BusinessPartnerID, LokasiPengirimanID, LatLama, LngLama, LatBaru, LngBaru,
           Sumber, AkurasiM, JadwalDetailID, VisitLogRef, OlehAkunID, Status
    FROM DashboardMitraTitikPengajuan WITH (UPDLOCK)
    WHERE PengajuanID = @id
  `);
  const r = res.recordset[0] as
    | {
        BusinessPartnerID: string; LokasiPengirimanID: number | null;
        LatLama: number | null; LngLama: number | null; LatBaru: number; LngBaru: number;
        Sumber: SumberTitik; AkurasiM: number | null; JadwalDetailID: number | null;
        VisitLogRef: number | null; OlehAkunID: string; Status: StatusPengajuan;
      }
    | undefined;
  if (!r) throw new AppError("Pengajuan tidak ditemukan.");
  if (r.Status !== harusStatus) {
    throw new AppError(`Pengajuan sudah berstatus ${r.Status}. Muat ulang halaman.`);
  }
  return {
    businessPartnerId: r.BusinessPartnerID,
    lokasiPengirimanId: r.LokasiPengirimanID,
    latLama: angka(r.LatLama),
    lngLama: angka(r.LngLama),
    latBaru: Number(r.LatBaru),
    lngBaru: Number(r.LngBaru),
    sumber: r.Sumber,
    akurasiM: r.AkurasiM,
    jadwalDetailId: r.JadwalDetailID,
    visitLogRef: r.VisitLogRef,
    olehAkunId: r.OlehAkunID,
  };
}

/** Tulis titik pengajuan ke mitra (+ log) atas nama pengaju; kembalikan titik yang ditimpa. */
async function terapkanTitik(exec: Exec, p: AjukanTitikInput): Promise<{ lama: Koordinat | null }> {
  // Log mencatat pengaju; approver sudah tercatat di DiputuskanOleh pengajuan.
  const akunId = p.olehAkunId;
  const ref = {
    sumber: p.sumber,
    akurasiM: p.akurasiM,
    jadwalDetailId: p.jadwalDetailId,
    visitLogId: p.visitLogRef,
  };
  if (p.lokasiPengirimanId == null) {
    return setMitraLocation(
      { businessPartnerId: p.businessPartnerId, latitude: p.latBaru, longitude: p.lngBaru, userId: akunId, ...ref },
      exec
    );
  }
  return ubahTitikMitra(
    {
      businessPartnerId: p.businessPartnerId,
      lokasiPengirimanId: p.lokasiPengirimanId,
      lat: p.latBaru,
      lng: p.lngBaru,
      akunId,
      ...ref,
    },
    exec
  );
}

/**
 * Terapkan titik pengajuan, lalu simpan titik yang benar-benar ditimpa ke
 * LatLama/LngLama (menggantikan nilai saat diajukan) supaya "Kembalikan"
 * memulihkan keadaan tepat sebelum disetujui. Harus dalam transaksi pemanggil.
 */
export async function terapkanPengajuan(
  exec: Exec,
  pengajuanId: number,
  p: AjukanTitikInput
): Promise<void> {
  if (await isMitraCadangan(p.businessPartnerId, exec)) {
    throw new AppError("Mitra Cadangan tidak memakai titik lokasi.");
  }
  const { lama } = await terapkanTitik(exec, p);
  await exec
    .request()
    .input("id", sql.Int, pengajuanId)
    .input("latLama", sql.Decimal(10, 7), lama?.lat ?? null)
    .input("lngLama", sql.Decimal(10, 7), lama?.lng ?? null).query(`
      UPDATE DashboardMitraTitikPengajuan
      SET LatLama = @latLama, LngLama = @lngLama
      WHERE PengajuanID = @id
    `);
}

async function tandaiDiputuskan(
  exec: Exec,
  pengajuanId: number,
  status: StatusPengajuan,
  akunId: string,
  catatan: string | null
): Promise<void> {
  await exec
    .request()
    .input("id", sql.Int, pengajuanId)
    .input("status", sql.VarChar(10), status)
    .input("akunId", sql.VarChar(16), akunId)
    .input("catatan", sql.NVarChar(500), catatan).query(`
      UPDATE DashboardMitraTitikPengajuan
      SET Status = @status, DiputuskanOleh = @akunId, DiputuskanPada = GETDATE(), Catatan = @catatan
      WHERE PengajuanID = @id
    `);
}

/** Setujui: titik berlaku + status DISETUJUI, atomik. */
export async function setujuiPengajuan(pengajuanId: number, akunId: string): Promise<void> {
  await denganTransaksi(undefined, async (x) => {
    const p = await bacaUntukDiputuskan(x, pengajuanId, "MENUNGGU");
    await terapkanPengajuan(x, pengajuanId, p);
    await tandaiDiputuskan(x, pengajuanId, "DISETUJUI", akunId, null);
  });
}

export async function tolakPengajuan(pengajuanId: number, akunId: string, catatan?: string): Promise<void> {
  await denganTransaksi(undefined, async (x) => {
    await bacaUntukDiputuskan(x, pengajuanId, "MENUNGGU");
    await tandaiDiputuskan(x, pengajuanId, "DITOLAK", akunId, catatan?.trim().slice(0, 500) || null);
  });
}

/** Pengajuan kebalikan dari `asal`: titik baru = titik lama `asal`. */
export function susunPengajuanRevert(asal: AjukanTitikInput, akunId: string): AjukanTitikInput {
  if (asal.latLama == null || asal.lngLama == null) {
    throw new AppError("Tidak bisa dikembalikan: sebelum perubahan ini belum ada titik.");
  }
  return {
    businessPartnerId: asal.businessPartnerId,
    lokasiPengirimanId: asal.lokasiPengirimanId,
    latLama: asal.latBaru,
    lngLama: asal.lngBaru,
    latBaru: asal.latLama,
    lngBaru: asal.lngLama,
    sumber: "REVERT",
    olehAkunId: akunId,
  };
}

/**
 * Kembalikan pengajuan DISETUJUI: buat pengajuan REVERT yang langsung
 * disetujui dan terapkan. Tujuannya selalu titik lama pengajuan itu (nilai saat
 * disetujui), walau titik mitra sudah berubah lagi sesudahnya.
 */
export async function kembalikanPengajuan(pengajuanId: number, akunId: string): Promise<number> {
  return denganTransaksi(undefined, async (x) => {
    const asal = await bacaUntukDiputuskan(x, pengajuanId, "DISETUJUI");
    const revert = susunPengajuanRevert(asal, akunId);
    const idBaru = await sisipkan(x, revert, "DISETUJUI", akunId);
    await terapkanPengajuan(x, idBaru, revert);
    return idBaru;
  });
}

/** 100 pengajuan terakhir satu mitra, terbaru dulu. Nama akun dari Postgres (null bila tak ketemu). */
export async function getPengajuanMitra(bpId: string): Promise<PengajuanTitikRow[]> {
  const pool = await getPool();
  const res = await pool.request().input("bpId", sql.VarChar(16), bpId).query(`
    SELECT TOP 100 PengajuanID, LokasiPengirimanID, LatLama, LngLama, LatBaru, LngBaru, Sumber, AkurasiM,
           OlehAkunID, Status, DiputuskanOleh, DiputuskanPada, Catatan, DibuatPada
    FROM DashboardMitraTitikPengajuan
    WHERE BusinessPartnerID = @bpId
    ORDER BY PengajuanID DESC
  `);
  const rows = res.recordset as {
    PengajuanID: number; LokasiPengirimanID: number | null;
    LatLama: number | null; LngLama: number | null; LatBaru: number; LngBaru: number;
    Sumber: SumberTitik; AkurasiM: number | null; OlehAkunID: string; Status: StatusPengajuan;
    DiputuskanOleh: string | null; DiputuskanPada: Date | null; Catatan: string | null; DibuatPada: Date;
  }[];

  let nama = new Map<number, string>();
  const ids = rows.flatMap((r) => [r.OlehAkunID, r.DiputuskanOleh]).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  try {
    nama = await getAkunNamaMap(ids);
  } catch {
    // Postgres tak terjangkau — daftar tetap tampil tanpa nama.
  }
  return rows.map((r) => ({
    pengajuanId: r.PengajuanID,
    lokasiPengirimanId: r.LokasiPengirimanID,
    latLama: angka(r.LatLama),
    lngLama: angka(r.LngLama),
    latBaru: Number(r.LatBaru),
    lngBaru: Number(r.LngBaru),
    sumber: r.Sumber,
    akurasiM: r.AkurasiM,
    olehAkunId: r.OlehAkunID,
    olehNama: nama.get(Number(r.OlehAkunID)) ?? null,
    status: r.Status,
    diputuskanOleh: r.DiputuskanOleh,
    diputuskanNama: nama.get(Number(r.DiputuskanOleh)) ?? null,
    diputuskanPada: r.DiputuskanPada ? new Date(r.DiputuskanPada).toISOString() : null,
    catatan: r.Catatan,
    dibuatPada: new Date(r.DibuatPada).toISOString(),
  }));
}

/** Jumlah pengajuan MENUNGGU per mitra; mitra tanpa pengajuan tidak ada di Map. */
export async function hitungPengajuanMenunggu(bpIds: string[]): Promise<Map<string, number>> {
  const hasil = new Map<string, number>();
  const unik = [...new Set(bpIds)];
  if (unik.length === 0) return hasil;
  const pool = await getPool();
  // Batas 2100 parameter per request MSSQL → potong per 1000.
  for (let awal = 0; awal < unik.length; awal += 1000) {
    const req = pool.request();
    const params = unik.slice(awal, awal + 1000).map((id, i) => {
      req.input(`id${i}`, sql.VarChar(16), id);
      return `@id${i}`;
    });
    const res = await req.query(`
      SELECT BusinessPartnerID, COUNT(*) AS Jumlah
      FROM DashboardMitraTitikPengajuan
      WHERE Status = 'MENUNGGU' AND BusinessPartnerID IN (${params.join(",")})
      GROUP BY BusinessPartnerID
    `);
    for (const r of res.recordset as { BusinessPartnerID: string; Jumlah: number }[]) {
      hasil.set(r.BusinessPartnerID, r.Jumlah);
    }
  }
  return hasil;
}

/**
 * True bila akun ini punya pengajuan MENUNGGU untuk mitra tersebut yang titik
 * barunya berjarak maksimal `radiusM` dari `posisi`.
 */
export async function adaPengajuanMenungguDariAkun(
  bpId: string,
  akunId: string,
  posisi: Koordinat,
  radiusM: number,
  exec?: Exec
): Promise<boolean> {
  const res = await (exec ?? (await getPool()))
    .request()
    .input("bpId", sql.VarChar(16), bpId)
    .input("akunId", sql.VarChar(16), akunId).query(`
      SELECT LatBaru, LngBaru
      FROM DashboardMitraTitikPengajuan
      WHERE BusinessPartnerID = @bpId AND Status = 'MENUNGGU' AND OlehAkunID = @akunId
    `);
  return (res.recordset as { LatBaru: number; LngBaru: number }[]).some(
    (r) => jarakMeter(posisi, { lat: Number(r.LatBaru), lng: Number(r.LngBaru) }) <= radiusM
  );
}
