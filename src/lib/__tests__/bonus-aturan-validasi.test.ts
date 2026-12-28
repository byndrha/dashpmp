import { test } from "node:test";
import assert from "node:assert/strict";
import type { AturanBonus } from "../bonus-otomatis";
import { periksaAturanBonus } from "../bonus-aturan-validasi";

const reguler: AturanBonus = {
  kunci: "BP001", kategori: "AGEN", skema: "REGULER",
  minKelipatan: 180, bonusPerKel: 5, tpiters: null, label: "Mitra Uji",
};
const berjenjang: AturanBonus = {
  ...reguler, skema: "BERJENJANG", minKelipatan: null, bonusPerKel: null,
  tpiters: [
    { batasBawah: 100, bonus: 5, perKelipatan: true },
    { batasBawah: 50, bonus: 2 },
  ],
};

const gagal = (input: AturanBonus) => assert.ok("galat" in periksaAturanBonus(input));
const bersih = (input: AturanBonus) => {
  const hasil = periksaAturanBonus(input);
  assert.ok("aturan" in hasil, "galat" in hasil ? hasil.galat : "");
  return hasil.aturan;
};

test("REGULER sah: tier dibuang, label dan kunci dirapikan", () => {
  const a = bersih({ ...reguler, kunci: " BP001 ", label: "  ", tpiters: berjenjang.tpiters });
  assert.equal(a.kunci, "BP001");
  assert.equal(a.label, null);
  assert.equal(a.tpiters, null);
});

test("plat Complimentary dibakukan huruf besar dan spasi tunggal", () => {
  assert.equal(bersih({ ...reguler, kategori: "COMPLIMENTARY", kunci: " ae  1234 xx " }).kunci, "AE 1234 XX");
});

test("BERJENJANG sah: tier diurutkan naik, parameter reguler dibuang", () => {
  const a = bersih({ ...berjenjang, minKelipatan: 10, bonusPerKel: 1 });
  assert.deepEqual(a.tpiters?.map((t) => t.batasBawah), [50, 100]);
  assert.equal(a.minKelipatan, null);
  assert.equal(a.bonusPerKel, null);
});

test("menolak kunci kosong/terlalu panjang dan kategori/skema asing", () => {
  gagal({ ...reguler, kunci: "  " });
  gagal({ ...reguler, kunci: "x".repeat(65) });
  gagal({ ...reguler, kategori: "LAIN" as AturanBonus["kategori"] });
  gagal({ ...reguler, skema: "LAIN" as AturanBonus["skema"] });
});

test("REGULER menolak angka kosong, nol, atau pecahan", () => {
  gagal({ ...reguler, minKelipatan: null });
  gagal({ ...reguler, minKelipatan: 0 });
  gagal({ ...reguler, bonusPerKel: 0 });
  gagal({ ...reguler, bonusPerKel: 1.5 });
});

test("BERJENJANG menolak tier kosong, ganda, atau tidak sah", () => {
  gagal({ ...berjenjang, tpiters: [] });
  gagal({ ...berjenjang, tpiters: null });
  gagal({ ...berjenjang, tpiters: [{ batasBawah: 0, bonus: 1 }] });
  gagal({ ...berjenjang, tpiters: [{ batasBawah: 50, bonus: -1 }] });
  gagal({ ...berjenjang, tpiters: [{ batasBawah: 50, bonus: 1 }, { batasBawah: 50, bonus: 2 }] });
});

test("tier per kelipatan harus yang tertinggi (tier di atasnya tidak pernah terpakai)", () => {
  gagal({
    ...berjenjang,
    tpiters: [
      { batasBawah: 50, bonus: 2, perKelipatan: true },
      { batasBawah: 100, bonus: 5 },
    ],
  });
});
