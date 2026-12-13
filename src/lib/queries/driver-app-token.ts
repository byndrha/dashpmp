import { getPgPool } from "@/lib/pg";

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
// salesman), berurut menurut nama PT. Tabel belum ada / gagal = tanpa tambahan.
export async function daftarDriverTambahan(akunId: number): Promise<{ salesmanId: string; accountScope: string }[]> {
  try {
    const result = await getPgPool().query(
      `SELECT t.salesman_id, pt.kode
       FROM akun_peran_tambahan t
       JOIN peran r ON r.id = t.peran_id AND r.is_driver
       JOIN perusahaan pt ON pt.id = t.perusahaan_id
       WHERE t.akun_id = $1 AND t.salesman_id IS NOT NULL
       ORDER BY pt.nama, t.peran_id`,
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
    `SELECT t.id, a.id AS akun_id, d.salesman_id, a.nama,
            d.account_scope,
            COALESCE(ha.kode, hp.kode, 'pmp') AS holding_kode
     FROM driver_app_token t
     JOIN akun a ON a.id = t.akun_id
     LEFT JOIN perusahaan p ON p.id = a.perusahaan_id
     LEFT JOIN holding ha ON ha.id = a.holding_id
     LEFT JOIN holding hp ON hp.id = p.holding_id
     LEFT JOIN peran r ON r.id = a.peran_id
     JOIN LATERAL (
       SELECT x.salesman_id, x.account_scope FROM (
         SELECT 0 AS urut, '' AS pt_nama, a.salesman_id, COALESCE(p.kode, 'direktur') AS account_scope
         WHERE COALESCE(r.is_driver, false) AND a.salesman_id IS NOT NULL
         UNION ALL
         SELECT 1, pt.nama, tb.salesman_id, pt.kode
         FROM akun_peran_tambahan tb
         JOIN peran tr ON tr.id = tb.peran_id AND tr.is_driver
         JOIN perusahaan pt ON pt.id = tb.perusahaan_id
         WHERE tb.akun_id = a.id AND tb.salesman_id IS NOT NULL
       ) x
       ORDER BY x.urut, x.pt_nama
       LIMIT 1
     ) d ON true
     WHERE t.token_hash = $1 AND t.dicabut_pada IS NULL AND t.kedaluwarsa > now()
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
