import { test } from "node:test";
import assert from "node:assert/strict";
import { periksaAkunDriver } from "../driver-api/periksa-akun";
import type { AkunAuthRow } from "../queries/akun";

const SEKARANG = new Date("2026-12-07T08:00:00Z");
const HOLDING = ["pmp"];

function akun(ubah: Partial<AkunAuthRow> = {}): AkunAuthRow {
  return {
    id: 7, username: "budi", passwordHash: "x", nama: "Budi", peranId: 3, perusahaanId: 1,
    perusahaanKode: "mkesindo", holdingKode: "pmp", isSuperAdmin: false, isSatpam: false,
    isDriver: true, isProduksi: false, isOperasional: false, bolehGenerateKodeAmbilAlih: false,
    canAksesInventaris: false, salesmanId: "SLS-01", isActive: true, failedLoginCount: 0,
    lockedUntil: null, ...ubah,
  };
}

const UTAMA = { ok: true, salesmanId: "SLS-01", accountScope: "mkesindo" };
const SALAH = { ok: false, kode: "KREDENSIAL_SALAH", pesan: "Nama pengguna atau kata sandi salah." };

test("akun tidak ada atau nonaktif atau kata sandi salah", () => {
  assert.deepEqual(periksaAkunDriver(null, false, SEKARANG, HOLDING), SALAH);
  assert.deepEqual(periksaAkunDriver(akun({ isActive: false }), true, SEKARANG, HOLDING), SALAH);
  assert.deepEqual(periksaAkunDriver(akun(), false, SEKARANG, HOLDING), SALAH);
});

test("akun terkunci sampai nanti", () => {
  const r = periksaAkunDriver(akun({ lockedUntil: new Date("2026-12-07T08:10:00Z") }), true, SEKARANG, HOLDING);
  assert.deepEqual(r, { ok: false, kode: "AKUN_TERKUNCI", pesan: "Akun terkunci sementara. Coba lagi nanti." });
});

test("kunci yang sudah lewat tidak menghalangi", () => {
  const r = periksaAkunDriver(akun({ lockedUntil: new Date("2026-12-07T07:00:00Z") }), true, SEKARANG, HOLDING);
  assert.deepEqual(r, UTAMA);
});

test("holding di luar deployment", () => {
  assert.deepEqual(periksaAkunDriver(akun({ holdingKode: "demo" }), true, SEKARANG, HOLDING), SALAH);
  assert.deepEqual(periksaAkunDriver(akun({ holdingKode: null }), true, SEKARANG, HOLDING), UTAMA);
});

test("akun bukan driver", () => {
  const r = periksaAkunDriver(akun({ isDriver: false }), true, SEKARANG, HOLDING);
  assert.deepEqual(r, { ok: false, kode: "BUKAN_DRIVER", pesan: "Akun ini bukan akun driver." });
});

test("driver tanpa salesmanId", () => {
  const r = periksaAkunDriver(akun({ salesmanId: null }), true, SEKARANG, HOLDING);
  assert.deepEqual(r, { ok: false, kode: "BELUM_DITAUTKAN", pesan: "Akun ini belum ditautkan ke data Driver, hubungi Admin." });
});

test("driver lengkap", () => {
  assert.deepEqual(periksaAkunDriver(akun(), true, SEKARANG, HOLDING), UTAMA);
});

const TAMBAHAN = [
  { salesmanId: "SLS-77", accountScope: "pmputra" },
  { salesmanId: "SLS-88", accountScope: "pmpakis" },
];

test("driver hanya di peran tambahan: pakai pasangan tambahan pertama", () => {
  const r = periksaAkunDriver(akun({ isDriver: false, salesmanId: null }), true, SEKARANG, HOLDING, TAMBAHAN);
  assert.deepEqual(r, { ok: true, salesmanId: "SLS-77", accountScope: "pmputra" });
});

test("driver utama didahulukan atas tambahan", () => {
  assert.deepEqual(periksaAkunDriver(akun(), true, SEKARANG, HOLDING, TAMBAHAN), UTAMA);
});

test("driver utama tanpa salesman jatuh ke tambahan; semua tanpa salesman = belum ditautkan", () => {
  const r = periksaAkunDriver(akun({ salesmanId: null }), true, SEKARANG, HOLDING, TAMBAHAN);
  assert.deepEqual(r, { ok: true, salesmanId: "SLS-77", accountScope: "pmputra" });
  const t = periksaAkunDriver(akun({ salesmanId: null }), true, SEKARANG, HOLDING, []);
  assert.equal(t.ok === false && t.kode, "BELUM_DITAUTKAN");
});
