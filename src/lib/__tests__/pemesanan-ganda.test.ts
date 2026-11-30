import { test } from "node:test";
import assert from "node:assert/strict";
import {
  kelompokGanda,
  kunciGanda,
  rencanaGabung,
  type SoUntukGanda,
} from "../pemesanan-ganda";

const so = (
  salesOrderId: string,
  bp = "BP1",
  tanggal = "2026-11-30",
  lain: Partial<SoUntukGanda> = {},
): SoUntukGanda => ({
  salesOrderId,
  businessPartnerId: bp,
  tanggalOperasional: tanggal,
  berjalan: false,
  punyaDO: false,
  ...lain,
});

test("kunciGanda menggabungkan mitra dan tanggal", () => {
  assert.equal(kunciGanda("BP1", "2026-11-30"), "BP1|2026-11-30");
});

test("2 SO mitra sama tanggal sama → 1 kelompok", () => {
  const hasil = kelompokGanda([so("A"), so("B")], new Map());
  assert.equal(hasil.size, 1);
  assert.deepEqual(hasil.get("BP1|2026-11-30"), ["A", "B"]);
});

test("tanggal berbeda → tidak ganda", () => {
  const hasil = kelompokGanda([so("A"), so("B", "BP1", "2026-12-01")], new Map());
  assert.equal(hasil.size, 0);
});

test("mitra berbeda → tidak ganda", () => {
  const hasil = kelompokGanda([so("A"), so("B", "BP2")], new Map());
  assert.equal(hasil.size, 0);
});

test("1 SO → tidak ganda", () => {
  assert.equal(kelompokGanda([so("A")], new Map()).size, 0);
});

test("diabaikan [A,B] lalu ada C → muncul lagi berisi A,B,C", () => {
  const diabaikan = new Map([["BP1|2026-11-30", ["A", "B"]]]);
  const hasil = kelompokGanda([so("A"), so("B"), so("C")], diabaikan);
  assert.deepEqual(hasil.get("BP1|2026-11-30"), ["A", "B", "C"]);
});

test("diabaikan [A,B] tanpa SO baru → tidak muncul", () => {
  const diabaikan = new Map([["BP1|2026-11-30", ["A", "B"]]]);
  assert.equal(kelompokGanda([so("A"), so("B")], diabaikan).size, 0);
});

test("diabaikan untuk kunci lain tidak menyembunyikan kelompok", () => {
  const diabaikan = new Map([["BP1|2026-12-01", ["A", "B"]]]);
  assert.equal(kelompokGanda([so("A"), so("B")], diabaikan).size, 1);
});

test("rencanaGabung: tujuan bebas bila tak ada yang berjalan", () => {
  const hasil = rencanaGabung([so("A"), so("B"), so("C")], "B");
  assert.deepEqual(hasil, { ok: true, dihapus: ["A", "C"] });
});

test("rencanaGabung: tujuan bukan anggota → gagal", () => {
  const hasil = rencanaGabung([so("A"), so("B")], "X");
  assert.equal(hasil.ok, false);
});

test("rencanaGabung: tujuan wajib yang berjalan", () => {
  const kelompok = [so("A", "BP1", "2026-11-30", { berjalan: true }), so("B")];
  assert.equal(rencanaGabung(kelompok, "B").ok, false);
  assert.deepEqual(rencanaGabung(kelompok, "A"), { ok: true, dihapus: ["B"] });
});

test("rencanaGabung: dua berjalan → gagal dengan pesan", () => {
  const kelompok = [
    so("A", "BP1", "2026-11-30", { berjalan: true }),
    so("B", "BP1", "2026-11-30", { punyaDO: true }),
    so("C"),
  ];
  const hasil = rencanaGabung(kelompok, "A");
  assert.deepEqual(hasil, {
    ok: false,
    alasan: "Lebih dari satu pesanan sudah berjalan — bereskan lewat Ubah Pemesanan",
  });
});

test("rencanaGabung: SO ber-DO tidak pernah dihapus", () => {
  const kelompok = [so("A", "BP1", "2026-11-30", { punyaDO: true }), so("B"), so("C")];
  assert.equal(rencanaGabung(kelompok, "B").ok, false);
  const hasil = rencanaGabung(kelompok, "A");
  assert.deepEqual(hasil, { ok: true, dihapus: ["B", "C"] });
  if (hasil.ok) assert.ok(!hasil.dihapus.includes("A"));
});
