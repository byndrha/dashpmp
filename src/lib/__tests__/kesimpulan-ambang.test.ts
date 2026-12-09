import { test } from "node:test";
import assert from "node:assert/strict";
import { AMBANG_BAWAAN, gabungAmbang, tingkatTiga } from "../kesimpulan/ambang";

test("gabungAmbang(null) = bawaan", () => {
  assert.deepEqual(gabungAmbang(null), AMBANG_BAWAAN);
});

test("angka tunggal valid dipakai, kunci lain bawaan", () => {
  const h = gabungAmbang({ ngebutKmj: 80 });
  assert.equal(h.ngebutKmj, 80);
  assert.deepEqual({ ...h, ngebutKmj: 70 }, AMBANG_BAWAAN);
});

test("angka negatif / bukan angka ditolak", () => {
  assert.equal(gabungAmbang({ ngebutKmj: -1 }).ngebutKmj, 70);
  assert.equal(gabungAmbang({ ngebutKmj: "80" }).ngebutKmj, 70);
  assert.equal(gabungAmbang({ ngebutKmj: NaN }).ngebutKmj, 70);
});

test("AmbangTiga tidak valid jatuh ke bawaan", () => {
  const bawaan = { baikMaks: 15, perhatianMaks: 45 };
  assert.deepEqual(
    gabungAmbang({ berangkatTelatMnt: { baikMaks: 50, perhatianMaks: 20 } }).berangkatTelatMnt,
    bawaan
  );
  assert.deepEqual(gabungAmbang({ berangkatTelatMnt: { baikMaks: 10 } }).berangkatTelatMnt, bawaan);
  assert.deepEqual(
    gabungAmbang({ berangkatTelatMnt: { baikMaks: 10, perhatianMaks: 20 } }).berangkatTelatMnt,
    { baikMaks: 10, perhatianMaks: 20 }
  );
});

test("tingkatTiga", () => {
  const a = { baikMaks: 15, perhatianMaks: 45 };
  assert.equal(tingkatTiga(15, a), "baik");
  assert.equal(tingkatTiga(16, a), "perhatian");
  assert.equal(tingkatTiga(45, a), "perhatian");
  assert.equal(tingkatTiga(46, a), "masalah");
});

test("gabungAmbang: hasil salinan, AMBANG_BAWAAN tidak ikut berubah", () => {
  const h = gabungAmbang(null);
  assert.notEqual(h.berangkatTelatMnt, AMBANG_BAWAAN.berangkatTelatMnt);
  h.berangkatTelatMnt.baikMaks = 999;
  h.ngebutKmj = 1;
  assert.equal(AMBANG_BAWAAN.berangkatTelatMnt.baikMaks, 15);
  assert.equal(AMBANG_BAWAAN.ngebutKmj, 70);
  assert.equal(gabungAmbang(null).berangkatTelatMnt.baikMaks, 15);
});

test("gabungAmbang: kewajaran lintas kolom & nilai tak hingga", () => {
  assert.equal(gabungAmbang({ ngebutKmj: Infinity }).ngebutKmj, 70);
  assert.equal(gabungAmbang({ calonConfidenceMin: 1.5 }).calonConfidenceMin, 0.5);
  assert.equal(gabungAmbang({ calonConfidenceMin: 1 }).calonConfidenceMin, 1);
  assert.equal(gabungAmbang({ ngebutKmj: 0 }).ngebutKmj, 70);
  // masalah < batas ngebut → masalah kembali bawaan (90)
  const a = gabungAmbang({ ngebutKmj: 80, ngebutMasalahKmj: 75 });
  assert.equal(a.ngebutKmj, 80);
  assert.equal(a.ngebutMasalahKmj, 90);
  // batas ngebut 95 > bawaan masalah 90 → keduanya bawaan
  const b = gabungAmbang({ ngebutKmj: 95, ngebutMasalahKmj: 50 });
  assert.equal(b.ngebutKmj, 70);
  assert.equal(b.ngebutMasalahKmj, 90);
  assert.deepEqual(gabungAmbang([1, 2]), AMBANG_BAWAAN);
});
