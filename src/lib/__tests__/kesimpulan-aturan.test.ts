import { test } from "node:test";
import assert from "node:assert/strict";
import { AMBANG_BAWAAN } from "../kesimpulan/ambang";
import { nilaiWaktu, nilaiKendaraan, nilaiKelengkapan, statusAkhir, nilaiKesimpulan } from "../kesimpulan/aturan";
import type { MasukanKesimpulan, Temuan } from "../kesimpulan/tipe";
import type { VehicleCheckRow } from "../vehicle-check-types";
import type { AnalisisJejak } from "../analisis-jejak";

const jam = (hhmm: string) => `2026-12-09T${hhmm.replace(".", ":")}:00.000Z`;
const A = AMBANG_BAWAAN;

function cek(ubah: Partial<VehicleCheckRow> = {}): VehicleCheckRow {
  return {
    vehicleCheckId: 1, jadwalId: 1, tipe: "BERANGKAT", odometerKM: 1000, fuelBar: 4, muatanQty: 0,
    remark: null, checkedByUserId: "u", checkedAt: jam("05.00"), photos: [], tekananBan: [], ...ubah,
  };
}

function masukan(ubah: Partial<MasukanKesimpulan> = {}, jadwal: Partial<MasukanKesimpulan["jadwal"]> = {}): MasukanKesimpulan {
  return {
    sekarang: jam("12.00"),
    jadwal: {
      jamJadwal: jam("05.00"), mulaiMuat: null, selesaiMuat: null, berangkat: null, estimasiKembali: null,
      tiba: null, muatan: 100, kapasitas: null, retur: 0, ...jadwal,
    },
    cekBerangkat: null, cekDatang: null, healthCheck: { lolos: true, ambilAlih: false },
    jumlahBan: 6, jejak: null, tujuan: [], catatan: { istirahat: [], bbm: [], sos: [], terkendala: [] },
    ...ubah,
  };
}

const cari = (t: Temuan[], kode: string) => t.find((x) => x.kode === kode);

test("berangkat_telat: perhatian, pihak driver bila selesai muat sebelum jadwal", () => {
  const t = cari(nilaiWaktu(masukan({}, { selesaiMuat: jam("04.50"), berangkat: jam("05.24") }), A), "berangkat_telat")!;
  assert.equal(t.tingkat, "perhatian");
  assert.equal(t.pihak, "driver");
  assert.match(t.judul, /24 menit/);
});

test("berangkat_telat: pihak muat bila selesai muat lewat jadwal", () => {
  const t = cari(nilaiWaktu(masukan({}, { selesaiMuat: jam("05.19"), berangkat: jam("05.24") }), A), "berangkat_telat")!;
  assert.equal(t.pihak, "muat");
});

test("tunggu_berangkat baik 5 mnt, masalah 36 mnt", () => {
  const baik = cari(nilaiWaktu(masukan({}, { selesaiMuat: jam("05.19"), berangkat: jam("05.24") }), A), "tunggu_berangkat")!;
  assert.equal(baik.tingkat, "baik");
  const buruk = cari(nilaiWaktu(masukan({}, { selesaiMuat: jam("05.19"), berangkat: jam("05.55") }), A), "tunggu_berangkat")!;
  assert.equal(buruk.tingkat, "masalah");
  assert.equal(buruk.pihak, "driver");
});

test("lama_muat 74 mnt → perhatian, pihak muat", () => {
  const t = cari(nilaiWaktu(masukan({}, { mulaiMuat: jam("04.05"), selesaiMuat: jam("05.19") }), A), "lama_muat")!;
  assert.equal(t.tingkat, "perhatian");
  assert.equal(t.pihak, "muat");
});

test("tiba_telat 13 mnt baik; tiba null → tanpa temuan dan sementara", () => {
  const t = cari(nilaiWaktu(masukan({}, { estimasiKembali: jam("09.21"), tiba: { jam: jam("09.34"), sumber: "INSPEKSI" } }), A), "tiba_telat")!;
  assert.equal(t.tingkat, "baik");
  const m = masukan({}, { estimasiKembali: jam("09.21") });
  assert.equal(cari(nilaiWaktu(m, A), "tiba_telat"), undefined);
  assert.equal(nilaiKesimpulan(m, A).sementara, true);
});

test("health_check: null masalah, ambil alih perhatian, lolos baik", () => {
  const h = (hc: MasukanKesimpulan["healthCheck"]) => cari(nilaiKendaraan(masukan({ healthCheck: hc }), A), "health_check")!.tingkat;
  assert.equal(h(null), "masalah");
  assert.equal(h({ lolos: false, ambilAlih: true }), "perhatian");
  assert.equal(h({ lolos: true, ambilAlih: false }), "baik");
});

