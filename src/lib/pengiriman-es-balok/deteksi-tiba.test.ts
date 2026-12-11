import { test } from "node:test";
import assert from "node:assert/strict";
import { deteksiKunjungan, type TitikJejak } from "./deteksi-tiba";

const PIN = { lat: -7.87, lng: 111.46 };
const T0 = Date.parse("2026-12-11T00:00:00Z");
// 0.001° ≈ 111 m
const p = (menit: number, dLat: number, spd: number | null): TitikJejak => ({ lat: PIN.lat + dLat, lng: PIN.lng, t: T0 + menit * 60_000, spd });

test("berhenti 5 menit di mitra → tiba & pergi", () => {
  const j = [p(0, 0.02, 40), p(5, 0.001, 10), p(6, 0.0005, 0), p(9, 0.0005, 0), p(11, 0.0005, 0), p(12, 0.001, 20), p(15, 0.02, 40)];
  assert.deepEqual(deteksiKunjungan(j, PIN), { tiba: T0 + 6 * 60_000, pergi: T0 + 12 * 60_000 });
});

test("hanya lewat (tidak diam) → null", () => {
  const j = [p(0, 0.02, 40), p(1, 0.0005, 35), p(2, -0.0005, 38), p(3, -0.02, 40)];
  assert.equal(deteksiKunjungan(j, PIN), null);
});

test("diam di luar radius → null", () => {
  const j = [p(0, 0.005, 0), p(10, 0.005, 0)];
  assert.equal(deteksiKunjungan(j, PIN), null);
});

test("lewat dulu, kembali dan berhenti → kunjungan kedua", () => {
  const j = [p(0, 0.0005, 40), p(1, 0.01, 40), p(20, 0.0005, 0), p(25, 0.0005, 0), p(26, 0.01, 30)];
  assert.deepEqual(deteksiKunjungan(j, PIN), { tiba: T0 + 20 * 60_000, pergi: T0 + 25 * 60_000 });
});
