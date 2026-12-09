import { test } from "node:test";
import assert from "node:assert/strict";
import { AMBANG_BAWAAN as A } from "../kesimpulan/ambang";
import {
  kelompokMitra,
  jarakKeJalur,
  pilihMitraSekitar,
  pilihCalonMitra,
  tautanGoogleMaps,
  type MitraKandidat,
  type TempatOverture,
} from "../kesimpulan/penjualan";

const T = "2026-12-09";

test("telat_pesan: tiap 3 hari, terakhir 8 hari lalu", () => {
  const r = kelompokMitra(["2026-12-01", "2026-11-28", "2026-11-25", "2026-11-22"], T, A);
  assert.equal(r.kelompok, "telat_pesan");
  assert.equal(r.intervalHari, 3);
  assert.equal(r.hariSejakPesan, 8);
});
test("belum_jadwal: terakhir 2 hari lalu", () => {
  const r = kelompokMitra(["2026-12-07", "2026-12-04", "2026-12-01"], T, A);
  assert.equal(r.kelompok, "belum_jadwal");
});
test("2 pesanan saja tidak bisa telat_pesan; 40 hari = tidur", () => {
  assert.equal(kelompokMitra(["2026-11-29", "2026-11-20"], T, A).kelompok, "belum_jadwal");
  const r = kelompokMitra(["2026-10-30", "2026-10-20"], T, A);
  assert.equal(r.kelompok, "tidur");
  assert.equal(r.intervalHari, null);
});
test("tanpa pesanan: belum_pernah; duplikat hari dihitung sekali", () => {
  const r = kelompokMitra([], T, A);
  assert.equal(r.kelompok, "belum_pernah");
  assert.equal(r.hariSejakPesan, null);
  const d = kelompokMitra(["2026-12-07", "2026-12-07", "2026-12-07"], T, A);
  assert.equal(d.intervalHari, null);
});
test("pesanan pada/setelah tanggal diabaikan", () => {
  assert.equal(kelompokMitra(["2026-12-09"], T, A).kelompok, "belum_pernah");
});

const jalur = [
  { lat: -7.86, lng: 111.4 },
  { lat: -7.86, lng: 111.5 },
];
const geser = (m: number) => -7.86 + m / 111195; // meter ke arah selatan/utara
const mk = (bpId: string, m: number, tgl: string[]): MitraKandidat => ({
  bpId, nama: bpId, marketing: null, lat: geser(m), lng: 111.45, tanggalPesanan: tgl, rataKantong: null,
});

test("jarakKeJalur: jarak + waktu titik terdekat", () => {
  const r = jarakKeJalur({ lat: geser(500), lng: 111.49 }, jalur, [10, 20]);
  assert.ok(Math.abs(r.m - 500) < 5);
  assert.equal(r.waktu, 20);
  assert.equal(jarakKeJalur({ lat: -7.86, lng: 111.4 }, jalur).waktu, null);
  assert.equal(jarakKeJalur({ lat: -7.86, lng: 111.4 }, []).m, Infinity);
});

test("pilihMitraSekitar: koridor + urutan prioritas", () => {
  const hasil = pilihMitraSekitar(
    [
      mk("jadwal", 100, ["2026-12-07", "2026-12-04", "2026-12-01"]),
      mk("pernah", 200, []),
      mk("tidur", 300, ["2026-10-30"]),
      mk("telat", 800, ["2026-12-01", "2026-11-28", "2026-11-25"]),
      mk("masuk900", 900, []),
      mk("luar", 1100, []),
    ],
    jalur, [1, 2], T, A,
  );
  assert.deepEqual(hasil.map((h) => h.bpId), ["telat", "tidur", "pernah", "masuk900", "jadwal"]);
  assert.ok(!hasil.some((h) => h.bpId === "luar"));
});

const tp = (id: string, m: number, o: Partial<TempatOverture> = {}): TempatOverture => ({
  id, nama: id, kategori: "restaurant", confidence: 0.9, lat: geser(m), lng: 111.45, alamat: null, ...o,
});
test("pilihCalonMitra: confidence, kategori, jarak pin", () => {
  const pin = [{ lat: geser(500), lng: 111.45 }];
  const r = pilihCalonMitra(
    [
      tp("lowconf", 300, { confidence: 0.4 }),
      tp("sekolah", 300, { kategori: "school" }),
      tp("dekatpin", 550),
      tp("ok200", 700),
      tp("jauh", 1200),
    ],
    pin, jalur, A,
  );
  assert.deepEqual(r.map((x) => x.id), ["ok200"]);
});
test("pilihCalonMitra: urut jarak lalu confidence desc", () => {
  const r = pilihCalonMitra([tp("b", 400, { confidence: 0.6 }), tp("a", 400, { confidence: 0.9 }), tp("c", 100)], [], jalur, A);
  assert.deepEqual(r.map((x) => x.id), ["c", "a", "b"]);
});

test("tautanGoogleMaps", () => {
  assert.equal(tautanGoogleMaps(-7.86, 111.46), "https://www.google.com/maps/search/?api=1&query=-7.86,111.46");
});
