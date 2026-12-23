import { test } from "node:test";
import assert from "node:assert/strict";
import { pemilikPadaTanggal, pemilikDalamRentang } from "../alih-mitra";

const t = (iso: string) => new Date(`${iso}T00:00:00Z`);
const alih = { ownerAkunId: "67", pemilikLama: [{ akunId: "16", sampai: t("2026-12-23") }] };

test("sebelum tanggal alih milik lama, mulai tanggal alih milik baru", () => {
  assert.equal(pemilikPadaTanggal(alih, t("2026-07-01")), "16");
  assert.equal(pemilikPadaTanggal(alih, t("2026-12-22")), "16");
  assert.equal(pemilikPadaTanggal(alih, t("2026-12-23")), "67");
});

test("tanpa riwayat selalu pemilik sekarang", () => {
  assert.equal(pemilikPadaTanggal({ ownerAkunId: "15" }, t("2026-07-01")), "15");
  assert.deepEqual(pemilikDalamRentang({ ownerAkunId: "15" }, t("2026-12-01"), t("2027-01-01")), [{ akunId: "15", hari: 31 }]);
});

test("bulan alih terbagi per hari, Januari hanya pemilik baru", () => {
  assert.deepEqual(pemilikDalamRentang(alih, t("2026-12-01"), t("2027-01-01")), [
    { akunId: "16", hari: 22 },
    { akunId: "67", hari: 9 },
  ]);
  assert.deepEqual(pemilikDalamRentang(alih, t("2026-11-01"), t("2026-12-01")), [{ akunId: "16", hari: 30 }]);
  assert.deepEqual(pemilikDalamRentang(alih, t("2027-01-01"), t("2027-02-01")), [{ akunId: "67", hari: 31 }]);
});

test("dua kali alih", () => {
  const k = { ownerAkunId: "3", pemilikLama: [{ akunId: "1", sampai: t("2026-12-10") }, { akunId: "2", sampai: t("2026-12-20") }] };
  assert.equal(pemilikPadaTanggal(k, t("2026-12-15")), "2");
  assert.deepEqual(pemilikDalamRentang(k, t("2026-12-01"), t("2027-01-01")).map((p) => p.hari), [9, 10, 12]);
});
