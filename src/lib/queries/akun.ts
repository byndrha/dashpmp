import bcrypt from "bcryptjs";
import { getPgPool, kueriBaca } from "@/lib/pg";
import {
  MODULE_KEYS,
  SPECIAL_PERMISSION_KEYS,
  type ModuleKey,
  type PermissionMap,
  type SpecialPermissionKey,
} from "@/lib/permissions";
import { AppError } from "@/lib/action-result";
import type { PeranTambahanInput } from "@/lib/peran-tambahan";
import { JOIN_SYARAT_PERAN_TAMBAHAN, WHERE_SYARAT_PERAN_TAMBAHAN } from "@/lib/queries/syarat-peran-tambahan";

const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_MINUTES = 15;

// ---------- Auth (consumed by auth.ts's single-stage authorize()) ----------

export interface AkunAuthRow {
  id: number;
  username: string;
  passwordHash: string;
  nama: string;
  peranId: number | null;
  perusahaanId: number | null;
  perusahaanKode: string | null; // null only for Direktur accounts
  // holding.kode akun (langsung, atau lewat perusahaannya). null = akun lama
  // yang belum ditautkan -- diperlakukan sebagai holding PMP oleh auth.ts.
  holdingKode: string | null;
  isSuperAdmin: boolean;
  isSatpam: boolean;
  isDriver: boolean;
  isProduksi: boolean;
  isOperasional: boolean;
  bolehGenerateKodeAmbilAlih: boolean;
  canAksesInventaris: boolean;
  salesmanId: string | null;
  isActive: boolean;
  failedLoginCount: number;
  lockedUntil: Date | null;
}

export async function findAkunByUsername(username: string): Promise<AkunAuthRow | null> {
  // Jalur login: coba ulang sekali bila koneksi pool sudah putus.
  const result = await kueriBaca(
    `SELECT a.id, a.username, a.password_hash, a.nama, a.peran_id, a.perusahaan_id, p.kode AS perusahaan_kode,
            COALESCE(ha.kode, hp.kode) AS holding_kode,
            COALESCE(r.is_super_admin, false) AS is_super_admin,
            COALESCE(r.is_satpam, false) AS is_satpam,
            COALESCE(r.is_driver, false) AS is_driver,
            COALESCE(r.is_produksi, false) AS is_produksi,
            COALESCE(r.is_operasional, false) AS is_operasional,
            COALESCE(r.boleh_generate_kode_ambil_alih, false) AS boleh_generate_kode_ambil_alih,
            a.can_akses_inventaris,
            a.salesman_id,
            a.is_active, a.failed_login_count, a.locked_until
     FROM akun a
     LEFT JOIN perusahaan p ON p.id = a.perusahaan_id
     LEFT JOIN holding ha ON ha.id = a.holding_id
     LEFT JOIN holding hp ON hp.id = p.holding_id
     LEFT JOIN peran r ON r.id = a.peran_id
     WHERE a.username = $1`,
    [username]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    passwordHash: row.password_hash,
    nama: row.nama,
    peranId: row.peran_id,
    perusahaanId: row.perusahaan_id,
    perusahaanKode: row.perusahaan_kode,
    holdingKode: row.holding_kode,
    isSuperAdmin: row.is_super_admin,
    isSatpam: row.is_satpam,
    isDriver: row.is_driver,
    isProduksi: row.is_produksi,
    isOperasional: row.is_operasional,
    bolehGenerateKodeAmbilAlih: row.boleh_generate_kode_ambil_alih,
    canAksesInventaris: row.can_akses_inventaris,
    salesmanId: row.salesman_id,
    isActive: row.is_active,
    failedLoginCount: row.failed_login_count,
    lockedUntil: row.locked_until,
  };
}

export async function recordFailedLogin(id: number, currentFailedCount: number): Promise<void> {
  const pool = getPgPool();
  const newFailedCount = currentFailedCount + 1;
  const lockedUntil = newFailedCount >= LOCKOUT_THRESHOLD ? new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000) : null;
  await pool.query(`UPDATE akun SET failed_login_count = $1, locked_until = $2 WHERE id = $3`, [
    newFailedCount,
    lockedUntil,
    id,
  ]);
}

export async function recordSuccessfulLogin(id: number, ip: string | null): Promise<void> {
  const pool = getPgPool();
  await pool.query(
    `UPDATE akun SET failed_login_count = 0, locked_until = NULL, last_login_at = now(), last_login_ip = $1, updated_at = now()
     WHERE id = $2`,
    [ip, id]
  );
}

export async function getPermissionMapForPeran(peranId: number): Promise<PermissionMap> {
  const pool = getPgPool();
  const result = await pool.query(`SELECT module_key, can_view, can_edit FROM peran_izin WHERE peran_id = $1`, [peranId]);
  const map: PermissionMap = {};
  for (const row of result.rows as { module_key: string; can_view: boolean; can_edit: boolean }[]) {
    if (([...MODULE_KEYS, ...SPECIAL_PERMISSION_KEYS] as readonly string[]).includes(row.module_key)) {
      map[row.module_key as ModuleKey | SpecialPermissionKey] = { canView: row.can_view, canEdit: row.can_edit };
    }
  }
  return map;
}

