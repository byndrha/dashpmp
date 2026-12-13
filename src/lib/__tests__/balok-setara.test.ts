import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { BOBOT_BALOK_BESAR, balokSetara } from "../balok-setara";

// Penjaga angka Penjualan Es Balok. Pernah salah karena balok besar dihitung
// 1:1 (dashboard 19.508 vs report manual Performa Day to Day 24.142 untuk
// PMPutra 1–10 Des 2026). Aturan baku: total "balok" = kecil + 2 × besar;
// jumlah per ukuran tetap fisik.

test("referensi report manual PMPutra 1–10 Des 2026: 24.142 balok setara", () => {
  // Fisik: 14.874 kecil + 4.634 besar = 19.508 (angka lama yang salah).
  const kecil = 14_874;
  const besar = 4_634;
  assert.equal(kecil + besar, 19_508);
  assert.equal(balokSetara(kecil, besar), 24_142);
  assert.equal(BOBOT_BALOK_BESAR, 2);
});

test("balokSetara: hanya kecil (PMPakis) tidak berubah, besar dihitung 2", () => {
  assert.equal(balokSetara(10, 0), 10);
  assert.equal(balokSetara(0, 5), 10);
  assert.equal(balokSetara(3, 2), 7);
});

// Berkas yang menampilkan total balok Es Balok (penjualan, beranda, pemesanan,
// pengiriman, validasi rute). Di sini total kecil+besar WAJIB lewat
// balokSetara(). Penjumlahan mentah hanya boleh untuk pemeriksaan "> 0", untuk
// nominal (harga), atau bila barisnya diberi komentar `fisik-sengaja`.
const BERKAS_TOTAL_BALOK = [
  "src/lib/queries/penjualan-es-balok.ts",
  "src/lib/queries/pemesanan-es-balok.ts",
  "src/lib/queries/papan-pengiriman-es-balok.ts",
  "src/lib/validasi-rute-es-balok/kesimpulan.ts",
  "src/lib/validasi-rute-es-balok/susun.ts",
  "src/components/dashboard/beranda-es-balok.tsx",
  "src/components/dashboard/penjualan-balok-hari-panel.tsx",
  "src/components/dashboard/penjualan-balok-ytd-panel.tsx",
  "src/components/dashboard/pemesanan-es-balok-view.tsx",
  "src/components/dashboard/papan-pengiriman-es-balok.tsx",
  "src/components/dashboard/pengiriman-terbuka-es-balok.tsx",
  "src/components/dashboard/timeline-papan-es-balok.tsx",
  "src/components/dashboard/validasi-rute-es-balok/ringkasan.tsx",
  "src/components/charts/penjualan-balok-tren-chart.tsx",
];

const JUMLAH_MENTAH =
  /[Kk]ecil[\w.]*\)?\s*\+\s*[\w.(]*[Bb]esar|[Bb]esar[\w.]*\)?\s*\+\s*[\w.(]*[Kk]ecil/;

test("tidak ada penjumlahan mentah kecil + besar di modul total balok Es Balok", () => {
  const root = path.resolve(__dirname, "../../..");
  const pelanggaran: string[] = [];
  for (const rel of BERKAS_TOTAL_BALOK) {
    const baris = readFileSync(path.join(root, rel), "utf8").split(/\r?\n/);
    baris.forEach((b, i) => {
      if (!JUMLAH_MENTAH.test(b)) return;
      if (/>\s*0|fisik-sengaja|[Hh]arga|[Nn]ominal|\*/.test(b)) return;
      pelanggaran.push(`${rel}:${i + 1}: ${b.trim()}`);
    });
  }
  assert.deepEqual(pelanggaran, [], "Pakai balokSetara(kecil, besar) dari @/lib/balok-setara");
});
