// PT yang kendaraannya ikut diinspeksi Satpam MKEsindo di gerbang yang sama
// (antrean gabungan aplikasi satpam, keputusan user 2026-12-14). Client-safe.
// Menambah PT Es Balok lain: tambahkan di sini lalu jalankan
// scripts/create-satpam-inspeksi-balok-schema.ts <kode>.
export const PT_BALOK_SATPAM = [{ kode: "pmputra", nama: "PT Prima Maesa Putra" }] as const;

export type KodeBalokSatpam = (typeof PT_BALOK_SATPAM)[number]["kode"];

export function ptBalokSatpam(kode: string): (typeof PT_BALOK_SATPAM)[number] | null {
  return PT_BALOK_SATPAM.find((p) => p.kode === kode) ?? null;
}

// Nama PT Es Kristal (pemilik akun Satpam) di label kartu. Nama lengkap
// sesuai tabel perusahaan (Postgres) — user minta tidak disingkat.
// Label pilihan "semua PT" di filter antrean = nama lokasi gerbang yang
// dijaga akun satpam tenant itu (user 2026-12-14: "PMP Group Ponorogo").
export const NAMA_GERBANG_SATPAM: Record<string, string> = { mkesindo: "PMP Group Ponorogo" };

export const NAMA_PT_ESKRISTAL: Record<string, string> = {
  mkesindo: "PT Mitra Kelola Esindo",
  demokristal: "PT Demo Es Kristal",
};
