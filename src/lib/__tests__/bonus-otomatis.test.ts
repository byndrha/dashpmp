import { test } from "node:test";
import assert from "node:assert/strict";
import { hitungBonus, parseTierJSON, type AturanBonus } from "../bonus-otomatis";

// Helper
const reguler = (minKelipatan: number, bonusPerKel: number): AturanBonus => ({
  kunci: "BP001", kategori: "AGEN", skema: "REGULER",
  minKelipatan, bonusPerKel, tpiters: null, label: "Test",
});

const berjenjang = (tpiters: AturanBonus["tpiters"]): AturanBonus => ({
  kunci: "BP002", kategori: "AGEN", skema: "BERJENJANG",
  minKelipatan: null, bonusPerKel: null, tpiters, label: "Test",
});

// Data Excel: eko/erwin
const tierExcel = [
  { batasBawah: 50, bonus: 2 },
  { batasBawah: 80, bonus: 3 },
  { batasBawah: 100, bonus: 5, perKelipatan: true },
];

// --- Reguler ---
test("reguler: 180 qty, kelipatan 180, bonus 5 → 5", () => {
  assert.equal(hitungBonus(180, reguler(180, 5)), 5);
});
test("reguler: 360 qty → 10", () => {
  assert.equal(hitungBonus(360, reguler(180, 5)), 10);
});
test("reguler: 179 qty → 0", () => {
  assert.equal(hitungBonus(179, reguler(180, 5)), 0);
});
test("reguler: 200 qty, kelipatan 100, bonus 3 → 6", () => {
  assert.equal(hitungBonus(200, reguler(100, 3)), 6);
});

// --- Berjenjang ---
test("berjenjang: 49 qty → 0", () => {
  assert.equal(hitungBonus(49, berjenjang(tierExcel)), 0);
});
test("berjenjang: 55 qty → 2", () => {
  assert.equal(hitungBonus(55, berjenjang(tierExcel)), 2);
});
test("berjenjang: 85 qty → 3", () => {
  assert.equal(hitungBonus(85, berjenjang(tierExcel)), 3);
});
test("berjenjang: 100 qty → 5", () => {
  assert.equal(hitungBonus(100, berjenjang(tierExcel)), 5);
});
test("berjenjang: 155 qty → 7 (1×5 + sisa 55≥50 → +2)", () => {
  assert.equal(hitungBonus(155, berjenjang(tierExcel)), 7);
});
test("berjenjang: 280 qty → 13 (2×5 + sisa 80≥80 → +3)", () => {
  assert.equal(hitungBonus(280, berjenjang(tierExcel)), 13);
});
test("berjenjang: tanpa tier perKelipatan → hanya tier tertinggi yang terpenuhi", () => {
  const tanpaKelipatan = berjenjang([
    { batasBawah: 50, bonus: 2 },
    { batasBawah: 80, bonus: 3 },
  ]);
  assert.equal(hitungBonus(280, tanpaKelipatan), 3);
});
test("berjenjang: urutan tier masukan tidak berpengaruh dan tidak diubah", () => {
  const acak = [tierExcel[1], tierExcel[2], tierExcel[0]];
  const salinan = [...acak];
  assert.equal(hitungBonus(155, berjenjang(acak)), 7);
  assert.deepEqual(acak, salinan);
});

// --- Edge cases (Review Focus) ---
test("aturan null (mitra tanpa aturan / TakeAway tanpa plat) → 0", () => {
  assert.equal(hitungBonus(100, null), 0);
});
test("qty 0 → 0", () => {
  assert.equal(hitungBonus(0, reguler(180, 5)), 0);
});
test("qty negatif → 0", () => {
  assert.equal(hitungBonus(-10, reguler(180, 5)), 0);
});
test("reguler: kelipatan 0 → 0 (bukan Infinity)", () => {
  assert.equal(hitungBonus(100, reguler(0, 5)), 0);
});
test("reguler: kelipatan/bonus null → 0", () => {
  assert.equal(hitungBonus(100, { ...reguler(100, 5), minKelipatan: null }), 0);
  assert.equal(hitungBonus(100, { ...reguler(100, 5), bonusPerKel: null }), 0);
});
test("berjenjang: TierJSON null → 0", () => {
  assert.equal(hitungBonus(100, berjenjang(null)), 0);
});
test("berjenjang: TierJSON empty array → 0", () => {
  assert.equal(hitungBonus(100, berjenjang([])), 0);
});

// --- parseTierJSON ---
test("parseTierJSON: valid JSON", () => {
  const result = parseTierJSON('[{"batasBawah":50,"bonus":2}]');
  assert.deepEqual(result, [{ batasBawah: 50, bonus: 2 }]);
});
test("parseTierJSON: null → []", () => {
  assert.deepEqual(parseTierJSON(null), []);
});
test("parseTierJSON: malformed → []", () => {
  assert.deepEqual(parseTierJSON("{bad"), []);
});
test("parseTierJSON: JSON valid tapi bentuknya salah → []", () => {
  for (const json of [
    "{}",
    "null",
    "[null]",
    '[{"batasBawah":0,"bonus":2}]',
    '[{"batasBawah":"50","bonus":2}]',
    '[{"batasBawah":50}]',
    '[{"batasBawah":50,"bonus":2},{"bonus":3}]',
  ]) {
    assert.deepEqual(parseTierJSON(json), [], json);
  }
});
