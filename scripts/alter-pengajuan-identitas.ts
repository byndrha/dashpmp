// Identitas calon mitra di DashboardMitraPengajuan: nama penanggung jawab,
// NIK, dan foto NIK. Semua nullable: baris lama tetap valid.
// Idempoten & hanya menambah (aman diulang).
//
// Jalankan SEBELUM kode ter-deploy, satu tenant per run (tanpa --tenant =
// tenant bawaan env, yaitu MKEsindo di produksi):
//   npx tsx scripts/alter-pengajuan-identitas.ts
//   npx tsx scripts/alter-pengajuan-identitas.ts --tenant=demokristal
import "dotenv/config";
import { getPool } from "../src/lib/db";
import { eskristalKode } from "../src/lib/tenant";

const KOLOM: [tabel: string, nama: string, tipe: string][] = [
  ["DashboardMitraPengajuan", "NamaPJ", "VARCHAR(200)"],
  ["DashboardMitraPengajuan", "NIK", "VARCHAR(20)"],
  ["DashboardMitraPengajuan", "FotoNIKPath", "VARCHAR(512)"],
];

// Argumen yang tidak dikenali ditolak: salah ketik tidak boleh diam-diam
// mengubah database tenant bawaan.
function pilihTenant(args: string[]) {
  if (args.length === 0) return;
  const kode =
    args.length === 1 && args[0].startsWith("--tenant=")
      ? args[0].slice("--tenant=".length)
      : args.length === 2 && args[0] === "--tenant"
        ? args[1]
        : "";
  if (!kode) throw new Error(`Argumen tidak dikenali: ${args.join(" ")} (pakai --tenant=<kode perusahaan>)`);
  // getPool() membaca env ini saat dipanggil.
  process.env.ESKRISTAL_PERUSAHAAN_KODE = kode;
}

async function main() {
  pilihTenant(process.argv.slice(2));
  const pool = await getPool();

  for (const [tabel, nama, tipe] of KOLOM) {
    await pool.request().query(`
      IF COL_LENGTH('${tabel}', '${nama}') IS NULL
      ALTER TABLE ${tabel} ADD ${nama} ${tipe} NULL
    `);
  }

  console.log(`Selesai: ${KOLOM.length} kolom identitas pengajuan mitra siap di tenant "${eskristalKode()}".`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
