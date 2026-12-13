import { getPgPool } from "@/lib/pg";
import { JOIN_SYARAT_PERAN_TAMBAHAN, WHERE_SYARAT_PERAN_TAMBAHAN } from "@/lib/queries/syarat-peran-tambahan";

// Token perangkat DrivePMP (tabel driver_app_token, lihat
// scripts/create-driver-app-token-table.ts). Satu driver satu HP: token baru
// mencabut token aktif lain milik akun yang sama. Berlaku 30 hari, bergeser
// setiap kali dipakai. Token gugur bila akun dinonaktifkan, peran driver-nya
// dicabut, atau tautan ke data Driver dilepas.
const MASA_BERLAKU = "30 days";

export interface TokenDriver {
  tokenId: string;
  akunId: number;
  salesmanId: string;
  nama: string;
  accountScope: string;
  holdingKode: string;
}

// Pasangan Driver dari peran tambahan akun (hanya yang sudah ditautkan ke
// salesman), berurut menurut nama PT lalu peran. Penyaringnya sama dengan sesi
// web (syarat-peran-tambahan.ts). Tabel belum ada / gagal = tanpa tambahan.
export async function daftarDriverTambahan(akunId: number): Promise<{ salesmanId: string; accountScope: string }[]> {
  try {
    const result = await getPgPool().query(
      `SELECT t.salesman_id, p.kode
       FROM akun_peran_tambahan t
       JOIN akun a ON a.id = t.akun_id
       ${JOIN_SYARAT_PERAN_TAMBAHAN}
       WHERE t.akun_id = $1 AND t.salesman_id IS NOT NULL AND r.is_driver
         AND ${WHERE_SYARAT_PERAN_TAMBAHAN}
       ORDER BY p.nama, t.peran_id`,
      [akunId]
    );
    return result.rows.map((r) => ({ salesmanId: r.salesman_id as string, accountScope: r.kode as string }));
  } catch (err) {
    console.error("[driver-app-token] Gagal membaca peran tambahan Driver:", err);
    return [];
  }
}

export async function simpanTokenBaru(akunId: number, tokenHash: string, perangkat: string | null): Promise<void> {
  const client = await getPgPool().connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE driver_app_token SET dicabut_pada = now() WHERE akun_id = $1 AND dicabut_pada IS NULL`,
      [akunId]
    );
    await client.query(
      `INSERT INTO driver_app_token (akun_id, token_hash, perangkat, kedaluwarsa)
       VALUES ($1, $2, $3, now() + INTERVAL '${MASA_BERLAKU}')`,
      [akunId, tokenHash, perangkat]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function cariTokenAktif(tokenHash: string): Promise<TokenDriver | null> {
  const result = await getPgPool().query(
    `SELECT tok.id, a.id AS akun_id, d.salesman_id, a.nama,
            d.account_scope,
            COALESCE(hak.kode, hpk.kode, 'pmp') AS holding_kode
     FROM driver_app_token tok
     JOIN akun a ON a.id = tok.akun_id
     LEFT JOIN perusahaan pk ON pk.id = a.perusahaan_id
     LEFT JOIN holding hak ON hak.id = a.holding_id
     LEFT JOIN holding hpk ON hpk.id = pk.holding_id
     LEFT JOIN peran rk ON rk.id = a.peran_id
     JOIN LATERAL (
       SELECT x.salesman_id, x.account_scope FROM (
         SELECT 0 AS urut, '' AS pt_nama, a.peran_id, a.salesman_id, COALESCE(pk.kode, 'direktur') AS account_scope
         WHERE COALESCE(rk.is_driver, false) AND a.salesman_id IS NOT NULL
         UNION ALL
         SELECT 1, p.nama, t.peran_id, t.salesman_id, p.kode
         FROM akun_peran_tambahan t
         ${JOIN_SYARAT_PERAN_TAMBAHAN}
         WHERE t.akun_id = a.id AND t.salesman_id IS NOT NULL AND r.is_driver
           AND ${WHERE_SYARAT_PERAN_TAMBAHAN}
       ) x
       ORDER BY x.urut, x.pt_nama, x.peran_id
       LIMIT 1
     ) d ON true
     WHERE tok.token_hash = $1 AND tok.dicabut_pada IS NULL AND tok.kedaluwarsa > now()
       AND a.is_active`,
    [tokenHash]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    tokenId: row.id,
    akunId: row.akun_id,
    salesmanId: row.salesman_id,
    nama: row.nama,
    accountScope: row.account_scope,
    holdingKode: row.holding_kode,
  };
}

export async function perpanjangToken(tokenId: string): Promise<void> {
  await getPgPool().query(
    `UPDATE driver_app_token
     SET terakhir_dipakai = now(), kedaluwarsa = now() + INTERVAL '${MASA_BERLAKU}'
     WHERE id = $1 AND terakhir_dipakai < now() - INTERVAL '5 minutes'`,
    [tokenId]
  );
}

export async function cabutToken(tokenId: string): Promise<void> {
  await getPgPool().query(`UPDATE driver_app_token SET dicabut_pada = now() WHERE id = $1 AND dicabut_pada IS NULL`, [
    tokenId,
  ]);
}
