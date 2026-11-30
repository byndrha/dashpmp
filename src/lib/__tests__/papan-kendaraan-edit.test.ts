import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alasanTolakEdit,
  alasanTolakUbahQty,
  bulatkanKeAtas,
  dalamTanggalOperasional,
  galatKapasitas,
  putuskanSeret,
  qtySah,
  selisihKantong,
  urutanSetelahGeser,
  type KartuUrut,
  type KeadaanSo,
} from "../papan-kendaraan-edit";

const k = (salesOrderId: string, jadwalDetailId: number, cadangan = false): KartuUrut => ({
  salesOrderId,
  jadwalDetailId,
  cadangan,
});

// Urutan seperti di papan: cadangan bisa terselip di tengah (Urutan lama).
const isi = [k("A", 1), k("X", 9, true), k("B", 2), k("C", 3)];

test("urutanSetelahGeser: arrayMove atas tujuan antar, cadangan selalu di akhir (sama dengan Validasi Rute)", () => {
  assert.deepEqual(urutanSetelahGeser(isi, "C", "A"), [3, 1, 2, 9]);
  assert.deepEqual(urutanSetelahGeser(isi, "A", "C"), [2, 3, 1, 9]);
});

test("urutanSetelahGeser: kartu sama / cadangan / tidak ditemukan → null", () => {
  assert.equal(urutanSetelahGeser(isi, "A", "A"), null);
  assert.equal(urutanSetelahGeser(isi, "X", "A"), null);
  assert.equal(urutanSetelahGeser(isi, "A", "X"), null);
  assert.equal(urutanSetelahGeser(isi, "Z", "A"), null);
});

const kartu = (lain: Partial<{ cadangan: boolean; soTerhapus: boolean }> = {}) => ({
  salesOrderId: "A",
  cadangan: false,
  soTerhapus: false,
  ...lain,
});
const draf = (jadwalId: number) => ({ jenis: "pengiriman" as const, jadwalId, draf: true });
const terbit = (jadwalId: number) => ({ jenis: "pengiriman" as const, jadwalId, draf: false });
const belum = { jenis: "belum" as const };

test("putuskanSeret: dilepas di luar wadah → abaikan", () => {
  assert.deepEqual(
    putuskanSeret({ kartu: kartu(), asal: draf(1), tujuan: null, atasSalesOrderId: null, pesananAsal: isi }),
    { aksi: "abaikan" },
  );
});

test("putuskanSeret: SO terhapus, asal Terbit, tujuan Terbit → tolak", () => {
  assert.equal(
    putuskanSeret({ kartu: kartu({ soTerhapus: true }), asal: draf(1), tujuan: belum, atasSalesOrderId: null, pesananAsal: isi }).aksi,
    "tolak",
  );
  assert.equal(
    putuskanSeret({ kartu: kartu(), asal: terbit(1), tujuan: draf(2), atasSalesOrderId: null, pesananAsal: isi }).aksi,
    "tolak",
  );
  assert.equal(
    putuskanSeret({ kartu: kartu(), asal: belum, tujuan: terbit(2), atasSalesOrderId: null, pesananAsal: [] }).aksi,
    "tolak",
  );
});

test("putuskanSeret: pengiriman sama di atas kartu lain → urut; area kosong → abaikan", () => {
  assert.deepEqual(
    putuskanSeret({ kartu: { ...kartu(), salesOrderId: "C" }, asal: draf(1), tujuan: draf(1), atasSalesOrderId: "A", pesananAsal: isi }),
    { aksi: "urut", jadwalId: 1, urutanJadwalDetailIds: [3, 1, 2, 9] },
  );
  assert.deepEqual(
    putuskanSeret({ kartu: kartu(), asal: draf(1), tujuan: draf(1), atasSalesOrderId: null, pesananAsal: isi }),
    { aksi: "abaikan" },
  );
});

test("putuskanSeret: cadangan tidak bisa diurutkan, tetapi boleh pindah pengiriman", () => {
  const c = { ...kartu({ cadangan: true }), salesOrderId: "X" };
  assert.equal(putuskanSeret({ kartu: c, asal: draf(1), tujuan: draf(1), atasSalesOrderId: "A", pesananAsal: isi }).aksi, "tolak");
  assert.deepEqual(putuskanSeret({ kartu: c, asal: draf(1), tujuan: draf(2), atasSalesOrderId: null, pesananAsal: isi }), {
    aksi: "pindah",
    tujuan: { jadwalId: 2 },
  });
});

