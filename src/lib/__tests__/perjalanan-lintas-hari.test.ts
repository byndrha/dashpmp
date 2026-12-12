import { test } from "node:test";
import assert from "node:assert/strict";
import { pisahPerjalananHari, type Perjalanan } from "@/lib/pengiriman-es-balok/deteksi-perjalanan";

const awal = Date.parse("2026-12-11T00:00:00+07:00");
const jam = (h: number) => awal + h * 3600_000;
const pj = (keluar: number, kembali: number | null, keluarSebelumAwal = false): Perjalanan => ({
  keluar,
  kembali,
  keluarSebelumAwal,
  berhenti: [],
  jarakKm: 10,
});

test("perjalanan kemarin yang kembali lewat tengah malam jadi lanjutan rit kemarin", () => {
  const k1 = pj(jam(-20), jam(-15));
  const k2 = pj(jam(-2), jam(3)); // 22.00 kemarin → 03.00
  const h1 = pj(jam(5), jam(9));
  const { hariIni, lanjutan } = pisahPerjalananHari([k1, k2, h1], awal);
  assert.deepEqual(hariIni, [h1]);
  assert.equal(lanjutan.length, 1);
  assert.equal(lanjutan[0].perjalanan, k2);
  assert.equal(lanjutan[0].indeksKemarin, 1);
});

test("perjalanan kemarin yang sudah kembali sebelum 00.00 tidak ikut", () => {
  const { lanjutan } = pisahPerjalananHari([pj(jam(-5), jam(-1)), pj(jam(2), null)], awal);
  assert.equal(lanjutan.length, 0);
});

test("perjalanan kemarin yang belum kembali tetap lanjutan", () => {
  const { hariIni, lanjutan } = pisahPerjalananHari([pj(jam(-3), null)], awal);
  assert.equal(hariIni.length, 0);
  assert.equal(lanjutan[0].indeksKemarin, 0);
});

test("jejak mulai di luar pabrik tanpa data kemarin = lanjutan tanpa asal, bukan rit hari ini", () => {
  const awalJejak = pj(jam(0), jam(2), true);
  const h1 = pj(jam(4), jam(8));
  const { hariIni, lanjutan } = pisahPerjalananHari([awalJejak, h1], awal);
  assert.deepEqual(hariIni, [h1]);
  assert.equal(lanjutan[0].indeksKemarin, null);
});

test("perjalanan hari ini yang kembali besok tetap milik hari ini", () => {
  const h = pj(jam(22), jam(27));
  const { hariIni, lanjutan } = pisahPerjalananHari([h, pj(jam(30), null)], awal);
  assert.deepEqual(hariIni, [h]);
  assert.equal(lanjutan.length, 0);
});

test("kembali kurang dari 5 menit setelah 00.00 bukan lanjutan", () => {
  const { lanjutan } = pisahPerjalananHari([pj(jam(-3), jam(0.05))], awal);
  assert.equal(lanjutan.length, 0);
});
