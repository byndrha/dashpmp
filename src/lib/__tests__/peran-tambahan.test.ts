import { test } from "node:test";
import assert from "node:assert/strict";
import { validasiPeranTambahan, type PeranRingkas } from "../peran-tambahan";

const peranList: PeranRingkas[] = [
  { id: 1, perusahaanId: 10, isDriver: false, isSuperAdmin: false }, // Staff PT10
  { id: 2, perusahaanId: 10, isDriver: true, isSuperAdmin: false }, // Supir PT10
  { id: 3, perusahaanId: 20, isDriver: false, isSuperAdmin: false }, // Staff PT20
  { id: 4, perusahaanId: 20, isDriver: false, isSuperAdmin: true }, // SuperAdmin PT20
  { id: 5, perusahaanId: 30, isDriver: false, isSuperAdmin: false }, // PT30 luar holding
];
const holding = new Set([10, 20]);
const utama = { perusahaanId: 10, peranId: 1 };

test("daftar kosong -> null", () => {
  assert.equal(validasiPeranTambahan(utama, [], peranList, holding), null);
});

test("utama tanpa PT + daftar tak kosong -> galat", () => {
  const r = validasiPeranTambahan({ perusahaanId: null, peranId: null }, [{ perusahaanId: 20, peranId: 3, salesmanId: null }], peranList, holding);
  assert.ok(r);
});

test("peranId sama dengan peran utama -> galat", () => {
  assert.ok(validasiPeranTambahan(utama, [{ perusahaanId: 10, peranId: 1, salesmanId: null }], peranList, holding));
});

test("peranId duplikat -> galat", () => {
  const d = { perusahaanId: 20, peranId: 3, salesmanId: null };
  assert.ok(validasiPeranTambahan(utama, [d, { ...d }], peranList, holding));
});

test("peran bukan milik perusahaanId -> galat", () => {
  assert.ok(validasiPeranTambahan(utama, [{ perusahaanId: 10, peranId: 3, salesmanId: null }], peranList, holding));
});

test("peranId tak dikenal -> galat", () => {
  assert.ok(validasiPeranTambahan(utama, [{ perusahaanId: 10, peranId: 99, salesmanId: null }], peranList, holding));
});

test("PT di luar holding -> galat", () => {
  assert.ok(validasiPeranTambahan(utama, [{ perusahaanId: 30, peranId: 5, salesmanId: null }], peranList, holding));
});

test("peran driver tanpa salesmanId -> galat", () => {
  assert.ok(validasiPeranTambahan(utama, [{ perusahaanId: 10, peranId: 2, salesmanId: null }], peranList, holding));
});

test("peran non-driver dengan salesmanId -> galat", () => {
  assert.ok(validasiPeranTambahan(utama, [{ perusahaanId: 20, peranId: 3, salesmanId: "S1" }], peranList, holding));
});

test("peran Super Administrator -> galat", () => {
  assert.ok(validasiPeranTambahan(utama, [{ perusahaanId: 20, peranId: 4, salesmanId: null }], peranList, holding));
});

test("Staff + Supir di PT yang sama dengan PT utama -> null", () => {
  assert.equal(validasiPeranTambahan(utama, [{ perusahaanId: 10, peranId: 2, salesmanId: "S1" }], peranList, holding), null);
});

test("pasangan sah lintas PT -> null", () => {
  assert.equal(validasiPeranTambahan(utama, [{ perusahaanId: 20, peranId: 3, salesmanId: null }], peranList, holding), null);
});
