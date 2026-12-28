// Kunjungan v2: sub-jenis Lainnya di DashboardMarketingVisitLog, plus foto,
// sub-jenis, dan catatan kunjungan mitra baru di DashboardMitraPengajuan.
// Semua nullable: baris lama tetap valid.
// Spec: docs/superpowers/specs/2026-12-29-kunjungan-v2-mitra-baru-design.md
// Idempoten & hanya menambah (aman diulang).
//
// Jalankan SEBELUM kode ter-deploy, satu tenant per run (tanpa --tenant =
// tenant bawaan env, yaitu MKEsindo di produksi):
//   npx tsx scripts/alter-kunjungan-v2-lainnya-mitra-baru.ts
//   npx tsx scripts/alter-kunjungan-v2-lainnya-mitra-baru.ts --tenant=demokristal
import "dotenv/config";
import { getPool } from "../src/lib/db";
import { eskristalKode } from "../src/lib/tenant";

const KOLOM: [tabel: string, nama: string, tipe: string][] = [
  ["DashboardMarketingVisitLog", "SubJenisLainnya", "VARCHAR(32)"],
  ["DashboardMitraPengajuan", "FotoDepanPath", "VARCHAR(512)"],
  ["DashboardMitraPengajuan", "FotoPenagihanPath", "VARCHAR(512)"],
  ["DashboardMitraPengajuan", "SubJenisLainnya", "VARCHAR(32)"],
  ["DashboardMitraPengajuan", "CatatanKunjungan", "NVARCHAR(500)"],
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

  console.log(`Selesai: ${KOLOM.length} kolom Kunjungan v2 siap di tenant "${eskristalKode()}".`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