// ---------- Own profile — names/shapes preserved exactly for
// src/app/(dashboard)/profile-actions.ts and src/app/(dashboard)/layout.tsx,
// which import getUserById/updateOwnProfile/changeOwnPassword and must not
// need any changes. ----------

export interface OwnProfileRow {
  nama: string;
  username: string;
  nomorTelepon: string | null;
  email: string | null;
}

export async function getUserById(id: number): Promise<OwnProfileRow | null> {
  const pool = getPgPool();
  const result = await pool.query(`SELECT nama, username, nomor_telepon, email FROM akun WHERE id = $1`, [id]);
  const row = result.rows[0];
  if (!row) return null;
  return { nama: row.nama, username: row.username, nomorTelepon: row.nomor_telepon, email: row.email };
}

export async function updateOwnProfile(input: {
  userId: number;
  nama: string;
  nomorTelepon: string | null;
  email: string | null;
}): Promise<void> {
  const pool = getPgPool();
  await pool.query(`UPDATE akun SET nama = $1, nomor_telepon = $2, email = $3, updated_at = now() WHERE id = $4`, [
    input.nama,
    input.nomorTelepon,
    input.email,
    input.userId,
  ]);
}

export async function changeOwnPassword(input: {
  userId: number;
  currentPassword: string;
  newPassword: string;
}): Promise<void> {
  const pool = getPgPool();
  const result = await pool.query(`SELECT password_hash FROM akun WHERE id = $1`, [input.userId]);
  const row = result.rows[0] as { password_hash: string } | undefined;
  if (!row) throw new AppError("Akun tidak ditemukan.");

  const currentOk = await bcrypt.compare(input.currentPassword, row.password_hash);
  if (!currentOk) throw new AppError("Password saat ini salah.");

  const passwordHash = await bcrypt.hash(input.newPassword, 12);
  await pool.query(`UPDATE akun SET password_hash = $1, updated_at = now() WHERE id = $2`, [passwordHash, input.userId]);
}

// Re-verifikasi password akun yang SEDANG LOGIN (bukan login ulang) --
// dipakai sebelum generate kode ambil-alih, supaya sesi yang lupa
// di-logout tidak bisa dipakai orang lain generate kode tanpa tahu
// passwordnya.
export async function verifyOwnPassword(userId: number, password: string): Promise<boolean> {
  const pool = getPgPool();
  const result = await pool.query(`SELECT password_hash FROM akun WHERE id = $1`, [userId]);
  const row = result.rows[0] as { password_hash: string } | undefined;
  if (!row) return false;
  return bcrypt.compare(password, row.password_hash);
}

// ---------- Perusahaan lookup — preserved exactly for perusahaan-form-dialog.tsx,
// perusahaan-list.tsx, grup/perusahaan/page.tsx (previous plan's admin UI). ----------

export interface PerusahaanDirektoriOption {
  id: number;
  kode: string;
  nama: string;
}

export async function listPerusahaanDirektori(): Promise<PerusahaanDirektoriOption[]> {
  const pool = getPgPool();
  const result = await pool.query(`SELECT id, kode, nama FROM perusahaan ORDER BY nama`);
  return result.rows;
}

// ---------- Admin: Akun CRUD (consumed by /grup/akun) ----------

export interface AkunRow {
  id: number;
  username: string;
  nama: string;
  email: string | null;
  nomorTelepon: string | null;
  perusahaanId: number | null;
  perusahaanNama: string | null; // null for Direktur
  perusahaanKode: string | null; // null for Direktur
  peranId: number | null;
  peranNama: string | null; // null for Direktur
  salesmanId: string | null;
  isActive: boolean;
  canAksesInventaris: boolean;
  /** ISO date ("YYYY-MM-DD") the employee stopped being active, or null if still active/never set. First consumed by Kinerja Karyawan to stop attributing mitra to a resigned Marketing from this date onward. */
  nonaktifSejak: string | null;
  lastLoginAt: Date | null;
  /** Pasangan PT + Peran tambahan (tabel akun_peran_tambahan), di luar peran utama. */
  peranTambahan: PeranTambahanRow[];
}

export interface PeranTambahanRow {
  perusahaanId: number;
  perusahaanNama: string;
  perusahaanKode: string;
  peranId: number;
  peranNama: string;
  salesmanId: string | null;
}

