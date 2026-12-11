import { test } from "node:test";
import assert from "node:assert/strict";
import { ringkasGerak, formatDurasi, type TitikGerak } from "./ringkasan-gerak";

const T0 = Date.parse("2026-12-11T07:00:00Z");
// ~0.009° lintang ≈ 1 km
const t = (menit: number, lat: number, spd: number | null): TitikGerak => ({
  latitude: -8 + lat,
  longitude: 111,
  recordedAt: new Date(T0 + menit * 60_000).toISOString(),
  speedKmh: spd,
});

test("berhenti: sejak titik diam pertama di tempat yang sama", () => {
  const jejak = [t(0, 0, 40), t(5, 0.03, 40), t(10, 0.06, 2), t(20, 0.0601, 0), t(30, 0.0601, 0)];
  const r = ringkasGerak(jejak, jejak[4]);
  assert.equal(r.keadaan, "berhenti");
  assert.equal(r.sejak, jejak[2].recordedAt);
  assert.equal(r.sejakLebihAwal, false);
  assert.equal(r.jumlahBerhenti, 1);
  assert.equal(r.kecepatanMaksKmh, 40);
  assert.ok(r.jarakKm > 6 && r.jarakKm < 7.5, String(r.jarakKm));
});

test("bergerak: sejak titik gerak pertama setelah berhenti", () => {
  const jejak = [t(0, 0, 0), t(10, 0, 0), t(15, 0.005, 30), t(20, 0.02, 45)];
  const r = ringkasGerak(jejak, jejak[3]);
  assert.equal(r.keadaan, "bergerak");
  assert.equal(r.sejak, jejak[2].recordedAt);
  assert.equal(r.jumlahBerhenti, 1);
  assert.equal(r.menitBergerak, 10);
});

test("diam sepanjang jejak → sejakLebihAwal", () => {
  const jejak = [t(0, 0, 0), t(30, 0, 0), t(60, 0, 0)];
  const r = ringkasGerak(jejak, jejak[2]);
  assert.equal(r.keadaan, "berhenti");
  assert.equal(r.sejakLebihAwal, true);
  assert.equal(r.jarakKm, 0);
});

test("lompatan GPS tidak dihitung jarak; posisi sekarang ditambahkan", () => {
  const jejak = [t(0, 0, 30), t(1, 1, 30)]; // 111 km dalam 1 menit
  const r = ringkasGerak(jejak, t(2, 1.001, 30));
  assert.ok(r.jarakKm < 1, String(r.jarakKm));
});

test("jejak kosong: hanya posisi sekarang", () => {
  const r = ringkasGerak([], t(0, 0, 0));
  assert.equal(r.keadaan, "berhenti");
  assert.equal(r.sejak, null);
});

test("formatDurasi", () => {
  assert.equal(formatDurasi(12 * 60_000), "12 mnt");
  assert.equal(formatDurasi(65 * 60_000), "1 j 05 mnt");
  assert.equal(formatDurasi(27 * 3_600_000), "1 hr 3 j");
});
