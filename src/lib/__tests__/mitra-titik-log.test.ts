import { test } from "node:test";
import assert from "node:assert/strict";
import { jarakLogM, perluCatat } from "../titik-mitra";

const A = { lat: -7.9666, lng: 112.6326 };
// ±0,5 m ke utara (1° lintang ≈ 111.195 m).
const A_05M = { lat: A.lat + 0.5 / 111_195, lng: A.lng };
// ±50 m ke utara.
const A_50M = { lat: A.lat + 50 / 111_195, lng: A.lng };

test("perluCatat: null → null tidak dicatat", () => {
  assert.equal(perluCatat(null, null), false);
});

test("perluCatat: belum ada titik → titik baru dicatat", () => {
  assert.equal(perluCatat(null, A), true);
});

test("perluCatat: titik dihapus dicatat", () => {
  assert.equal(perluCatat(A, null), true);
});

test("perluCatat: geser 0,5 m tidak dicatat", () => {
  assert.equal(perluCatat(A, A_05M), false);
});

test("perluCatat: geser 50 m dicatat", () => {
  assert.equal(perluCatat(A, A_50M), true);
});

test("perluCatat: titik sama persis tidak dicatat", () => {
  assert.equal(perluCatat(A, { ...A }), false);
});

test("jarakLogM: dibulatkan ke meter, null bila salah satu tidak ada", () => {
  assert.equal(jarakLogM(A, A_50M), 50);
  assert.equal(jarakLogM(null, A), null);
  assert.equal(jarakLogM(A, null), null);
});
