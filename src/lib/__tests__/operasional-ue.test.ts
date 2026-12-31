import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { hitungWBPLWBP, rekapUE } from "../queries/operasional-ue";

describe("hitungWBPLWBP", () => {
  test("17:00 masuk WBP", () => {
    assert.equal(hitungWBPLWBP("17:00"), "WBP");
  });
  test("16:59 masuk LWBP", () => {
    assert.equal(hitungWBPLWBP("16:59"), "LWBP");
  });
  test("22:00 masuk WBP", () => {
    assert.equal(hitungWBPLWBP("22:00"), "WBP");
  });
  test("22:01 masuk LWBP", () => {
    assert.equal(hitungWBPLWBP("22:01"), "LWBP");
  });
  test("07:00 masuk LWBP", () => {
    assert.equal(hitungWBPLWBP("07:00"), "LWBP");
  });
});

describe("rekapUE", () => {
  const mesin = [
    { mesinId: 1, nama: "A", kapasitas: 2000 },
    { mesinId: 2, nama: "B", kapasitas: 3000 },
  ];

  test("memisah WBP/LWBP, 5KG dihitung setengah, mesin tanpa produksi tetap masuk benchmark", () => {
    const hasil = rekapUE(mesin, [
      { MesinID: 1, JamPanen: "17:00", KualitasID: 11, Varian: "10kg", Qty10KG: 300 },
      { MesinID: 1, JamPanen: "08:00", KualitasID: null, Varian: "5kg", Qty10KG: 101 },
      { MesinID: 1, JamPanen: null, KualitasID: 12, Varian: "10kg", Qty10KG: 100 },
    ]);

    assert.deepEqual(hasil.perMesin, [
      { mesinId: 1, nama: "A", kapasitas: 2000, produksiWBP: 300, produksiLWBP: 150.5, total: 450.5, ue: 22.525 },
      { mesinId: 2, nama: "B", kapasitas: 3000, produksiWBP: 0, produksiLWBP: 0, total: 0, ue: 0 },
    ]);
    assert.equal(hasil.totalWBP, 300);
    assert.equal(hasil.totalLWBP, 150.5);
    assert.equal(hasil.totalProduksi, 450.5);
    assert.equal(hasil.benchmark, 5000);
    assert.equal(hasil.ueKeseluruhan, 9.01);
  });

  test("stok awal (JamPanen dan KualitasID sama-sama NULL) bukan produksi", () => {
    const hasil = rekapUE(mesin, [
      { MesinID: 1, JamPanen: null, KualitasID: null, Varian: "10kg", Qty10KG: 500 },
    ]);
    assert.equal(hasil.perMesin[0].total, 0);
    assert.equal(hasil.totalLWBP, 0);
    assert.equal(hasil.totalProduksi, 0);
  });

  test("kapasitas nol tidak menghasilkan NaN/Infinity", () => {
    const hasil = rekapUE([{ mesinId: 1, nama: "A", kapasitas: 0 }], [
      { MesinID: 1, JamPanen: "08:00", KualitasID: 13, Varian: "10kg", Qty10KG: 10 },
    ]);
    assert.equal(hasil.perMesin[0].ue, 0);
    assert.equal(hasil.ueKeseluruhan, 0);
  });
});
