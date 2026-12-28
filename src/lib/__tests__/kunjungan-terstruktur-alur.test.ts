import { test } from "node:test";
import assert from "node:assert/strict";
import { AppError } from "../action-result";
import { periksaHasilKunjungan, simpanKunjunganDanPesanan, type AlurKunjungan } from "../kunjungan-terstruktur";

const hasil = periksaHasilKunjungan({
  jenisKunjungan: ["PENAGIHAN", "PEMESANAN"],
  hasilPenagihan: false,
  pemesanan: { variant: "10kg", qtyKantong: 50, tanggalKirim: "2026-12-29", jamKirim: "08:00" },
});
const GAGAL = "Penagihan: Tidak berhasil | Pesanan GAGAL dibuat (10KG × 50, kirim 29 Des)";

function siapkan(ganti: Partial<AlurKunjungan> = {}) {
  const jejak: string[] = [];
  const alur: AlurKunjungan = {
    simpanKunjungan: async (ringkasan) => (jejak.push(`simpan:${ringkasan}`), 42),
    ambilMitra: async () => ({ IsSuspended: false }),
    buatPesanan: async () => (jejak.push("so"), "SO1"),
    tautkanPesanan: async (logId, soId) => void jejak.push(`taut:${logId}:${soId}`),
    perbaruiRingkasan: async (logId, ringkasan) => void jejak.push(`ubah:${logId}:${ringkasan}`),
    ...ganti,
  };
  return { alur, jejak };
}

const awal = "simpan:Penagihan: Tidak berhasil | Pesanan: 10KG × 50 (kirim 29 Des)";

test("sukses: kunjungan disimpan, lalu SO dibuat dan ditautkan", async () => {
  const { alur, jejak } = siapkan();
  await simpanKunjunganDanPesanan(hasil, alur);
  assert.deepEqual(jejak, [awal, "so", "taut:42:SO1"]);
});

test("mitra ditangguhkan: kunjungan tetap tersimpan, SO dilewati (Review Focus #1)", async () => {
  const { alur, jejak } = siapkan({ ambilMitra: async () => ({ IsSuspended: true }) });
  await assert.rejects(simpanKunjunganDanPesanan(hasil, alur), {
    message: "Kunjungan tersimpan. Pesanan tidak dapat dibuat: mitra ditangguhkan.",
  });
  assert.deepEqual(jejak, [awal, `ubah:42:${GAGAL}`]);
});

test("SO gagal: kunjungan tersimpan, ringkasan diralat, sukses sebagian (Review Focus #4)", async (t) => {
  t.mock.method(console, "error", () => {});
  const { alur, jejak } = siapkan({
    buatPesanan: async () => {
      throw new AppError("Mitra belum punya Price Level.");
    },
  });
  await assert.rejects(simpanKunjunganDanPesanan(hasil, alur), {
    message: "Kunjungan tersimpan, tapi pesanan gagal dibuat: Mitra belum punya Price Level.",
  });
  assert.deepEqual(jejak, [awal, `ubah:42:${GAGAL}`]);
});

test("error mentah tidak diteruskan; ralat ringkasan yang gagal tidak menutupi pesan", async (t) => {
  t.mock.method(console, "error", () => {});
  const { alur } = siapkan({
    buatPesanan: async () => {
      throw new Error("SQL rahasia");
    },
    perbaruiRingkasan: async () => {
      throw new Error("db putus");
    },
  });
  await assert.rejects(simpanKunjunganDanPesanan(hasil, alur), {
    message: "Kunjungan tersimpan, tapi pesanan gagal dibuat: Terjadi kesalahan tak terduga.",
  });
});

test("gagal menautkan SO tidak membatalkan keberhasilan", async (t) => {
  t.mock.method(console, "error", () => {});
  const { alur, jejak } = siapkan({
    tautkanPesanan: async () => {
      throw new Error("x");
    },
  });
  await simpanKunjunganDanPesanan(hasil, alur);
  assert.deepEqual(jejak, [awal, "so"]);
});

test("tanpa pemesanan: hanya menyimpan kunjungan", async () => {
  const { alur, jejak } = siapkan();
  await simpanKunjunganDanPesanan(periksaHasilKunjungan({ jenisKunjungan: ["LAINNYA"], subJenisLainnya: ["PEMBINAAN"] }), alur);
  assert.deepEqual(jejak, ["simpan:Pembinaan"]);
});
