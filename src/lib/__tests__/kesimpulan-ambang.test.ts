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
