import { getPgPool } from "@/lib/pg";
import {
  gabungAmbang,
  type AmbangKesimpulan,
} from "@/lib/kesimpulan/ambang";

// Tabel dibuat oleh scripts/create-kesimpulan-tables.ts.

export async function getAmbangKesimpulan(
  kode: string
): Promise<AmbangKesimpulan> {
  const { rows } = await getPgPool().query<{ ambang: unknown }>(
    `SELECT ambang FROM kesimpulan_pengaturan WHERE perusahaan_kode = $1`,
    [kode]
  );
  return gabungAmbang(rows[0]?.ambang ?? null);
}

export async function simpanAmbangKesimpulan(
  kode: string,
  ambang: AmbangKesimpulan,
  oleh: string
): Promise<void> {
  await getPgPool().query(
    `INSERT INTO kesimpulan_pengaturan (perusahaan_kode, ambang, diubah_oleh, diubah_pada)
     VALUES ($1, $2::jsonb, $3, now())
     ON CONFLICT (perusahaan_kode) DO UPDATE SET
       ambang = EXCLUDED.ambang,
       diubah_oleh = EXCLUDED.diubah_oleh,
       diubah_pada = now()`,
    [kode, JSON.stringify(ambang), oleh]
  );
}
