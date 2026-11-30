import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveBusinessDateTimeWib } from "../business-date";
import {
  himpunanIdSama,
  kelompokGanda,
  kunciGanda,
  rencanaGabung,
  tanggalOperasionalSo,
  uraiKunciGanda,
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

test("tanggalOperasionalSo: DueDate UTC mengikuti rollover 14.00 WIB", () => {
  // 06.00 WIB 1 Des = 23.00 UTC 30 Nov → tanggal operasional 1 Des.
  assert.equal(tanggalOperasionalSo("2026-11-30T23:00:00.000Z", "2026-11-30T20:00:00.000Z"), "2026-12-01");
  // 13.59 WIB 1 Des masih 1 Des; 14.00 WIB 1 Des sudah 2 Des.
  assert.equal(tanggalOperasionalSo("2026-12-01T06:59:00.000Z", "2026-12-01T00:00:00.000Z"), "2026-12-01");
  assert.equal(tanggalOperasionalSo("2026-12-01T07:00:00.000Z", "2026-12-01T00:00:00.000Z"), "2026-12-02");
});

test("tanggalOperasionalSo: tanpa DueDate → tanggal TransDate", () => {
  assert.equal(tanggalOperasionalSo(null, "2026-12-01T19:30:00.000Z"), "2026-12-01");
});

test("uraiKunciGanda: kebalikan kunciGanda", () => {
  assert.deepEqual(uraiKunciGanda(kunciGanda("0001234", "2026-11-30")), {
    businessPartnerId: "0001234",
    tanggalOperasional: "2026-11-30",
  });
  assert.equal(uraiKunciGanda("tanpa-pemisah"), null);
  assert.equal(uraiKunciGanda("BP1|30-11-2026"), null);
  assert.equal(uraiKunciGanda("|2026-11-30"), null);
});

test("himpunanIdSama: urutan & duplikat diabaikan, anggota beda ditolak", () => {
  assert.equal(himpunanIdSama(["A", "B"], ["B", "A"]), true);
  assert.equal(himpunanIdSama(["A", "B"], ["A", "B", "B"]), true);
  assert.equal(himpunanIdSama(["A", "B"], ["A"]), false);
  assert.equal(himpunanIdSama(["A", "B"], ["A", "B", "C"]), false);
  assert.equal(himpunanIdSama(["A", "B"], ["A", "C"]), false);
});

test("resolveBusinessDateTimeWib: tanggalOperasionalSo(DueDate) === label tanggal", () => {
  const tanggal = "2026-12-01";
  for (const jam of ["00:00", "06:30", "13:59", "14:00", "17:45", "23:59"]) {
    const due = resolveBusinessDateTimeWib(tanggal, jam);
    assert.equal(tanggalOperasionalSo(due, "2026-11-30T00:00:00Z"), tanggal, jam);
  }
  // jam ≥ 14.00 jatuh di hari kalender sebelumnya (WIB): 30 Nov 17.45 WIB = 30 Nov 10.45 UTC
  assert.equal(resolveBusinessDateTimeWib(tanggal, "17:45").toISOString(), "2026-11-30T10:45:00.000Z");
  // jam < 14.00 di hari label: 1 Des 06.30 WIB = 30 Nov 23.30 UTC
  assert.equal(resolveBusinessDateTimeWib(tanggal, "06:30").toISOString(), "2026-11-30T23:30:00.000Z");
});
