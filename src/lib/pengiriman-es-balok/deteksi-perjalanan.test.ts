import { test } from "node:test";
import assert from "node:assert/strict";
import { deteksiPerjalanan } from "./deteksi-perjalanan";
import type { TitikJejak } from "./deteksi-tiba";

const PABRIK = { lat: -7.847, lng: 111.475 };
const T0 = Date.parse("2026-12-11T00:00:00+07:00");
// 0.01° ≈ 1,1 km
const p = (menit: number, dLat: number, spd: number | null): TitikJejak => ({ lat: PABRIK.lat + dLat, lng: PABRIK.lng, t: T0 + menit * 60_000, spd });

test("dua perjalanan dengan berhenti bongkar", () => {
  const j = [
    p(0, 0, 0), p(180, 0, 0),
    p(190, 0.02, 40), p(220, 0.1, 0), p(230, 0.1, 0), p(240, 0.15, 40), p(300, 0.02, 40),
    p(310, 0, 0), p(600, 0, 0),
    p(610, 0.05, 40), p(700, 0.05, 30),
  ];
  const r = deteksiPerjalanan(j, PABRIK);
  assert.equal(r.length, 2);
  assert.equal(r[0].keluar, T0 + 190 * 60_000);
  assert.equal(r[0].kembali, T0 + 310 * 60_000);
  assert.equal(r[0].berhenti.length, 1);
  assert.equal(r[0].berhenti[0].mulai, T0 + 220 * 60_000);
  assert.equal(r[1].kembali, null);
  assert.equal(r[0].keluarSebelumAwal, false);
});

test("keluar sebentar < 20 menit diabaikan", () => {
  const j = [p(0, 0, 0), p(10, 0.01, 30), p(20, 0, 0), p(60, 0, 0)];
  assert.equal(deteksiPerjalanan(j, PABRIK).length, 0);
});

test("sudah di luar pabrik saat jejak dimulai", () => {
  const j = [p(0, 0.1, 40), p(60, 0.05, 40), p(90, 0, 0)];
  const r = deteksiPerjalanan(j, PABRIK);
  assert.equal(r.length, 1);
  assert.equal(r[0].keluarSebelumAwal, true);
});
