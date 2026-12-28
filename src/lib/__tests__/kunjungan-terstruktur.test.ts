import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRingkasanKunjungan, periksaHasilKunjungan, periksaPesanan } from "../kunjungan-terstruktur";

const pesanan = { variant: "10kg" as const, qtyKantong: 50, tanggalKirim: "2026-12-29", jamKirim: "08:00" };

test("ringkasan: semua jenis", () => {
  assert.equal(
    buildRingkasanKunjungan({
      jenisKunjungan: ["PENAGIHAN", "PEMESANAN", "MAINTENANCE"],
      hasilPenagihan: true,
      jumlahBayar: 500000,
      metodeBayar: "TRANSFER",
      pemesanan: pesanan,
    }),
    "Penagihan: Berhasil (Rp 500.000, Transfer) | Pesanan: 10KG × 50 (kirim 29 Des) | Maintenance"
  );
});

test("ringkasan: hanya bagian yang dipilih", () => {
  assert.equal(
    buildRingkasanKunjungan({ jenisKunjungan: ["PENAGIHAN"], hasilPenagihan: false, pemesanan: pesanan }),
    "Penagihan: Tidak berhasil"
  );
});

test("jenis kunjungan: minimal satu dan harus dikenal", () => {
  assert.throws(() => periksaHasilKunjungan({ jenisKunjungan: [] }), /minimal satu/);
  assert.throws(() => periksaHasilKunjungan({ jenisKunjungan: ["LAIN"] }), /tidak valid/);
});

test("jenis kunjungan ganda dibuang, urutan baku", () => {
  const h = periksaHasilKunjungan({
    jenisKunjungan: ["MAINTENANCE", "PENAGIHAN", "MAINTENANCE"],
    hasilPenagihan: false,
  });
  assert.deepEqual(h.jenisKunjungan, ["PENAGIHAN", "MAINTENANCE"]);
});

test("penagihan: hasil wajib; bila berhasil nominal dan metode wajib", () => {
  const dasar = { jenisKunjungan: ["PENAGIHAN"] };
  assert.throws(() => periksaHasilKunjungan(dasar), /berhasil atau tidak/);
  assert.throws(() => periksaHasilKunjungan({ ...dasar, hasilPenagihan: true, metodeBayar: "TUNAI" }), /Jumlah bayar/);
  assert.throws(() => periksaHasilKunjungan({ ...dasar, hasilPenagihan: true, jumlahBayar: 1000 }), /Metode bayar/);
});

test("data yang tidak relevan dibuang", () => {
  const gagal = periksaHasilKunjungan({
    jenisKunjungan: ["PENAGIHAN"],
    hasilPenagihan: false,
    jumlahBayar: 1000,
    metodeBayar: "TRANSFER",
    fotoBuktiTransferPath: "x",
    pemesanan: pesanan,
  });
  assert.equal(gagal.jumlahBayar, undefined);
  assert.equal(gagal.metodeBayar, undefined);
  assert.equal(gagal.fotoBuktiTransferPath, undefined);
  assert.equal(gagal.pemesanan, undefined);

  const tunai = periksaHasilKunjungan({
    jenisKunjungan: ["PENAGIHAN"],
    hasilPenagihan: true,
    jumlahBayar: 1000,
    metodeBayar: "TUNAI",
    fotoBuktiTransferPath: "x",
  });
  assert.equal(tunai.fotoBuktiTransferPath, undefined);

  const bukanTagih = periksaHasilKunjungan({ jenisKunjungan: ["MAINTENANCE"], hasilPenagihan: true, catatan: "  " });
  assert.equal(bukanTagih.hasilPenagihan, undefined);
  assert.equal(bukanTagih.catatan, undefined);
});

test("pemesanan tanpa rincian ditolak; catatan maksimal 500", () => {
  assert.throws(() => periksaHasilKunjungan({ jenisKunjungan: ["PEMESANAN"] }), /Rincian pesanan/);
  assert.throws(
    () => periksaHasilKunjungan({ jenisKunjungan: ["MAINTENANCE"], catatan: "a".repeat(501) }),
    /500/
  );
});

test("pesanan: tanggal kirim dibatasi hari ini s.d. +30 (Review Focus #2)", () => {
  const hariIni = "2026-12-28";
  assert.throws(() => periksaPesanan({ ...pesanan, tanggalKirim: "2026-12-27" }, hariIni), /sebelum hari ini/);
  assert.throws(() => periksaPesanan({ ...pesanan, tanggalKirim: "2027-01-28" }, hariIni), /paling jauh/);
  assert.throws(() => periksaPesanan({ ...pesanan, tanggalKirim: "2026-02-30" }, hariIni), /Tanggal kirim tidak valid/);
  assert.equal(periksaPesanan({ ...pesanan, tanggalKirim: hariIni }, hariIni).tanggalKirim, hariIni);
  assert.equal(periksaPesanan({ ...pesanan, tanggalKirim: "2027-01-27" }, hariIni).qtyKantong, 50);
});

test("pesanan: varian, qty, jam", () => {
  const hariIni = "2026-12-28";
  assert.throws(() => periksaPesanan({ ...pesanan, variant: "1kg" as never }, hariIni), /Varian/);
  assert.throws(() => periksaPesanan({ ...pesanan, qtyKantong: 0 }, hariIni), /Qty/);
  assert.throws(() => periksaPesanan({ ...pesanan, qtyKantong: 1.5 }, hariIni), /Qty/);
  assert.throws(() => periksaPesanan({ ...pesanan, jamKirim: "24:00" }, hariIni), /Jam kirim/);
});
