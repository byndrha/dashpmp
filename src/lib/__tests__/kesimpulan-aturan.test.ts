import { test } from "node:test";
import assert from "node:assert/strict";
import { AMBANG_BAWAAN } from "../kesimpulan/ambang";
import {
  nilaiWaktu, nilaiKendaraan, nilaiKelengkapan, nilaiPerilaku, nilaiPengiriman, menitTakTertutup,
  statusAkhir, nilaiKesimpulan,
} from "../kesimpulan/aturan";
import type { MasukanKesimpulan, Temuan } from "../kesimpulan/tipe";
import type { VehicleCheckRow } from "../vehicle-check-types";
import type { AnalisisJejak, CatatanPerjalanan, MasalahTujuan } from "../analisis-jejak";
import type { BerhentiTerklasifikasi } from "../klasifikasi-berhenti";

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
  const h = (hc: MasukanKesimpulan["healthCheck"]) =>
    cari(nilaiKendaraan(masukan({ healthCheck: hc }, { berangkat: jam("05.10") }), A), "health_check")!.tingkat;
  assert.equal(h(null), "masalah");
  assert.equal(h({ lolos: false, ambilAlih: true }), "perhatian");
  assert.equal(h({ lolos: true, ambilAlih: false }), "baik");
});

test("health_check: gagal dimuat → tidak_dinilai, bukan masalah", () => {
  const m = masukan({ healthCheck: null, healthCheckGagalDimuat: true }, { berangkat: jam("05.10") });
  const t = cari(nilaiKendaraan(m, A), "health_check")!;
  assert.equal(t.tingkat, "tidak_dinilai");
  assert.equal(t.pihak, "info");
  assert.match(t.judul, /gagal dimuat/);
  assert.equal(nilaiKesimpulan(m, A).status, "baik");
});

