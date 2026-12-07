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
    `SELECT t.id, a.id AS akun_id, a.salesman_id, a.nama,
            COALESCE(p.kode, 'direktur') AS account_scope,
            COALESCE(ha.kode, hp.kode, 'pmp') AS holding_kode
     FROM driver_app_token t
     JOIN akun a ON a.id = t.akun_id
     LEFT JOIN perusahaan p ON p.id = a.perusahaan_id
     LEFT JOIN holding ha ON ha.id = a.holding_id
     LEFT JOIN holding hp ON hp.id = p.holding_id
     LEFT JOIN peran r ON r.id = a.peran_id
     WHERE t.token_hash = $1 AND t.dicabut_pada IS NULL AND t.kedaluwarsa > now()
       AND a.is_active AND a.salesman_id IS NOT NULL AND COALESCE(r.is_driver, false)`,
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