// Semua baris akun_peran_tambahan, dikelompokkan per akun. Bila tabel belum
// ada (42P01) dianggap tanpa tambahan supaya halaman akun tetap terbuka.
async function petaPeranTambahan(): Promise<Map<number, PeranTambahanRow[]>> {
  const pool = getPgPool();
  const peta = new Map<number, PeranTambahanRow[]>();
  try {
    const result = await pool.query(`
      SELECT t.akun_id, t.perusahaan_id, p.nama AS perusahaan_nama, p.kode AS perusahaan_kode,
             t.peran_id, r.nama AS peran_nama, t.salesman_id
      FROM akun_peran_tambahan t
      JOIN perusahaan p ON p.id = t.perusahaan_id
      JOIN peran r ON r.id = t.peran_id
      ORDER BY p.nama, r.nama
    `);
    for (const row of result.rows) {
      const daftar = peta.get(row.akun_id) ?? [];
      daftar.push({
        perusahaanId: row.perusahaan_id,
        perusahaanNama: row.perusahaan_nama,
        perusahaanKode: row.perusahaan_kode,
        peranId: row.peran_id,
        peranNama: row.peran_nama,
        salesmanId: row.salesman_id,
      });
      peta.set(row.akun_id, daftar);
    }
  } catch (err) {
    if ((err as { code?: string }).code !== "42P01") throw err;
  }
  return peta;
}

// ---------- Pindah PT / Peran di sesi (jalur login & jwt callback) ----------

/** Satu pasangan PT + Peran yang boleh dipakai akun (utama atau tambahan). */
export interface PasanganPeran {
  perusahaanId: number;
  perusahaanKode: string;
  perusahaanNama: string;
  peranId: number;
  peranNama: string;
  utama: boolean;
}

/** Field sesi untuk satu pasangan; dipakai jwt callback saat pindah peran. */
export interface SesiPeran {
  perusahaanId: number;
  perusahaanKode: string;
  peranId: number;
  salesmanId: string | null;
  isSuperAdmin: boolean;
  isSatpam: boolean;
  isDriver: boolean;
  isProduksi: boolean;
  isOperasional: boolean;
  bolehGenerateKodeAmbilAlih: boolean;
}

// Kolom peran yang sama untuk pasangan utama maupun tambahan.
const KOLOM_SESI_PERAN = `
  p.id AS perusahaan_id, p.kode AS perusahaan_kode, p.nama AS perusahaan_nama,
  r.id AS peran_id, r.nama AS peran_nama,
  COALESCE(r.is_super_admin, false) AS is_super_admin,
  COALESCE(r.is_satpam, false) AS is_satpam,
  COALESCE(r.is_driver, false) AS is_driver,
  COALESCE(r.is_produksi, false) AS is_produksi,
  COALESCE(r.is_operasional, false) AS is_operasional,
  COALESCE(r.boleh_generate_kode_ambil_alih, false) AS boleh_generate_kode_ambil_alih`;

// Pasangan utama: akun aktif yang punya PT dan peran.
const SQL_PASANGAN_UTAMA = `
  SELECT ${KOLOM_SESI_PERAN}, a.salesman_id
  FROM akun a
  JOIN perusahaan p ON p.id = a.perusahaan_id
  JOIN peran r ON r.id = a.peran_id
  WHERE a.id = $1 AND a.is_active = true`;

// Pasangan tambahan, dengan pengaman ulang atas aturan saat penyimpanan
// (validasiPeranTambahan): akun aktif & punya pasangan utama, peran milik PT
// baris itu, bukan Super Administrator, dan PT satu holding dengan akun.
// Pengaman ini dipakai juga oleh jwt callback, jadi data yang belakangan
// berubah (mis. peran dijadikan super admin) tidak bisa dipakai pindah.
const SQL_PASANGAN_TAMBAHAN = `
  SELECT ${KOLOM_SESI_PERAN}, t.salesman_id
  FROM akun_peran_tambahan t
  JOIN akun a ON a.id = t.akun_id
  ${JOIN_SYARAT_PERAN_TAMBAHAN}
  WHERE t.akun_id = $1
    AND ${WHERE_SYARAT_PERAN_TAMBAHAN}`;

interface BarisSesiPeran {
  perusahaan_id: number;
  perusahaan_kode: string;
  perusahaan_nama: string;
  peran_id: number;
  peran_nama: string;
  is_super_admin: boolean;
  is_satpam: boolean;
  is_driver: boolean;
  is_produksi: boolean;
  is_operasional: boolean;
  boleh_generate_kode_ambil_alih: boolean;
  salesman_id: string | null;
}

// Baris tambahan; galat apa pun (tabel belum ada, DB tersendat) dianggap
// tanpa tambahan supaya login dan halaman tetap jalan.
async function barisPasanganTambahan(akunId: number, peranId?: number): Promise<BarisSesiPeran[]> {
  try {
    const sql = peranId == null ? SQL_PASANGAN_TAMBAHAN : `${SQL_PASANGAN_TAMBAHAN} AND t.peran_id = $2`;
    const params = peranId == null ? [akunId] : [akunId, peranId];
    const result = await getPgPool().query(sql, params);
    return result.rows as BarisSesiPeran[];
  } catch (err) {
    console.error("[akun] Gagal membaca akun_peran_tambahan, dianggap tanpa tambahan:", err);
    return [];
  }
}

function keSesiPeran(row: BarisSesiPeran): SesiPeran {
  return {
    perusahaanId: row.perusahaan_id,
    perusahaanKode: row.perusahaan_kode,
    peranId: row.peran_id,
    salesmanId: row.salesman_id,
    isSuperAdmin: row.is_super_admin,
    isSatpam: row.is_satpam,
    isDriver: row.is_driver,
    isProduksi: row.is_produksi,
    isOperasional: row.is_operasional,
    bolehGenerateKodeAmbilAlih: row.boleh_generate_kode_ambil_alih,
  };
}