test("belum berangkat: status belum_berangkat, D14 tidak dinilai, temuan muat tetap ada", () => {
  const m = masukan({ healthCheck: null }, { mulaiMuat: jam("03.00"), selesaiMuat: jam("05.19") });
  const k = nilaiKesimpulan(m, A);
  assert.equal(k.status, "belum_berangkat");
  assert.equal(cari(k.temuan, "health_check"), undefined);
  assert.equal(cari(k.temuan, "lama_muat")!.tingkat, "masalah");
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

// ---- Task 3: perilaku & proses pengiriman ----
const ms = (hhmm: string) => Date.parse(jam(hhmm));

function analisis(ubah: Partial<AnalisisJejak> = {}): AnalisisJejak {
  return {
    berhenti: [], bongkarPerTujuan: new Map(), kandidatDrop: new Map(), masalahPerTujuan: new Map(),
    catatan: [], kunjungan: new Map(), urutanAktual: null, berhentiPeta: [], segmenKeluar: [], ...ubah,
  };
}

function berhenti(mulai: string, selesai: string, jenis: BerhentiTerklasifikasi["jenis"] = "di_jalur"): BerhentiTerklasifikasi {
  return {
    mulai: jam(mulai), selesai: jam(selesai), menit: Math.round((ms(selesai) - ms(mulai)) / 60000),
    lat: -7.5, lng: 111.5, jenis, tujuan: null, jarakTujuanM: null, jarakRencanaM: null,
  };
}

function jejakDari(
  an: Partial<AnalisisJejak> = {},
  kec: { waktu: string; kmj: number }[] = [],
): NonNullable<MasukanKesimpulan["jejak"]> {
  return {
    analisis: analisis(an),
    titik: kec.map((_, i) => [-7.5 + i * 0.001, 111.5] as [number, number]),
    waktu: kec.map((k) => ms(k.waktu)),
    kecepatan: kec.map((k) => k.kmj),
    final: true,
  };
}

const tj = [
  { id: 1, nomor: 1, nama: "Toko A" },
  { id: 2, nomor: 2, nama: "Toko B" },
  { id: 3, nomor: 3, nama: "Toko C" },
];

test("jejak null: satu tanpa_jejak tidak_dinilai, tanpa tidak_didatangi", () => {
  const per = nilaiPerilaku(masukan({}), A);
  assert.equal(per.length, 1);
  assert.equal(per[0].kode, "tanpa_jejak");
  assert.equal(per[0].tingkat, "tidak_dinilai");
  assert.equal(per[0].bahasan, "perilaku");
  assert.equal(cari(nilaiPengiriman(masukan({}, { retur: 0 }), A), "tidak_didatangi"), undefined);
});

test("ngebut: puncak 85 selama 3 mnt perhatian; puncak 92 masalah; tidak ada baik", () => {
  const seg = (puncak: number, akhir: string) => [
    { waktu: "06.00", kmj: 50 }, { waktu: "06.10", kmj: 75 }, { waktu: "06.11", kmj: puncak },
    { waktu: akhir, kmj: 72 }, { waktu: "06.20", kmj: 40 },
  ];
  const n = (puncak: number, akhir = "06.13") =>
    cari(nilaiPerilaku(masukan({ jejak: jejakDari({}, seg(puncak, akhir)) }), A), "ngebut")!;
  const perhatian = n(85);
  assert.equal(perhatian.tingkat, "perhatian");
  assert.equal(perhatian.pihak, "driver");
  assert.match(perhatian.judul, /85/);
  assert.match(perhatian.judul, /3 menit/);
  assert.ok(perhatian.fokus);
  assert.equal(n(92).tingkat, "masalah");
  // total >= 70 km/j selama 11 mnt, puncak 80 → masalah
  const lama = n(80, "06.21");
  assert.equal(lama.tingkat, "masalah");
  const tenang = cari(nilaiPerilaku(masukan({ jejak: jejakDari({}, [{ waktu: "06.00", kmj: 50 }, { waktu: "06.05", kmj: 60 }]) }), A), "ngebut")!;
  assert.equal(tenang.tingkat, "baik");
});

test("menitTakTertutup: istirahat 20 dari 40 → 20; 25 → 15; tanpa catatan → 40", () => {
  const b = berhenti("06.00", "06.40");
  const kosong = { istirahat: [], bbm: [], sos: [], terkendala: [] };
  const ist = (mulai: string, selesai: string | null) => ({ ...kosong, istirahat: [{ mulai: jam(mulai), selesai: selesai ? jam(selesai) : null, keterangan: "x" }] });
  assert.equal(menitTakTertutup(b, kosong), 40);
  assert.equal(menitTakTertutup(b, ist("06.05", "06.25")), 20);
  assert.equal(menitTakTertutup(b, ist("06.05", "06.30")), 15);
  assert.equal(menitTakTertutup(b, ist("05.30", "06.10")), 30);
  assert.equal(menitTakTertutup(b, ist("06.20", null), jam("12.00")), 20);
  assert.equal(menitTakTertutup(b, { ...kosong, bbm: [{ mulai: jam("06.00"), selesai: jam("06.40") }] }), 0);
  assert.equal(menitTakTertutup(b, { ...kosong, sos: [{ waktu: jam("06.10"), jenis: "BAN_BOCOR" }] }), 0);
});

test("berhenti_tanpa_catatan: ambang 15/45, jenis & durasi minimum, istirahat", () => {
  const n = (bs: BerhentiTerklasifikasi[], catatan = masukan().catatan) =>
    cari(nilaiPerilaku(masukan({ jejak: jejakDari({ berhenti: bs }), catatan }), A), "berhenti_tanpa_catatan")!;
  assert.equal(n([berhenti("06.00", "06.40")]).tingkat, "perhatian");
  assert.equal(n([berhenti("06.00", "06.40")]).pihak, "driver");
  const istirahat = (selesai: string) => ({ ...masukan().catatan, istirahat: [{ mulai: jam("06.00"), selesai: jam(selesai), keterangan: "makan" }] });
  assert.equal(n([berhenti("06.00", "06.40")], istirahat("06.20")).tingkat, "perhatian");
  assert.equal(n([berhenti("06.00", "06.40")], istirahat("06.25")).tingkat, "baik");
  assert.equal(n([berhenti("06.00", "06.30"), berhenti("07.00", "07.30")]).tingkat, "masalah");
  assert.equal(n([berhenti("06.00", "06.40", "pabrik"), berhenti("07.00", "07.40", "bongkar")]).tingkat, "baik");
  assert.equal(n([berhenti("06.00", "06.04")]).tingkat, "baik");
  assert.equal(n([berhenti("06.00", "06.40", "menyimpang")]).tingkat, "perhatian");
  const terbuka = { ...masukan().catatan, istirahat: [{ mulai: jam("06.00"), selesai: null, keterangan: "x" }] };
  assert.equal(n([berhenti("06.00", "06.40")], terbuka).tingkat, "baik");
});

test("keluar_jalur: menujuDrop diabaikan; 3 km/10 mnt perhatian; 6 km masalah", () => {
  const kj = (tempuhM: number, menit: number, menujuDrop: { id: number; nama: string; nomor: number; lat: number; lng: number }[] = []): CatatanPerjalanan => ({
    jenis: "keluar_jalur", mulai: jam("06.00"), selesai: jam("06.10"), menit, tempuhM, maksM: 800,
    lat: -7.6, lng: 111.6, singgah: [], menujuDrop,
  });
  const n = (c: CatatanPerjalanan) => nilaiPerilaku(masukan({ jejak: jejakDari({ catatan: [c] }) }), A).filter((x) => x.kode === "keluar_jalur");
  const drop = [{ id: 1, nama: "Toko A", nomor: 1, lat: 0, lng: 0 }];
  assert.equal(n(kj(9000, 40, drop))[0].tingkat, "baik");
  assert.equal(n(kj(3000, 10))[0].tingkat, "perhatian");
  assert.equal(n(kj(3000, 10))[0].pihak, "driver");
  assert.ok(n(kj(3000, 10))[0].fokus);
  assert.equal(n(kj(6000, 10))[0].tingkat, "masalah");
  assert.equal(n(kj(3000, 20))[0].tingkat, "masalah");
});

test("urutan_beda: info bila urutan aktual berbeda", () => {
  const u = (urutanAktual: AnalisisJejak["urutanAktual"]) =>
    cari(nilaiPerilaku(masukan({ jejak: jejakDari({ urutanAktual }), tujuan: tj }), A), "urutan_beda");
  const t = u([{ ...tj[1], lat: 0, lng: 0 }, { ...tj[0], lat: 0, lng: 0 }])!;
  assert.equal(t.tingkat, "info");
  assert.match(t.judul, /#2.*#1/);
  assert.equal(u(null), undefined);
});

test("sinyal_hilang: tidak_dinilai, data tidak lengkap (kelengkapan)", () => {
  const c: CatatanPerjalanan = { jenis: "sinyal_hilang", mulai: jam("06.00"), selesai: jam("06.20"), menit: 20, lompatM: 4000, lat: -7.5, lng: 111.5 };
  const t = cari(nilaiPerilaku(masukan({ jejak: jejakDari({ catatan: [c] }) }), A), "sinyal_hilang")!;
  assert.equal(t.tingkat, "tidak_dinilai");
  assert.equal(t.bahasan, "kelengkapan");
  assert.match(t.judul, /data tidak lengkap/);
});

function masalah(m: MasalahTujuan, id = 1, ubah: Partial<MasukanKesimpulan> = {}) {
  return nilaiPengiriman(
    masukan({ jejak: jejakDari({ masalahPerTujuan: new Map([[id, [m]]]) }), tujuan: tj, ...ubah }),
    A
  );
}

test("tidak_didatangi: masalah; dengan Terkendala perhatian + alasan", () => {
  const m: MasalahTujuan = { jenis: "tidak_didatangi", jarakM: 5000, waktu: null, lat: -7.4, lng: 111.4 };
  const t = cari(masalah(m), "tidak_didatangi")!;
  assert.equal(t.tingkat, "masalah");
  assert.equal(t.pihak, "driver");
  assert.match(t.judul, /Toko A/);
  const k = cari(masalah(m, 1, { catatan: { ...masukan().catatan, terkendala: [{ jadwalDetailId: 1, alasan: "Lokasi tutup" }] } }), "tidak_didatangi")!;
  assert.equal(k.tingkat, "perhatian");
  assert.match(k.rincian ?? "", /Lokasi tutup/);
});

test("hanya_melintas, drop_meleset, bongkar_lama, pin_di_pabrik", () => {
  const mel = cari(masalah({ jenis: "hanya_melintas", jarakM: 30, waktu: null, lat: 1, lng: 2 }), "hanya_melintas")!;
  assert.equal(mel.tingkat, "perhatian");
  assert.equal(mel.pihak, "driver");
  const kandidat = berhenti("06.00", "06.10");
  const dm = cari(masalah({ jenis: "drop_meleset", kandidat, jarakM: 400, arah: "utara", lintasM: 20 }), "drop_meleset")!;
  assert.equal(dm.tingkat, "perhatian");
  assert.equal(dm.pihak, "data_mitra");
  assert.match(dm.judul, /400 m/);
  const bl = cari(masalah({ jenis: "bongkar_lama", menit: 42 }), "bongkar_lama")!;
  assert.equal(bl.tingkat, "info");
  assert.match(bl.judul, /42 menit/);
  const pp = cari(masalah({ jenis: "pin_di_pabrik", jarakM: 50 }), "pin_di_pabrik")!;
  assert.equal(pp.tingkat, "perhatian");
  assert.equal(pp.pihak, "data_mitra");
  assert.equal(pp.bahasan, "pengiriman");
});

test("retur: 40 dari 359 = 11% perhatian; 20 dari 359 baik; muatan 0 tanpa temuan", () => {
  const r = (retur: number, muatan: number) => cari(nilaiPengiriman(masukan({}, { retur, muatan }), A), "retur");
  assert.equal(r(40, 359)!.tingkat, "perhatian");
  assert.equal(r(40, 359)!.pihak, "info");
  assert.match(r(40, 359)!.judul, /11%/);
  assert.equal(r(20, 359)!.tingkat, "baik");
  assert.equal(r(100, 359)!.tingkat, "masalah");
  assert.equal(r(5, 0), undefined);
});
