import { test } from "node:test";
import assert from "node:assert/strict";
import { halamanPeranEsKristal } from "../halaman-peran";

const biasa = { isSuperAdmin: false, isSatpam: false, isDriver: false, isProduksi: false, roleId: 2 };

test("Produksi diarahkan ke produksi-app dari Beranda", () => {
  assert.equal(halamanPeranEsKristal({ ...biasa, isProduksi: true }, "/mkesindo"), "/mkesindo/produksi-app");
});

test("Produksi tetap boleh di produksi-app dan modul produksi", () => {
  assert.equal(halamanPeranEsKristal({ ...biasa, isProduksi: true }, "/mkesindo/produksi-app"), null);
  assert.equal(halamanPeranEsKristal({ ...biasa, isProduksi: true }, "/mkesindo/produksi"), null);
});

test("Satpam, Driver, Marketing ke aplikasinya masing-masing", () => {
  assert.equal(halamanPeranEsKristal({ ...biasa, isSatpam: true }, "/mkesindo"), "/mkesindo/satpam-app");
  assert.equal(halamanPeranEsKristal({ ...biasa, isDriver: true }, "/mkesindo/sales"), "/mkesindo/driver-app");
  assert.equal(halamanPeranEsKristal({ ...biasa, roleId: 1003 }, "/mkesindo"), "/mkesindo/pemasaran-app");
  assert.equal(halamanPeranEsKristal({ ...biasa, isDriver: true }, "/mkesindo/driver-app/riwayat"), null);
});

test("Super Administrator dan peran biasa tidak dialihkan", () => {
  assert.equal(halamanPeranEsKristal({ ...biasa, isSuperAdmin: true, isProduksi: true }, "/mkesindo"), null);
  assert.equal(halamanPeranEsKristal(biasa, "/mkesindo"), null);
});