function kePasangan(row: BarisSesiPeran, utama: boolean): PasanganPeran {
  return {
    perusahaanId: row.perusahaan_id,
    perusahaanKode: row.perusahaan_kode,
    perusahaanNama: row.perusahaan_nama,
    peranId: row.peran_id,
    peranNama: row.peran_nama,
    utama,
  };
}

/** Pasangan utama (bila akun aktif & ber-PT) lalu tambahan, urut PT lalu peran. */
export async function listPasanganPeran(akunId: number): Promise<PasanganPeran[]> {
  const utama = await getPgPool().query(SQL_PASANGAN_UTAMA, [akunId]);
  const barisUtama = utama.rows[0] as BarisSesiPeran | undefined;
  if (!barisUtama) return [];
  const tambahan = (await barisPasanganTambahan(akunId))
    .map((row) => kePasangan(row, false))
    .sort(
      (a, b) =>
        a.perusahaanNama.localeCompare(b.perusahaanNama, "id") || a.peranNama.localeCompare(b.peranNama, "id")
    );
  return [kePasangan(barisUtama, true), ...tambahan];
}

/**
 * Field sesi untuk pasangan `peranId` milik akun, atau null bila akun
 * nonaktif atau peran itu bukan peran utama/tambahannya. salesmanId diambil
 * dari akun untuk peran utama, dari baris tambahan untuk peran tambahan.
 */
export async function findSesiPeran(akunId: number, peranId: number): Promise<SesiPeran | null> {
  const utama = await getPgPool().query(`${SQL_PASANGAN_UTAMA} AND a.peran_id = $2`, [akunId, peranId]);
  const barisUtama = utama.rows[0] as BarisSesiPeran | undefined;
  if (barisUtama) return keSesiPeran(barisUtama);
  const [barisTambahan] = await barisPasanganTambahan(akunId, peranId);
  return barisTambahan ? keSesiPeran(barisTambahan) : null;
}

export async function listAkun(): Promise<AkunRow[]> {
  const pool = getPgPool();
  const tambahanPromise = petaPeranTambahan();
  const result = await pool.query(`
    SELECT a.id, a.username, a.nama, a.email, a.nomor_telepon,
           a.perusahaan_id, p.nama AS perusahaan_nama, p.kode AS perusahaan_kode,
           a.peran_id, r.nama AS peran_nama, a.salesman_id,
           a.is_active, a.can_akses_inventaris, a.nonaktif_sejak, a.last_login_at
    FROM akun a
    LEFT JOIN perusahaan p ON p.id = a.perusahaan_id
    LEFT JOIN peran r ON r.id = a.peran_id
    ORDER BY a.nama
  `);
  const tambahan = await tambahanPromise;
  return result.rows.map((row) => ({
    id: row.id,
    username: row.username,
    nama: row.nama,
    email: row.email,
    nomorTelepon: row.nomor_telepon,
    perusahaanId: row.perusahaan_id,
    perusahaanNama: row.perusahaan_nama,
    perusahaanKode: row.perusahaan_kode,
    peranId: row.peran_id,
    peranNama: row.peran_nama,
    salesmanId: row.salesman_id,
    isActive: row.is_active,
    canAksesInventaris: row.can_akses_inventaris,
    nonaktifSejak: row.nonaktif_sejak ? new Date(row.nonaktif_sejak).toISOString().slice(0, 10) : null,
    lastLoginAt: row.last_login_at,
    peranTambahan: tambahan.get(row.id) ?? [],
  }));
}

