import { test } from "node:test";
import assert from "node:assert/strict";
import { AMBANG_BAWAAN } from "../kesimpulan/ambang";
import {
  nilaiWaktu, nilaiKendaraan, nilaiInspeksi, nilaiPerilaku, nilaiPengiriman, menitTakTertutup,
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

const fotoLengkap = (tipe: "BERANGKAT" | "DATANG", ban = false) =>
  [...["DEPAN", "SAMPING_KANAN", "SAMPING_KIRI", "BELAKANG", "BOX_MUATAN", "KABIN"], ...(ban ? ["TEKANAN_BAN"] : [])].map(
    (jenisFoto) => ({ jenisFoto, filePath: `${tipe}/${jenisFoto}.jpg` })
  ) as VehicleCheckRow["photos"];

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
  // Cek Berangkat lengkap supaya aturan inspeksi tidak ikut menurunkan status.
  const cekLengkap = cek({ muatanQty: 100, photos: fotoLengkap("BERANGKAT") });
  const m = masukan({ healthCheck: null, healthCheckGagalDimuat: true, cekBerangkat: cekLengkap }, { berangkat: jam("05.10") });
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
  const t = cari(nilaiInspeksi(masukan({ cekBerangkat: kurang }), A), "tekanan_ban")!;
  assert.equal(t.tingkat, "perhatian"); // (75-60)/75 = 20%
  assert.match(t.judul, /20%/);
  const aman = cek({ tekananBan: [{ posisi: "DKI", psi: 70 }, { posisi: "BKI_LUAR", psi: 75 }] });
  assert.equal(cari(nilaiInspeksi(masukan({ cekBerangkat: aman }), A), "tekanan_ban")!.tingkat, "baik");
  assert.equal(cari(nilaiInspeksi(masukan({ cekBerangkat: cek() }), A), "tekanan_ban"), undefined);
});

test("bbm_datang: 1 bar info, 3 bar tidak ada", () => {
  const t = cari(nilaiInspeksi(masukan({ cekDatang: cek({ tipe: "DATANG", fuelBar: 1 }) }), A), "bbm_datang")!;
  assert.equal(t.tingkat, "info");
  assert.equal(cari(nilaiInspeksi(masukan({ cekDatang: cek({ tipe: "DATANG", fuelBar: 3 }) }), A), "bbm_datang"), undefined);
});

test("muatan_lebih: 400 > 380 perhatian, pihak muat", () => {
  const t = cari(nilaiKendaraan(masukan({}, { muatan: 400, kapasitas: 380 }), A), "muatan_lebih")!;
  assert.equal(t.tingkat, "perhatian");
  assert.equal(t.pihak, "muat");
});

test("tiba_tanpa_inspeksi: MANUAL perhatian, INSPEKSI tidak ada", () => {
  const t = cari(nilaiInspeksi(masukan({}, { tiba: { jam: jam("09.00"), sumber: "MANUAL" } }), A), "tiba_tanpa_inspeksi")!;
  assert.equal(t.tingkat, "perhatian");
  assert.equal(t.pihak, "satpam");
  assert.equal(cari(nilaiInspeksi(masukan({}, { tiba: { jam: jam("09.00"), sumber: "INSPEKSI" } }), A), "tiba_tanpa_inspeksi"), undefined);
});

