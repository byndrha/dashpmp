import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AKURASI_MAKS_M,
  HARI_BARU_DIPINDAH,
  HARI_TERVERIFIKASI,
  LABEL_STATUS_TITIK,
  LABEL_SUMBER_TITIK,
  RADIUS_TIBA_M,
  URUTAN_PERLU_DICEK,
  gpsCukupAkurat,
  jarakMeter,
  perluSlideDrop,
  statusTitikMitra,
} from "../titik-mitra";

const SEKARANG = new Date("2026-11-28T05:00:00Z");
const T = { lat: -7.86, lng: 111.46 };
const HARI_MS = 24 * 60 * 60 * 1000;
const hariLalu = (n: number) => new Date(SEKARANG.getTime() - n * HARI_MS).toISOString();

test("konstanta sesuai spesifikasi", () => {
  assert.equal(RADIUS_TIBA_M, 100);
  assert.equal(AKURASI_MAKS_M, 50);
  assert.equal(HARI_BARU_DIPINDAH, 14);
  assert.equal(HARI_TERVERIFIKASI, 60);
  assert.deepEqual(URUTAN_PERLU_DICEK, ["baru_dipindah", "belum_ada", "belum_terverifikasi"]);
  assert.equal(LABEL_SUMBER_TITIK.DRIVER_DROP, "Drop driver");
  assert.equal(LABEL_SUMBER_TITIK.CADANGAN, "Stok cadangan");
  assert.equal(typeof LABEL_STATUS_TITIK.terverifikasi, "string");
});

test("jarakMeter: 0,001 derajat lintang kira-kira 111 m", () => {
  const d = jarakMeter(T, { lat: T.lat + 0.001, lng: T.lng });
  assert.ok(Math.abs(d - 111) <= 1, `jarak ${d}`);
  assert.equal(jarakMeter(T, T), 0);
});

test("gpsCukupAkurat", () => {
  assert.equal(gpsCukupAkurat(50), true);
  assert.equal(gpsCukupAkurat(10), true);
  assert.equal(gpsCukupAkurat(50.1), false);
  assert.equal(gpsCukupAkurat(null), false);
  assert.equal(gpsCukupAkurat(undefined), false);
  assert.equal(gpsCukupAkurat(NaN), false);
  assert.equal(gpsCukupAkurat(Infinity), false);
  assert.equal(gpsCukupAkurat(0), true);
  assert.equal(gpsCukupAkurat(-1), false);
});

test("perluSlideDrop", () => {
  assert.equal(perluSlideDrop(null), true);
  assert.equal(perluSlideDrop(100), false);
  assert.equal(perluSlideDrop(0), false);
  assert.equal(perluSlideDrop(100.5), true);
});

test("status: titik null -> belum_ada", () => {
  assert.equal(statusTitikMitra({ titik: null, dipindahPada: null, verifikasi: [] }, SEKARANG), "belum_ada");
});

test("status: dipindah 3 hari lalu tanpa verifikasi -> baru_dipindah", () => {
  assert.equal(
    statusTitikMitra({ titik: T, dipindahPada: hariLalu(3), verifikasi: [] }, SEKARANG),
    "baru_dipindah",
  );
});

test("status: dipindah 20 hari lalu tanpa verifikasi -> belum_terverifikasi", () => {
  assert.equal(
    statusTitikMitra({ titik: T, dipindahPada: hariLalu(20), verifikasi: [] }, SEKARANG),
    "belum_terverifikasi",
  );
});

test("status: verifikasi 10 hari lalu di titik -> terverifikasi", () => {
  assert.equal(
    statusTitikMitra(
      { titik: T, dipindahPada: null, verifikasi: [{ pada: hariLalu(10), lat: T.lat, lng: T.lng }] },
      SEKARANG,
    ),
    "terverifikasi",
  );
});

test("status: verifikasi 61 hari lalu -> belum_terverifikasi", () => {
  assert.equal(
    statusTitikMitra(
      { titik: T, dipindahPada: null, verifikasi: [{ pada: hariLalu(61), lat: T.lat, lng: T.lng }] },
      SEKARANG,
    ),
    "belum_terverifikasi",
  );
});

test("status: verifikasi sebelum pindah tidak dihitung -> baru_dipindah", () => {
  assert.equal(
    statusTitikMitra(
      { titik: T, dipindahPada: hariLalu(2), verifikasi: [{ pada: hariLalu(5), lat: T.lat, lng: T.lng }] },
      SEKARANG,
    ),
    "baru_dipindah",
  );
});

test("status: verifikasi 500 m dari titik -> bukan terverifikasi", () => {
  const jauh = { lat: T.lat + 0.0045, lng: T.lng }; // ~500 m
  const s = statusTitikMitra(
    { titik: T, dipindahPada: null, verifikasi: [{ pada: hariLalu(1), ...jauh }] },
    SEKARANG,
  );
  assert.notEqual(s, "terverifikasi");
});