// Ganti seluruh peran tambahan akun dalam satu transaksi (hapus lalu isi ulang).
export async function setPeranTambahan(akunId: number, daftar: PeranTambahanInput[]): Promise<void> {
  const client = await getPgPool().connect();
  try {
    await client.query("BEGIN");
    await client.query(`DELETE FROM akun_peran_tambahan WHERE akun_id = $1`, [akunId]);
    for (const item of daftar) {
      await client.query(
        `INSERT INTO akun_peran_tambahan (akun_id, perusahaan_id, peran_id, salesman_id) VALUES ($1, $2, $3, $4)`,
        [akunId, item.perusahaanId, item.peranId, item.salesmanId || null]
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Id PT yang satu holding dengan akun. Holding akun = holding akun sendiri,
// atau holding PT utamanya, atau 'pmp' untuk data lama yang belum ditautkan.
export async function ptSatuHolding(akunId: number | null, perusahaanUtamaId: number): Promise<Set<number>> {
  const pool = getPgPool();
  const result = await pool.query(
    `WITH h AS (
       SELECT COALESCE(ha.kode, hp.kode, 'pmp') AS kode
       FROM (SELECT 1) x
       LEFT JOIN akun a ON a.id = $1::int
       LEFT JOIN holding ha ON ha.id = a.holding_id
       LEFT JOIN perusahaan pu ON pu.id = $2::int
       LEFT JOIN holding hp ON hp.id = pu.holding_id
     )
     SELECT p.id
     FROM perusahaan p
     LEFT JOIN holding hh ON hh.id = p.holding_id
     CROSS JOIN h
     WHERE COALESCE(hh.kode, 'pmp') = h.kode`,
    [akunId, perusahaanUtamaId]
  );
  return new Set(result.rows.map((row) => row.id as number));
}

// ---------- Pelaku follow-up penawaran (dropdown "Oleh") ----------

// Urutan kelompok di dropdown. "Direktur" = akun tanpa PT dan tanpa peran
// (scope direktur) milik holding yang sama dengan PT ini.
export const KELOMPOK_PELAKU_FOLLOW_UP = ["Marketing", "Supervisor", "Staff", "Accounting", "Direktur"] as const;

export interface PelakuFollowUp {
  kelompok: string;
  nama: string;
  username: string;
}

// Akun aktif yang bisa melakukan follow-up penawaran ke mitra PT ini.
export async function listPelakuFollowUp(perusahaanKode: string): Promise<PelakuFollowUp[]> {
  const pool = getPgPool();
  const result = await pool.query(
    `
    WITH pt AS (
      SELECT p.id, COALESCE(h.kode, 'pmp') AS holding
      FROM perusahaan p LEFT JOIN holding h ON h.id = p.holding_id
      WHERE p.kode = $1
    )
    SELECT DISTINCT ON (x.id) x.kelompok, x.nama, x.username FROM (
      SELECT a.id, 0 AS urut, CASE WHEN a.perusahaan_id IS NULL THEN 'Direktur' ELSE r.nama END AS kelompok,
             a.nama, a.username
      FROM akun a
      CROSS JOIN pt
      LEFT JOIN peran r ON r.id = a.peran_id
      LEFT JOIN holding ha ON ha.id = a.holding_id
      WHERE a.is_active
        AND (
          (a.perusahaan_id = pt.id AND r.nama = ANY($2::text[]))
          OR (a.perusahaan_id IS NULL AND a.peran_id IS NULL AND COALESCE(ha.kode, 'pmp') = pt.holding)
        )
      UNION ALL
      SELECT a.id, 1, tr.nama, a.nama, a.username
      FROM akun a
      JOIN akun_peran_tambahan t ON t.akun_id = a.id
      JOIN pt ON t.perusahaan_id = pt.id
      JOIN peran tr ON tr.id = t.peran_id
      WHERE a.is_active AND tr.nama = ANY($2::text[])
    ) x
    ORDER BY x.id, x.urut, x.kelompok
    `,
    [perusahaanKode, KELOMPOK_PELAKU_FOLLOW_UP.filter((k) => k !== "Direktur")]
  );
  const urutan = (k: string) => KELOMPOK_PELAKU_FOLLOW_UP.indexOf(k as (typeof KELOMPOK_PELAKU_FOLLOW_UP)[number]);
  return (result.rows as PelakuFollowUp[]).sort(
    (a, b) => urutan(a.kelompok) - urutan(b.kelompok) || a.nama.localeCompare(b.nama)
  );
}

// PT-scoped: "at least one active superadmin" is now an invariant per
// perusahaan_id, not global — a Direktur-only account count (perusahaanId
// null) never needs this check.
export async function countActiveSuperAdmins(perusahaanId: number, excludeAkunId?: number): Promise<number> {
  const pool = getPgPool();
  const params: unknown[] = [perusahaanId];
  let query = `
    SELECT count(*) FROM akun a
    JOIN peran r ON r.id = a.peran_id
    WHERE a.perusahaan_id = $1 AND r.is_super_admin = true AND a.is_active = true
  `;
  if (excludeAkunId != null) {
    params.push(excludeAkunId);
    query += ` AND a.id <> $2`;
  }
  const result = await pool.query(query, params);
  return Number(result.rows[0].count);
}

export interface CreateAkunInput {
  nama: string;
  username: string;
  password: string;
  email: string | null;
  nomorTelepon: string | null;
  perusahaanId: number | null; // null = Direktur
  peranId: number | null; // null = Direktur
  salesmanId: string | null;
}

export async function createAkun(input: CreateAkunInput): Promise<void> {
  const pool = getPgPool();
  const passwordHash = await bcrypt.hash(input.password, 12);
  await pool.query(
    `INSERT INTO akun (username, password_hash, nama, email, nomor_telepon, perusahaan_id, peran_id, salesman_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [input.username, passwordHash, input.nama, input.email, input.nomorTelepon, input.perusahaanId, input.peranId, input.salesmanId]
  );
}

export interface UpdateAkunInput {
  id: number;
  nama: string;
  email: string | null;
  nomorTelepon: string | null;
  perusahaanId: number | null;
  peranId: number | null;
  salesmanId: string | null;
  isActive: boolean;
}

export async function updateAkun(input: UpdateAkunInput): Promise<void> {
  const client = await getPgPool().connect();
  try {
    await client.query("BEGIN");
    const lama = await client.query(`SELECT perusahaan_id FROM akun WHERE id = $1 FOR UPDATE`, [input.id]);
    const ptUtamaLama = (lama.rows[0]?.perusahaan_id as number | null | undefined) ?? null;
    await client.query(
      `UPDATE akun SET nama = $1, email = $2, nomor_telepon = $3, perusahaan_id = $4, peran_id = $5,
         salesman_id = $6, is_active = $7, updated_at = now()
       WHERE id = $8`,
      [input.nama, input.email, input.nomorTelepon, input.perusahaanId, input.peranId, input.salesmanId, input.isActive, input.id]
    );
    // Peran tambahan tidak boleh sama dengan peran utama; akun Direktur
    // (tanpa PT utama) tidak punya peran tambahan sama sekali.
    if (input.perusahaanId == null) {
      await client.query(`DELETE FROM akun_peran_tambahan WHERE akun_id = $1`, [input.id]);
    } else if (input.peranId != null) {
      await client.query(`DELETE FROM akun_peran_tambahan WHERE akun_id = $1 AND peran_id = $2`, [input.id, input.peranId]);
    }
    // PT utama berganti: buang peran tambahan yang PT-nya keluar dari holding
    // akun. Holding = holding akun sendiri, atau holding PT utama baru, atau
    // 'pmp' (aturan yang sama dengan ptSatuHolding).
    if (input.perusahaanId != null && input.perusahaanId !== ptUtamaLama) {
      await client.query(
        `DELETE FROM akun_peran_tambahan t
         USING akun a
         LEFT JOIN holding ha ON ha.id = a.holding_id
         LEFT JOIN perusahaan pu ON pu.id = $2::int
         LEFT JOIN holding hpu ON hpu.id = pu.holding_id
         WHERE a.id = $1 AND t.akun_id = a.id
           AND NOT EXISTS (
             SELECT 1 FROM perusahaan p
             LEFT JOIN holding hp ON hp.id = p.holding_id
             WHERE p.id = t.perusahaan_id
               AND COALESCE(hp.kode, 'pmp') = COALESCE(ha.kode, hpu.kode, 'pmp')
           )`,
        [input.id, input.perusahaanId]
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function resetAkunPassword(id: number, newPassword: string): Promise<void> {
  const pool = getPgPool();
  const passwordHash = await bcrypt.hash(newPassword, 12);
  await pool.query(
    `UPDATE akun SET password_hash = $1, failed_login_count = 0, locked_until = NULL, updated_at = now() WHERE id = $2`,
    [passwordHash, id]
  );
}

export async function deleteAkun(id: number): Promise<void> {
  const pool = getPgPool();
  await pool.query(`DELETE FROM akun WHERE id = $1`, [id]);
}

// ---------- Admin: Peran CRUD (consumed by /grup/akun/peran). "listAll"/
// "getAll" (not per-PT-filtered server-side) matches the established
// pattern from the previous plan's listAllKoneksi() — small table, UI
// filters client-side by the selected PT. ----------

export interface PeranRow {
  id: number;
  perusahaanId: number;
  nama: string;
  isSuperAdmin: boolean;
  isSatpam: boolean;
  isDriver: boolean;
  isProduksi: boolean;
  isOperasional: boolean;
  bolehGenerateKodeAmbilAlih: boolean;
  akunCount: number;
}

export async function listAllPeran(): Promise<PeranRow[]> {
  const pool = getPgPool();
  const result = await pool.query(`
    SELECT r.id, r.perusahaan_id, r.nama, r.is_super_admin, r.is_satpam, r.is_driver, r.is_produksi, r.is_operasional,
           r.boleh_generate_kode_ambil_alih,
           (SELECT count(*) FROM akun a WHERE a.peran_id = r.id)
             + (SELECT count(*) FROM akun_peran_tambahan t WHERE t.peran_id = r.id) AS akun_count
    FROM peran r
    ORDER BY r.perusahaan_id, r.is_super_admin DESC, r.nama
  `);
  return result.rows.map((row) => ({
    id: row.id,
    perusahaanId: row.perusahaan_id,
    nama: row.nama,
    isSuperAdmin: row.is_super_admin,
    isSatpam: row.is_satpam,
    isDriver: row.is_driver,
    isProduksi: row.is_produksi,
    isOperasional: row.is_operasional,
    bolehGenerateKodeAmbilAlih: row.boleh_generate_kode_ambil_alih,
    akunCount: Number(row.akun_count),
  }));
}

export interface PeranIzinRow {
  peranId: number;
  moduleKey: string;
  canView: boolean;
  canEdit: boolean;
}

export async function getAllPeranIzin(): Promise<PeranIzinRow[]> {
  const pool = getPgPool();
  const result = await pool.query(`SELECT peran_id, module_key, can_view, can_edit FROM peran_izin`);
  return result.rows.map((row) => ({
    peranId: row.peran_id,
    moduleKey: row.module_key,
    canView: row.can_view,
    canEdit: row.can_edit,
  }));
}

export async function createPeran(perusahaanId: number, nama: string): Promise<void> {
  const pool = getPgPool();
  await pool.query(`INSERT INTO peran (perusahaan_id, nama) VALUES ($1, $2)`, [perusahaanId, nama]);
}

export async function deletePeran(peranId: number): Promise<void> {
  const pool = getPgPool();
  await pool.query(`DELETE FROM peran_izin WHERE peran_id = $1`, [peranId]);
  await pool.query(`DELETE FROM peran WHERE id = $1`, [peranId]);
}

export async function setPeranIzin(input: {
  peranId: number;
  moduleKey: ModuleKey | SpecialPermissionKey;
  canView: boolean;
  canEdit: boolean;
}): Promise<void> {
  const pool = getPgPool();
  await pool.query(
    `INSERT INTO peran_izin (peran_id, module_key, can_view, can_edit)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (peran_id, module_key) DO UPDATE SET can_view = EXCLUDED.can_view, can_edit = EXCLUDED.can_edit`,
    [input.peranId, input.moduleKey, input.canView, input.canEdit]
  );
}

export async function setPeranSatpam(peranId: number, isSatpam: boolean): Promise<void> {
  const pool = getPgPool();
  await pool.query(`UPDATE peran SET is_satpam = $1 WHERE id = $2`, [isSatpam, peranId]);
}

export async function setPeranDriver(peranId: number, isDriver: boolean): Promise<void> {
  const pool = getPgPool();
  await pool.query(`UPDATE peran SET is_driver = $1 WHERE id = $2`, [isDriver, peranId]);
}

export async function setPeranProduksi(peranId: number, isProduksi: boolean): Promise<void> {
  const pool = getPgPool();
  await pool.query(`UPDATE peran SET is_produksi = $1 WHERE id = $2`, [isProduksi, peranId]);
}

export async function setPeranOperasional(peranId: number, isOperasional: boolean): Promise<void> {
  const pool = getPgPool();
  await pool.query(`UPDATE peran SET is_operasional = $1 WHERE id = $2`, [isOperasional, peranId]);
}

export async function setPeranBolehGenerateKodeAmbilAlih(peranId: number, boleh: boolean): Promise<void> {
  const pool = getPgPool();
  await pool.query(`UPDATE peran SET boleh_generate_kode_ambil_alih = $1 WHERE id = $2`, [boleh, peranId]);
}

// Cross-PT Inventaris access lives on akun itself (not peran) since it must
// attach to a person regardless of which company-scoped role they hold. See
// requireInventarisAccess() in require-access.ts for the read side.
export async function setAkunCanAksesInventaris(akunId: number, value: boolean): Promise<void> {
  const pool = getPgPool();
  await pool.query(`UPDATE akun SET can_akses_inventaris = $1 WHERE id = $2`, [value, akunId]);
}

// tanggal: "YYYY-MM-DD", or null to clear (mark the employee active again /
// remove a mistaken entry). Consumed by Kinerja Karyawan's per-day
// attribution — see marketing-collection-penjualan.ts's resignDateByAkunId.
export async function setAkunNonaktifSejak(akunId: number, tanggal: string | null): Promise<void> {
  const pool = getPgPool();
  await pool.query(`UPDATE akun SET nonaktif_sejak = $1 WHERE id = $2`, [tanggal, akunId]);
}

// ---------- Sesi login aktif (consumed by auth.ts's jwt callback) ----------

// Sessions are treated as stale (for both the listActiveSesi filter below
// and the delete here) once they've gone quiet for longer than NextAuth's
// default JWT maxAge (30 days, not overridden in auth.ts) — past that
// point the underlying JWT can no longer validate anyway, active-revoke or
// not. Deletion uses a longer window (90 days) than the display filter (30
// days) so a session isn't physically removed the moment it drops off the
// admin list, only once it's been stale for a while.
const SESI_STALE_DAYS = 30;
const SESI_RETENTION_DAYS = 90;

export async function createAkunSesi(akunId: number, userAgent: string | null, ipAddress: string | null): Promise<string> {
  const pool = getPgPool();
  const result = await pool.query<{ id: string }>(
    `INSERT INTO akun_sesi (akun_id, user_agent, ip_address) VALUES ($1, $2, $3) RETURNING id`,
    [akunId, userAgent, ipAddress]
  );
  // Self-cleaning retention, same pattern as recordLokasi in
  // akun-lokasi.ts: delete this same account's own long-stale sessions
  // (revoked or simply inactive well past the point their JWT could still
  // be valid) on every new login, so the table never grows unbounded
  // without needing a scheduled job.
  await pool.query(
    `DELETE FROM akun_sesi WHERE akun_id = $1 AND last_seen_at < now() - INTERVAL '${SESI_RETENTION_DAYS} days'`,
    [akunId]
  );
  return result.rows[0].id;
}

export async function checkAkunSesi(sesiId: string): Promise<boolean> {
  // Dipanggil di setiap request (callback jwt) — coba ulang sekali bila
  // koneksi pool sudah putus.
  const result = await kueriBaca<{ revoked_at: Date | null }>(
    `SELECT revoked_at FROM akun_sesi WHERE id = $1`,
    [sesiId]
  );
  if (result.rows.length === 0) return false;
  return result.rows[0].revoked_at === null;
}

export async function touchAkunSesiLastSeen(sesiId: string): Promise<void> {
  const pool = getPgPool();
  await pool.query(
    `UPDATE akun_sesi SET last_seen_at = now() WHERE id = $1 AND last_seen_at < now() - INTERVAL '5 minutes'`,
    [sesiId]
  );
}

export interface AkunSesiRow {
  sesiId: string;
  akunId: number;
  nama: string;
  username: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  lastSeenAt: string;
}

// Excludes both explicitly-revoked sessions AND ones that have simply gone
// quiet for longer than SESI_STALE_DAYS — a session that hasn't been seen
// in that long can no longer have a valid JWT under NextAuth's default
// maxAge regardless of revoked_at, so showing it as "active" would be
// misleading. See SESI_STALE_DAYS/SESI_RETENTION_DAYS above for the
// self-cleaning delete that eventually removes these rows outright.
export async function listActiveSesi(): Promise<AkunSesiRow[]> {
  const pool = getPgPool();
  const result = await pool.query<{
    id: string;
    akun_id: number;
    nama: string;
    username: string;
    user_agent: string | null;
    ip_address: string | null;
    created_at: Date;
    last_seen_at: Date;
  }>(
    `SELECT s.id, s.akun_id, a.nama, a.username, s.user_agent, s.ip_address, s.created_at, s.last_seen_at
     FROM akun_sesi s
     JOIN akun a ON a.id = s.akun_id
     WHERE s.revoked_at IS NULL
       AND s.last_seen_at > now() - INTERVAL '${SESI_STALE_DAYS} days'
     ORDER BY s.last_seen_at DESC`
  );
  return result.rows.map((r) => ({
    sesiId: r.id,
    akunId: r.akun_id,
    nama: r.nama,
    username: r.username,
    userAgent: r.user_agent,
    ipAddress: r.ip_address,
    createdAt: r.created_at.toISOString(),
    lastSeenAt: r.last_seen_at.toISOString(),
  }));
}

export async function revokeAkunSesi(sesiId: string): Promise<void> {
  const pool = getPgPool();
  await pool.query(`UPDATE akun_sesi SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`, [sesiId]);
}

// ---------- Akun nama lookup (consumed by Riwayat Produksi to resolve
// DicatatOlehAkunID — a Postgres akun.id stored as a plain INT column in
// the MSSQL Produksi tables, since there is no ERP-side identity for
// Produksi staff, unlike Driver's Salesman link — into a display name) ----------

export interface StafOperasionalOption {
  akunId: number;
  nama: string;
}

// Mirrors getDriverOptions() in delivery.ts, but sourced from the
// Postgres akun/peran directory (isOperasional lives there), not the
// MSSQL Salesman table Driver identity uses — these are two unrelated
// identity systems.
export async function getStafOperasionalOptions(): Promise<StafOperasionalOption[]> {
  const pool = getPgPool();
  const result = await pool.query(`
    SELECT a.id, a.nama
    FROM akun a
    JOIN peran r ON r.id = a.peran_id
    WHERE r.is_operasional = true AND a.is_active = true
    ORDER BY a.nama
  `);
  return result.rows.map((row) => ({ akunId: row.id as number, nama: row.nama as string }));
}

// Daftar akun is_produksi=true aktif -- dipakai dropdown "Kepala Produksi"
// di panel admin Tim Produksi. Mirip getStafOperasionalOptions di atas,
// beda flag peran saja (is_produksi, bukan is_operasional).
export async function getProduksiAkunOptions(): Promise<StafOperasionalOption[]> {
  const pool = getPgPool();
  const result = await pool.query(`
    SELECT a.id, a.nama
    FROM akun a
    JOIN peran r ON r.id = a.peran_id
    WHERE r.is_produksi = true AND a.is_active = true
    ORDER BY a.nama
  `);
  return result.rows.map((row) => ({ akunId: row.id as number, nama: row.nama as string }));
}

// Daftar akun is_satpam=true aktif -- dipakai dropdown "Satpam" di panel
// admin Roster Shift Satpam. Mirip getStafOperasionalOptions/
// getProduksiAkunOptions di atas, beda flag peran saja (is_satpam).
export async function getSatpamAkunOptions(): Promise<StafOperasionalOption[]> {
  const pool = getPgPool();
  const result = await pool.query(`
    SELECT a.id, a.nama
    FROM akun a
    JOIN peran r ON r.id = a.peran_id
    WHERE r.is_satpam = true AND a.is_active = true
    ORDER BY a.nama
  `);
  return result.rows.map((row) => ({ akunId: row.id as number, nama: row.nama as string }));
}

export async function getAkunNamaMap(akunIds: number[]): Promise<Map<number, string>> {
  const uniqueIds = [...new Set(akunIds)];
  if (uniqueIds.length === 0) return new Map();
  const pool = getPgPool();
  const result = await pool.query(`SELECT id, nama FROM akun WHERE id = ANY($1::int[])`, [uniqueIds]);
  return new Map(result.rows.map((row) => [row.id as number, row.nama as string]));
}
