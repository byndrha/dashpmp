import type { ActionResult } from "@/lib/action-result";

/**
 * Pembungkus semua tulis di dialog (satu per satu, tanpa kirim ganda):
 * jalankan action, tampilkan toast, lalu muat ulang data dialog + minta
 * Papan memuat ulang. `uangJalan` = pasang peringatan menetap periksa
 * uang jalan (isi rit berubah). Mengembalikan true bila sukses.
 */
export type Tulis = (
  jalankan: () => Promise<ActionResult<unknown>>,
  opsi?: { sukses?: string; uangJalan?: boolean }
) => Promise<boolean>;