test("putuskanSeret: pindah ke Belum Dijadwalkan, pengiriman lain, slot baru; belum→belum abaikan", () => {
  assert.deepEqual(putuskanSeret({ kartu: kartu(), asal: draf(1), tujuan: belum, atasSalesOrderId: null, pesananAsal: isi }), {
    aksi: "pindah",
    tujuan: "belum",
  });
  assert.deepEqual(putuskanSeret({ kartu: kartu(), asal: belum, tujuan: draf(2), atasSalesOrderId: "B", pesananAsal: [] }), {
    aksi: "pindah",
    tujuan: { jadwalId: 2 },
  });
  const jam = "2026-11-30T05:00:00.000Z";
  assert.deepEqual(
    putuskanSeret({ kartu: kartu(), asal: draf(1), tujuan: { jenis: "baru", armadaId: 7, jam }, atasSalesOrderId: null, pesananAsal: isi }),
    { aksi: "pindah", tujuan: { armadaId: 7, jam } },
  );
  assert.deepEqual(putuskanSeret({ kartu: kartu(), asal: belum, tujuan: belum, atasSalesOrderId: null, pesananAsal: [] }), {
    aksi: "abaikan",
  });
});

const so = (lain: Partial<KeadaanSo> = {}): KeadaanSo => ({
  ada: true,
  terhapus: false,
  punyaDO: false,
  takeAway: false,
  penugasan: [],
  ...lain,
});

test("alasanTolakEdit: SO aktif belum dijadwalkan / di satu draf → boleh", () => {
  assert.equal(alasanTolakEdit(so()), null);
  assert.equal(alasanTolakEdit(so({ penugasan: ["Draft"] })), null);
});

test("alasanTolakEdit: tidak ada, terhapus, TakeAway, Terbit, ber-DO, dua pengiriman → ditolak", () => {
  for (const s of [
    so({ ada: false }),
    so({ terhapus: true }),
    so({ takeAway: true }),
    so({ penugasan: ["Terbit"] }),
    so({ penugasan: ["Draft", "Terbit"] }),
    so({ punyaDO: true, penugasan: ["Draft"] }),
    so({ penugasan: ["Draft", "Draft"] }),
  ]) {
    assert.equal(typeof alasanTolakEdit(s), "string");
  }
});

test("selisihKantong: 5 KG dihitung setengah", () => {
  assert.equal(selisihKantong("10kg", 20, 25), 5);
  assert.equal(selisihKantong("5kg", 20, 25), 2.5);
  assert.equal(selisihKantong("5kg", 20, 10), -5);
});

test("qtySah: bilangan bulat positif saja", () => {
  assert.equal(qtySah(1), true);
  assert.equal(qtySah(0), false);
  assert.equal(qtySah(-3), false);
  assert.equal(qtySah(2.5), false);
  assert.equal(qtySah(Number.NaN), false);
  assert.equal(qtySah(100_001), false);
});

test("galatKapasitas: mengenali pesan assertWithinCapacity saja", () => {
  assert.equal(galatKapasitas("Total muatan (180 kantong) melebihi kapasitas maksimum armada (175 kantong)."), true);
  assert.equal(galatKapasitas("Keberangkatan ini sudah berangkat, tidak bisa menambah SO."), false);
});

test("bulatkanKeAtas: ke kelipatan 15 menit berikutnya, pas tetap", () => {
  const t = Date.parse("2026-11-30T03:07:00.000Z");
  assert.equal(new Date(bulatkanKeAtas(t, 15) as number).toISOString(), "2026-11-30T03:15:00.000Z");
  const pas = Date.parse("2026-11-30T03:15:00.000Z");
  assert.equal(bulatkanKeAtas(pas, 15), pas);
  assert.equal(bulatkanKeAtas(Number.NaN, 15), null);
});

test("alasanTolakUbahQty: hanya satu baris jual yang boleh diubah dari kartu", () => {
  assert.equal(alasanTolakUbahQty(1), null);
  assert.equal(alasanTolakUbahQty(0), null);
  assert.match(alasanTolakUbahQty(2) ?? "", /Lebih dari satu baris/);
});

test("dalamTanggalOperasional: jendela (d-1) 14.00 WIB s/d d 14.00 WIB", () => {
  const d = "2026-11-30";
  // 29 Nov 14.00 WIB = 29 Nov 07.00 UTC (awal, termasuk)
  assert.equal(dalamTanggalOperasional(Date.parse("2026-11-29T07:00:00Z"), d), true);
  assert.equal(dalamTanggalOperasional(Date.parse("2026-11-29T06:59:59Z"), d), false);
  // 30 Nov 13.59 WIB masih masuk; 30 Nov 14.00 WIB (akhir) sudah tanggal berikutnya
  assert.equal(dalamTanggalOperasional(Date.parse("2026-11-30T06:59:00Z"), d), true);
  assert.equal(dalamTanggalOperasional(Date.parse("2026-11-30T07:00:00Z"), d), false);
  assert.equal(dalamTanggalOperasional(Number.NaN, d), false);
  assert.equal(dalamTanggalOperasional(Date.parse("2026-11-30T00:00:00Z"), "bukan-tanggal"), false);
});