test("tekanan_ban: kekurangan terbesar dari psiAman", () => {
  const kurang = cek({ tekananBan: [{ posisi: "DKI", psi: 70 }, { posisi: "BKI_LUAR", psi: 60 }] });
  const t = cari(nilaiKendaraan(masukan({ cekBerangkat: kurang }), A), "tekanan_ban")!;
  assert.equal(t.tingkat, "perhatian"); // (75-60)/75 = 20%
  assert.match(t.judul, /20%/);
  const aman = cek({ tekananBan: [{ posisi: "DKI", psi: 70 }, { posisi: "BKI_LUAR", psi: 75 }] });
  assert.equal(cari(nilaiKendaraan(masukan({ cekBerangkat: aman }), A), "tekanan_ban")!.tingkat, "baik");
  assert.equal(cari(nilaiKendaraan(masukan({ cekBerangkat: cek() }), A), "tekanan_ban"), undefined);
});

test("bbm_datang: 1 bar info, 3 bar tidak ada", () => {
  const t = cari(nilaiKendaraan(masukan({ cekDatang: cek({ tipe: "DATANG", fuelBar: 1 }) }), A), "bbm_datang")!;
  assert.equal(t.tingkat, "info");
  assert.equal(cari(nilaiKendaraan(masukan({ cekDatang: cek({ tipe: "DATANG", fuelBar: 3 }) }), A), "bbm_datang"), undefined);
});

test("muatan_lebih: 400 > 380 perhatian, pihak muat", () => {
  const t = cari(nilaiKendaraan(masukan({}, { muatan: 400, kapasitas: 380 }), A), "muatan_lebih")!;
  assert.equal(t.tingkat, "perhatian");
  assert.equal(t.pihak, "muat");
});

test("tiba_tanpa_inspeksi: MANUAL perhatian, INSPEKSI tidak ada", () => {
  const t = cari(nilaiKelengkapan(masukan({}, { tiba: { jam: jam("09.00"), sumber: "MANUAL" } }), A), "tiba_tanpa_inspeksi")!;
  assert.equal(t.tingkat, "perhatian");
  assert.equal(t.pihak, "satpam");
  assert.equal(cari(nilaiKelengkapan(masukan({}, { tiba: { jam: jam("09.00"), sumber: "INSPEKSI" } }), A), "tiba_tanpa_inspeksi"), undefined);
});

test("selisih_km: odometer 100 km vs GPS 80 km → 25% perhatian; tanpa jejak tidak ada", () => {
  // 0,72° lintang ≈ 80 km, titik [lat,lng]
  const jejak = {
    analisis: {} as AnalisisJejak, titik: [[-7.0, 111.0], [-7.72, 111.0]] as [number, number][],
    waktu: [0, 1], kecepatan: [0, 0], final: true,
  };
  const base = { cekBerangkat: cek({ odometerKM: 1000 }), cekDatang: cek({ tipe: "DATANG", odometerKM: 1100 }) };
  const t = cari(nilaiKelengkapan(masukan({ ...base, jejak }), A), "selisih_km")!;
  assert.equal(t.tingkat, "perhatian");
  assert.equal(t.pihak, "satpam");
  assert.match(t.judul, /25%/);
  assert.equal(cari(nilaiKelengkapan(masukan({ ...base }), A), "selisih_km"), undefined);
});

test("statusAkhir", () => {
  const f = (...tt: Temuan["tingkat"][]) =>
    statusAkhir(tt.map((tingkat) => ({ kode: "ngebut", bahasan: "perilaku", tingkat, pihak: "driver", judul: "x" }) as Temuan));
  assert.equal(f("masalah", "baik"), "bermasalah");
  assert.equal(f("perhatian", "info"), "perlu_perhatian");
  assert.equal(f("info", "tidak_dinilai", "baik"), "baik");
});

test("nilaiKesimpulan mengurutkan: masalah, perhatian, info, tidak_dinilai, baik", () => {
  const k = nilaiKesimpulan(
    masukan({ healthCheck: null }, { selesaiMuat: jam("05.19"), berangkat: jam("05.24"), muatan: 400, kapasitas: 380 }),
    A
  );
  const urut = ["masalah", "perhatian", "info", "tidak_dinilai", "baik"];
  const idx = k.temuan.map((x) => urut.indexOf(x.tingkat));
  assert.deepEqual(idx, [...idx].sort((a, b) => a - b));
  assert.equal(k.status, "bermasalah");
});