test("selisih_km: odometer 100 km vs GPS 80 km → 25% perhatian; tanpa jejak tidak ada", () => {
  // 0,72° lintang ≈ 80 km, titik [lat,lng]
  const jejak = {
    analisis: analisis(), titik: [[-7.0, 111.0], [-7.72, 111.0]] as [number, number][],
    waktu: [0, 1], kecepatan: [0, 0], final: true, adaRencana: true,
  };
  const base = { cekBerangkat: cek({ odometerKM: 1000 }), cekDatang: cek({ tipe: "DATANG", odometerKM: 1100 }) };
  const t = cari(nilaiInspeksi(masukan({ ...base, jejak }), A), "selisih_km")!;
  assert.equal(t.tingkat, "perhatian");
  assert.equal(t.pihak, "satpam");
  assert.match(t.judul, /25%/);
  assert.equal(cari(nilaiInspeksi(masukan({ ...base }), A), "selisih_km"), undefined);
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
    adaRencana: true,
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

test("ngebut: puncak 85 selama 3 mnt perhatian; puncak 92 beruntun masalah; tidak ada baik", () => {
  const seg = (puncak: number, akhir: string, sesudah = 72) => [
    { waktu: "06.00", kmj: 50 }, { waktu: "06.10", kmj: 75 }, { waktu: "06.11", kmj: puncak },
    { waktu: akhir, kmj: sesudah }, { waktu: "06.25", kmj: 40 },
  ];
  const n = (puncak: number, akhir = "06.13", sesudah = 72) =>
    cari(nilaiPerilaku(masukan({ jejak: jejakDari({}, seg(puncak, akhir, sesudah)) }), A), "ngebut")!;
  const perhatian = n(85);
  assert.equal(perhatian.tingkat, "perhatian");
  assert.equal(perhatian.pihak, "driver");
  assert.match(perhatian.judul, /85/);
  assert.match(perhatian.judul, /3 menit/);
  assert.ok(perhatian.fokus);
  assert.equal(n(92, "06.13", 91).tingkat, "masalah");
  // total >= 70 km/j selama 11 mnt (sampel rapat), puncak 80 → masalah
  const rapat = [{ waktu: "06.00", kmj: 50 }];
  for (let mnt = 10; mnt <= 21; mnt++) rapat.push({ waktu: `06.${mnt}`, kmj: mnt === 15 ? 80 : 75 });
  rapat.push({ waktu: "06.22", kmj: 40 });
  const lama = cari(nilaiPerilaku(masukan({ jejak: jejakDari({}, rapat) }), A), "ngebut")!;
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
  // awal = akhir → garis lurus 0, jarak tambahan = tempuh. Selesai = mulai + menit.
  const kj = (tempuhM: number, menit: number, menujuDrop: { id: number; nama: string; nomor: number; lat: number; lng: number }[] = []): CatatanPerjalanan => ({
    jenis: "keluar_jalur", mulai: jam("06.00"), selesai: new Date(ms("06.00") + menit * 60_000).toISOString(), menit, tempuhM, maksM: 800,
    lat: -7.6, lng: 111.6, awal: { lat: -7.6, lng: 111.6 }, akhir: { lat: -7.6, lng: 111.6 }, singgah: [], menujuDrop,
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
  const c: CatatanPerjalanan = { jenis: "sinyal_hilang", mulai: jam("06.00"), selesai: jam("06.20"), menit: 20, lompatM: 4000, lat: -7.5, lng: 111.5, awal: { lat: -7.46, lng: 111.5 } };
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

// ---- Perbaikan review: mencegah penilaian palsu terhadap driver ----

test("C1 berhenti_tanpa_catatan: singgah kandidat drop (pin meleset) tidak dihitung", () => {
  const b = berhenti("06.00", "06.40");
  const kandidatDrop = new Map([[b.mulai, { id: 1, nama: "Toko A", nomor: 1, lat: -7.5, lng: 111.5 }]]);
  const t = cari(nilaiPerilaku(masukan({ jejak: jejakDari({ berhenti: [b], kandidatDrop }) }), A), "berhenti_tanpa_catatan")!;
  assert.equal(t.tingkat, "baik");
  const tanpa = cari(nilaiPerilaku(masukan({ jejak: jejakDari({ berhenti: [b] }) }), A), "berhenti_tanpa_catatan")!;
  assert.equal(tanpa.tingkat, "perhatian");
});

test("C2 ngebut: jeda sinyal 12 mnt di antara dua titik cepat bukan waktu ngebut", () => {
  const t = cari(nilaiPerilaku(masukan({ jejak: jejakDari({}, [
    { waktu: "06.00", kmj: 75 }, { waktu: "06.01", kmj: 76 }, { waktu: "06.13", kmj: 75 }, { waktu: "06.14", kmj: 74 },
    { waktu: "06.15", kmj: 40 },
  ]) }), A), "ngebut")!;
  assert.equal(t.tingkat, "perhatian");
  assert.match(t.judul, /Ngebut 2x/);
  assert.match(t.judul, /total 2 menit/);
});

test("C2 ngebut: jeda sampel di bawah ambang sinyal hilang dibatasi 5 mnt per jeda", () => {
  const t = cari(nilaiPerilaku(masukan({ jejak: jejakDari({}, [
    { waktu: "06.00", kmj: 75 }, { waktu: "06.09", kmj: 76 }, { waktu: "06.10", kmj: 40 },
  ]) }), A), "ngebut")!;
  assert.equal(t.tingkat, "perhatian");
  assert.match(t.judul, /total 5 menit/);
});

test("C2 ngebut: satu sampel di atas ambang masalah tidak cukup untuk masalah", () => {
  const n = (kec: number[]) =>
    cari(nilaiPerilaku(masukan({ jejak: jejakDari({}, kec.map((kmj, i) => ({ waktu: `06.0${i}`, kmj }))) }), A), "ngebut")!;
  assert.equal(n([50, 75, 120, 75, 50]).tingkat, "perhatian");
  assert.match(n([50, 75, 120, 75, 50]).judul, /puncak 120/);
  assert.equal(n([50, 95, 92, 75, 50]).tingkat, "masalah");
});

test("I3 keluar_jalur: menit tertutup Istirahat/BBM tidak dihitung; tertutup penuh = info", () => {
  const c: CatatanPerjalanan = {
    jenis: "keluar_jalur", mulai: jam("06.00"), selesai: jam("06.30"), menit: 30, tempuhM: 2000, maksM: 800,
    lat: -7.6, lng: 111.6, awal: { lat: -7.6, lng: 111.6 }, akhir: { lat: -7.6, lng: 111.6 }, singgah: [], menujuDrop: [],
  };
  const kosong = masukan().catatan;
  const n = (catatan: MasukanKesimpulan["catatan"]) =>
    cari(nilaiPerilaku(masukan({ jejak: jejakDari({ catatan: [c] }), catatan }), A), "keluar_jalur")!;
  assert.equal(n(kosong).tingkat, "masalah"); // 30 mnt > 15
  const bbm = n({ ...kosong, bbm: [{ mulai: jam("06.05"), selesai: jam("06.25") }] });
  assert.equal(bbm.tingkat, "perhatian"); // sisa 10 mnt
  assert.match(bbm.judul, /10 menit/);
  assert.match(bbm.rincian ?? "", /20 menit tertutup/);
  const penuh = n({ ...kosong, istirahat: [{ mulai: jam("05.55"), selesai: jam("06.35"), keterangan: "makan" }] });
  assert.equal(penuh.tingkat, "info");
  assert.equal(penuh.pihak, "info");
});

test("I4 keluar_jalur: dinilai dari jarak tambahan, bukan total tempuh", () => {
  // awal→akhir garis lurus ≈ 6,0 km (0,054° lintang); tempuh 7 km → tambahan ≈ 1 km
  const c: CatatanPerjalanan = {
    jenis: "keluar_jalur", mulai: jam("06.00"), selesai: jam("06.10"), menit: 10, tempuhM: 7000, maksM: 800,
    lat: -7.6, lng: 111.6, awal: { lat: -7.6, lng: 111.6 }, akhir: { lat: -7.654, lng: 111.6 }, singgah: [], menujuDrop: [],
  };
  const t = cari(nilaiPerilaku(masukan({ jejak: jejakDari({ catatan: [c] }) }), A), "keluar_jalur")!;
  assert.equal(t.tingkat, "perhatian");
  assert.match(t.judul, /tambahan 1\.0 km/);
  // tempuh lebih pendek dari garis lurus (GPS) → tambahan 0, tidak negatif
  const pendek = cari(nilaiPerilaku(masukan({ jejak: jejakDari({ catatan: [{ ...c, tempuhM: 3000 }] }) }), A), "keluar_jalur")!;
  assert.match(pendek.judul, /tambahan 0\.0 km/);
});

test("keluar_jalur: tanpa rute rencana → tidak dinilai, bukan 'Tidak keluar jalur'", () => {
  const j = { ...jejakDari(), adaRencana: false };
  const t = cari(nilaiPerilaku(masukan({ jejak: j }), A), "keluar_jalur")!;
  assert.equal(t.tingkat, "tidak_dinilai");
  assert.match(t.judul, /tidak dinilai/);
});

test("I5 tidak_didatangi: sinyal hilang melintas ≤ 1,5 km dari pin → tidak dinilai", () => {
  const m: MasalahTujuan = { jenis: "tidak_didatangi", jarakM: 5000, waktu: null, lat: -7.4, lng: 111.4 };
  // Garis jeda sinyal dari (-7.50, 111.50) ke (-7.50, 111.60); pin Toko A
  // 0,01° (≈1,1 km) di utara garis → tidak dinilai; 0,02° (≈2,2 km) → masalah.
  const sinyal: CatatanPerjalanan = {
    jenis: "sinyal_hilang", mulai: jam("06.00"), selesai: jam("06.20"), menit: 20, lompatM: 11000,
    lat: -7.5, lng: 111.6, awal: { lat: -7.5, lng: 111.5 },
  };
  const n = (pinLat: number) =>
    cari(
      nilaiPengiriman(
        masukan({
          jejak: jejakDari({ masalahPerTujuan: new Map([[1, [m]]]), catatan: [sinyal] }),
          tujuan: [{ id: 1, nomor: 1, nama: "Toko A", lat: pinLat, lng: 111.55 }],
        }),
        A
      ),
      "tidak_didatangi"
    )!;
  const dekat = n(-7.49);
  assert.equal(dekat.tingkat, "tidak_dinilai");
  assert.equal(dekat.pihak, "info");
  assert.match(dekat.judul, /tidak dinilai — sinyal GPS hilang di sekitar tujuan/);
  assert.equal(n(-7.48).tingkat, "masalah");
});

test("I6 health_check: jadwal sebelum 26 Nov 2026 WIB atau tanpa driver → tidak dinilai", () => {
  const h = (ubah: Partial<MasukanKesimpulan>, jamJadwal = jam("05.00")) =>
    cari(nilaiKendaraan(masukan({ healthCheck: null, ...ubah }, { berangkat: jam("05.10"), jamJadwal }), A), "health_check")!;
  assert.equal(h({}, "2026-11-25T16:59:00.000Z").tingkat, "tidak_dinilai"); // 25 Nov 23.59 WIB
  assert.equal(h({}, "2026-11-25T17:00:00.000Z").tingkat, "masalah"); // 26 Nov 00.00 WIB
  const tanpaDriver = h({ adaDriver: false });
  assert.equal(tanpaDriver.tingkat, "tidak_dinilai");
  assert.equal(tanpaDriver.pihak, "info");
  assert.equal(h({ adaDriver: true }).tingkat, "masalah");
});

test("I7 tiba_telat: tiba OTOMATIS tidak dinilai; MANUAL tetap dinilai", () => {
  const t = (sumber: "INSPEKSI" | "MANUAL" | "OTOMATIS") =>
    cari(nilaiWaktu(masukan({}, { estimasiKembali: jam("09.00"), tiba: { jam: jam("11.00"), sumber } }), A), "tiba_telat")!;
  assert.equal(t("OTOMATIS").tingkat, "tidak_dinilai");
  assert.match(t("OTOMATIS").judul, /otomatis, tidak dinilai/);
  assert.equal(t("MANUAL").tingkat, "masalah");
  assert.equal(t("INSPEKSI").tingkat, "masalah");
});

test("I8 selisih_km: ada sinyal hilang → tidak dinilai", () => {
  const sinyal: CatatanPerjalanan = {
    jenis: "sinyal_hilang", mulai: jam("06.00"), selesai: jam("06.20"), menit: 20, lompatM: 4000,
    lat: -7.5, lng: 111.5, awal: { lat: -7.46, lng: 111.5 },
  };
  const jejak = {
    analisis: analisis({ catatan: [sinyal] }), titik: [[-7.0, 111.0], [-7.72, 111.0]] as [number, number][],
    waktu: [0, 1], kecepatan: [0, 0], final: true, adaRencana: true,
  };
  const t = cari(nilaiInspeksi(masukan({ cekBerangkat: cek({ odometerKM: 1000 }), cekDatang: cek({ tipe: "DATANG", odometerKM: 1100 }), jejak }), A), "selisih_km")!;
  assert.equal(t.tingkat, "tidak_dinilai");
  assert.equal(t.pihak, "info");
});

test("durasi tunggu/muat negatif → tidak dinilai", () => {
  const w = nilaiWaktu(masukan({}, { mulaiMuat: jam("05.30"), selesaiMuat: jam("05.20"), berangkat: jam("05.10") }), A);
  assert.equal(cari(w, "tunggu_berangkat")!.tingkat, "tidak_dinilai");
  assert.equal(cari(w, "lama_muat")!.tingkat, "tidak_dinilai");
});

// ---- Inspeksi kendaraan ----


test("cek_berangkat: berangkat tanpa cek = masalah satpam; ada cek = baik; belum berangkat tanpa cek = tidak ada", () => {
  const tanpa = cari(nilaiInspeksi(masukan({}, { berangkat: jam("05.20") }), A), "cek_berangkat")!;
  assert.equal(tanpa.tingkat, "masalah");
  assert.equal(tanpa.pihak, "satpam");
  assert.equal(tanpa.bahasan, "inspeksi");
  assert.equal(cari(nilaiInspeksi(masukan({ cekBerangkat: cek() }, { berangkat: jam("05.20") }), A), "cek_berangkat")!.tingkat, "baik");
  assert.equal(cari(nilaiInspeksi(masukan(), A), "cek_berangkat"), undefined);
});

test("foto_inspeksi: foto kurang = perhatian dengan nama foto; foto ban hanya wajib bila tekanan ban dicatat", () => {
  const kurang = cari(nilaiInspeksi(masukan({ cekBerangkat: cek({ photos: fotoLengkap("BERANGKAT").slice(0, 4) }) }), A), "foto_inspeksi")!;
  assert.equal(kurang.tingkat, "perhatian");
  assert.match(kurang.judul, /kurang 2 foto \(Muatan, Kabin\)/);
  const lamaTanpaBan = cari(nilaiInspeksi(masukan({ cekBerangkat: cek({ photos: fotoLengkap("BERANGKAT") }) }), A), "foto_inspeksi")!;
  assert.equal(lamaTanpaBan.tingkat, "baik");
  const banTanpaFoto = cari(
    nilaiInspeksi(masukan({ cekBerangkat: cek({ photos: fotoLengkap("BERANGKAT"), tekananBan: [{ posisi: "DKI", psi: 70 }] }) }), A),
    "foto_inspeksi"
  )!;
  assert.match(banTanpaFoto.judul, /Ban/);
  const datang = nilaiInspeksi(masukan({ cekDatang: cek({ tipe: "DATANG", photos: fotoLengkap("DATANG") }) }), A).filter((t) => t.kode === "foto_inspeksi");
  assert.equal(datang.length, 1);
  assert.match(datang[0].judul, /Cek Datang lengkap/);
});

test("muatan_cek: hitungan satpam beda dari rencana = perhatian pihak muat", () => {
  const beda = cari(nilaiInspeksi(masukan({ cekBerangkat: cek({ muatanQty: 95 }) }, { muatan: 100 }), A), "muatan_cek")!;
  assert.equal(beda.tingkat, "perhatian");
  assert.equal(beda.pihak, "muat");
  assert.match(beda.judul, /95 kantong, rencana 100 \(-5\)/);
  assert.equal(cari(nilaiInspeksi(masukan({ cekBerangkat: cek({ muatanQty: 100 }) }, { muatan: 100 }), A), "muatan_cek")!.tingkat, "baik");
  // 5 KG setengah kantong: rencana 319,5 vs satpam 320 → sesuai.
  assert.equal(cari(nilaiInspeksi(masukan({ cekBerangkat: cek({ muatanQty: 320 }) }, { muatan: 319.5 }), A), "muatan_cek")!.tingkat, "baik");
});

test("bbm_berangkat: 0 bar perhatian driver, 1 bar tidak ada (bawaan)", () => {
  const t = cari(nilaiInspeksi(masukan({ cekBerangkat: cek({ fuelBar: 0 }) }), A), "bbm_berangkat")!;
  assert.equal(t.tingkat, "perhatian");
  assert.equal(t.pihak, "driver");
  assert.equal(cari(nilaiInspeksi(masukan({ cekBerangkat: cek({ fuelBar: 1 }) }), A), "bbm_berangkat"), undefined);
});

test("odometer_mundur: perhatian satpam dan selisih_km tidak dihitung", () => {
  const jejak = jejakDari({});
  const m = masukan({
    cekBerangkat: cek({ odometerKM: 1000 }),
    cekDatang: cek({ tipe: "DATANG", odometerKM: 900 }),
    jejak: { ...jejak, titik: [[-7.8, 111.4], [-7.9, 111.5]] } as MasukanKesimpulan["jejak"],
  });
  const t = nilaiInspeksi(m, A);
  assert.equal(cari(t, "odometer_mundur")!.tingkat, "perhatian");
  assert.equal(cari(t, "selisih_km"), undefined);
});

test("catatan_satpam: remark Cek Datang jadi info dengan rincian", () => {
  const t = cari(nilaiInspeksi(masukan({ cekDatang: cek({ tipe: "DATANG", remark: "  Driver beda  " }) }), A), "catatan_satpam")!;
  assert.equal(t.tingkat, "info");
  assert.equal(t.rincian, "Driver beda");
  assert.equal(cari(nilaiInspeksi(masukan({ cekDatang: cek({ tipe: "DATANG", remark: " " }) }), A), "catatan_satpam"), undefined);
});
