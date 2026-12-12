import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bedaRealisasi,
  bolehBatalSelesaiMuat,
  bolehUbahIsi,
  denganUlangBentrok,
  hitungSamakanQty,
  perluHitungTotal,
  rencanaUbahKru,
  idDetailBerikut,
  perjalananRit,
  terapkanUrutan,
  titikRencana,
  versiPesanan,
  versiRit,
} from "@/lib/validasi-rute-es-balok/aturan";
import { KATEGORI_ALASAN, KODE_ERP_ALASAN } from "@/lib/validasi-rute-es-balok/alasan";
import { masukanAnalisis, teksBagikan } from "@/lib/validasi-rute-es-balok/susun";
import { jalurPenjualanEsBalok, masukanKesimpulanEsBalok, nilaiKesimpulanEsBalok, saringTemuanEsBalok } from "@/lib/validasi-rute-es-balok/kesimpulan";
import { nilaiKesimpulan } from "@/lib/kesimpulan/aturan";
import { AMBANG_BAWAAN } from "@/lib/kesimpulan/ambang";
import type { Temuan } from "@/lib/kesimpulan/tipe";
import type { PesananValidasi, RitValidasi } from "@/lib/queries/validasi-rute-es-balok";

// Fixture bersama: rit "AE 9374 US" kapasitas 250, n pesanan Kecil 10 / Besar 5
// (pesanan = realisasi), tanpa Selesai Muat / catatan.
function ritContoh(n = 2): RitValidasi {
  const pesanan: PesananValidasi[] = Array.from({ length: n }, (_, i) => ({
    id: `01${100 + i}`,
    noDokumen: `PSN/${100 + i}`,
    agenId: `AG${i + 1}`,
    agen: `Agen ${i + 1}`,
    wilayah: i === 0 ? "Ponorogo" : null,
    catatan: null,
    kecilPesanan: 10,
    besarPesanan: 5,
    kecilRealisasi: 10,
    besarRealisasi: 5,
    kecilHarga: 7700,
    besarHarga: 15400,
    jumlahTotal: 154000,
    jumlahPesanan: 15,
    kecilTotal: 77000,
    besarTotal: 77000,
    kecilRetur: 0,
    besarRetur: 0,
    pembayaran: 0,
    alasanErp: null,
    setara: 20,
    versi: `v${i}`,
    urutan: null,
    salinan: null,
    alasan: null,
  }));
  return {
    id: "01RIT1",
    noDokumen: "PJD/2026/12/0001",
    nomor: "DO/0001",
    tanggal: "2026-12-13",
    kendaraanId: "K1",
    kendaraanNama: "AE 9374 US",
    kapasitas: 250,
    sopirId: "S1",
    sopir: "Budi",
    kernetId: null,
    kernet: null,
    catatanErp: null,
    pesanan,
    versi: "versi-rit",
    selesaiMuat: null,
    catatan: null,
    urutanRit: ["01RIT1"],
    ritLainHariIni: [],
  };
}

test("samakan qty menghitung total dari realisasi × harga", () => {
  const h = hitungSamakanQty({ kecilPesanan: 0, besarPesanan: 0, kecilRealisasi: 0, besarRealisasi: 120, kecilHarga: 7700, besarHarga: 15400, jumlahTotal: 0 });
  assert.deepEqual([h.kecil, h.besar, h.jumlah, h.kecilTotal, h.besarTotal, h.jumlahTotal, h.totalLama, h.berubah], [0, 120, 120, 0, 1848000, 1848000, 0, true]);
});
test("samakan qty dengan NULL = 0 dan tidak berubah bila sama", () => {
  const h = hitungSamakanQty({ kecilPesanan: 2, besarPesanan: null, kecilRealisasi: 2, besarRealisasi: null, kecilHarga: null, besarHarga: 10320, jumlahTotal: 0 });
  assert.equal(h.jumlahTotal, 0); assert.equal(h.berubah, false); assert.ok(!Number.isNaN(h.kecilTotal));
});
test("bedaRealisasi", () => {
  assert.equal(bedaRealisasi({ kecilPesanan: 110, besarPesanan: 20, kecilRealisasi: 110, besarRealisasi: 20, kecilHarga: 1, besarHarga: 1, jumlahTotal: 0 }), false);
  assert.equal(bedaRealisasi({ kecilPesanan: 110, besarPesanan: null, kecilRealisasi: 100, besarRealisasi: null, kecilHarga: 1, besarHarga: 1, jumlahTotal: 0 }), true);
  assert.equal(bedaRealisasi({ kecilPesanan: null, besarPesanan: 0, kecilRealisasi: 0, besarRealisasi: null, kecilHarga: 1, besarHarga: 1, jumlahTotal: 0 }), false);
});
test("idDetailBerikut", () => {
  assert.equal(idDetailBerikut(436241), "01436242");
  assert.equal(idDetailBerikut(null), "011");
  assert.equal(idDetailBerikut(BigInt("9007199254740993")), "019007199254740994");
});
test("denganUlangBentrok mengulang pada 2627 lalu menyerah", async () => {
  let n = 0;
  assert.equal(await denganUlangBentrok(async () => { if (++n < 3) throw Object.assign(new Error("dup"), { number: 2627 }); return "ok"; }), "ok");
  await assert.rejects(denganUlangBentrok(async () => { throw Object.assign(new Error("dup"), { number: 2627 }); }, 2));
  await assert.rejects(denganUlangBentrok(async () => { throw Object.assign(new Error("lain"), { number: 547 }); }), /lain/);
});
test("denganUlangBentrok tidak mengulang galat selain 2627", async () => {
  let n = 0;
  await assert.rejects(denganUlangBentrok(async () => { n++; throw Object.assign(new Error("lain"), { number: 547 }); }));
  assert.equal(n, 1);
});
test("versiRit berubah bila detail berubah, stabil terhadap urutan masukan", () => {
  const a = [{ id: "012", aktif: true, ritId: "01a", stempel: "x" }, { id: "011", aktif: true, ritId: "01a", stempel: "y" }];
  assert.equal(versiRit("2026-12-12T10:00:00.000Z", a), versiRit("2026-12-12T10:00:00.000Z", [...a].reverse()));
  assert.notEqual(versiRit("2026-12-12T10:00:00.000Z", a), versiRit("2026-12-12T10:00:00.000Z", [{ ...a[0], aktif: false }, a[1]]));
});
test("versiPesanan berubah bila modified atau qty/harga berubah", () => {
  const p = { modified: "2026-12-12T10:00:00.000Z", kecilPesanan: 1, besarPesanan: 2, kecilRealisasi: 1, besarRealisasi: 2, kecilHarga: 10, besarHarga: 20, jumlahTotal: 50 };
  assert.equal(versiPesanan(p), versiPesanan({ ...p }));
  assert.notEqual(versiPesanan(p), versiPesanan({ ...p, modified: null }));
  assert.notEqual(versiPesanan(p), versiPesanan({ ...p, besarRealisasi: 3 }));
  assert.notEqual(versiPesanan(p), versiPesanan({ ...p, kecilHarga: 11 }));
  assert.notEqual(versiPesanan(p), versiPesanan({ ...p, jumlahTotal: 51 }));
});
test("terapkanUrutan: tersimpan dulu, sisanya di belakang", () => {
  const r = terapkanUrutan([{ id: "a" }, { id: "b" }, { id: "c" }], [{ pemesananId: "c", urutan: 1, terkunci: false, urutanSebelum: null }, { pemesananId: "a", urutan: 2, terkunci: true, urutanSebelum: 1 }]);
  assert.deepEqual(r.map((x) => x.id), ["c", "a", "b"]);
});
test("titikRencana kosong tanpa pin", () => {
  assert.deepEqual(titikRencana({ lat: 1, lng: 1 }, [null, null]), []);
  assert.equal(titikRencana({ lat: 1, lng: 1 }, [{ lat: 2, lng: 2 }, null]).length, 3);
  assert.deepEqual(titikRencana(null, [{ lat: 2, lng: 2 }]), []);
});
test("perjalananRit memasangkan menurut indeks", () => {
  assert.equal(perjalananRit(["p1", "p2"], ["r1", "r2", "r3"], "r2"), "p2");
  assert.equal(perjalananRit(["p1"], ["r1", "r2"], "r2"), null);
  assert.equal(perjalananRit(["p1"], ["r1"], "tak-ada"), null);
});
test("selesai muat mengunci isi; batal hanya sebelum keluar pabrik", () => {
  assert.equal(bolehUbahIsi(true), false); assert.equal(bolehUbahIsi(false), true);
  assert.equal(bolehBatalSelesaiMuat(true), false); assert.equal(bolehBatalSelesaiMuat(false), true);
});
test("kategori alasan", () => {
  assert.deepEqual(KATEGORI_ALASAN.map((k) => k.kode), ["mitra_minta_kurang", "mitra_minta_tambah", "stok_kurang", "rusak", "salah_input", "lainnya"]);
  assert.deepEqual(KATEGORI_ALASAN.filter((k) => k.wajibTeks).map((k) => k.kode), ["lainnya"]);
  assert.ok(Object.values(KODE_ERP_ALASAN).every((v) => v === null));
});

test("perluHitungTotal hanya bila JumlahTotal lama terisi bukan nol", () => {
  assert.equal(perluHitungTotal(null), false);
  assert.equal(perluHitungTotal(0), false);
  assert.equal(perluHitungTotal(Number.NaN), false);
  assert.equal(perluHitungTotal(15980), true);
  assert.equal(perluHitungTotal(-100), true);
});

test("samakan qty: total 0 di ERP tidak dihitung, jadi hanya beda total → tidak berubah", () => {
  const h = hitungSamakanQty({ kecilPesanan: 2, besarPesanan: 0, jumlahPesanan: 2, kecilRealisasi: 2, besarRealisasi: 0, kecilHarga: 7990, besarHarga: 15980, jumlahTotal: 0, kecilTotal: 0, besarTotal: 0 });
  assert.equal(h.hitungTotal, false);
  assert.equal(h.jumlahTotal, 15980);
  assert.equal(h.berubah, false);
});

test("samakan qty: JumlahPesanan beda / total terisi tapi salah → berubah", () => {
  const dasar = { kecilPesanan: 2, besarPesanan: 0, kecilRealisasi: 2, besarRealisasi: 0, kecilHarga: 7990, besarHarga: 15980 };
  assert.equal(hitungSamakanQty({ ...dasar, jumlahPesanan: 3, jumlahTotal: 0 }).berubah, true);
  assert.equal(hitungSamakanQty({ ...dasar, jumlahPesanan: 2, jumlahTotal: 20000 }).berubah, true);
  assert.equal(hitungSamakanQty({ ...dasar, jumlahPesanan: 2, jumlahTotal: 15980, kecilTotal: 15980, besarTotal: 0 }).berubah, false);
  assert.equal(hitungSamakanQty({ ...dasar, jumlahPesanan: 2, jumlahTotal: 15980, kecilTotal: 0, besarTotal: 15980 }).berubah, true);
});

test("masukanAnalisis null tanpa perjalanan; hanya tujuan ber-pin", () => {
  assert.equal(masukanAnalisis({ pesanan: [], pin: {}, jejak: [], perjalanan: null, pabrik: null, rencana: null }), null);
  const m = masukanAnalisis({ pesanan: [{ id: "0101", agen: "A", agenId: "x" }, { id: "0102", agen: "B", agenId: "y" }], pin: { x: { lat: -7.8, lng: 111.4 } }, jejak: [{ lat: -7.8, lng: 111.4, t: 1000, spd: 0 }], perjalanan: { keluar: 0, kembali: 5000, keluarSebelumAwal: false, berhenti: [], jarakKm: 1 }, pabrik: { lat: -7.9, lng: 111.5 }, rencana: null })!;
  assert.deepEqual(m.tujuan.map((t) => t.id), [101]); assert.equal(m.final, true);
});

test("masukanAnalisis: jendela jejak, berhenti dibulatkan, rencana [lng,lat] → {lat,lng}, nomor = nomor kartu", () => {
  const m = masukanAnalisis({
    pesanan: [{ id: "0101", agen: "A", agenId: null }, { id: "0102", agen: "B", agenId: "y" }],
    pin: { y: { lat: -7.8, lng: 111.4 } },
    jejak: [
      { lat: 1, lng: 1, t: 600_000 - 5 * 60_000 - 1, spd: 0 },
      { lat: 2, lng: 2, t: 600_000 - 5 * 60_000, spd: 10 },
      { lat: 3, lng: 3, t: 700_000, spd: null },
    ],
    perjalanan: { keluar: 600_000, kembali: null, keluarSebelumAwal: false, berhenti: [{ mulai: 0, selesai: 150_000, lat: 5, lng: 6 }], jarakKm: 1 },
    pabrik: null,
    rencana: [[111.5, -7.9], [111.4, -7.8]],
  })!;
  assert.deepEqual(m.titik, [[2, 2], [3, 3]]);
  assert.deepEqual(m.waktu, [300_000, 700_000]);
  assert.deepEqual(m.kecepatan, [10, null]);
  assert.equal(m.berhenti[0].menit, 3);
  assert.equal(m.berhenti[0].mulai, new Date(0).toISOString());
  assert.deepEqual(m.rencana, [{ lat: -7.9, lng: 111.5 }, { lat: -7.8, lng: 111.4 }]);
  assert.deepEqual(m.tujuan.map((t) => [t.id, t.nomor]), [[102, 2]]);
  assert.equal(m.final, false);
});

test("teksBagikan memuat baris tujuan bernomor", () => {
  const t = teksBagikan({ rit: ritContoh(2), perjalanan: null, rencanaKm: null });
  assert.match(t, /^1\. /m); assert.match(t, /^2\. /m); assert.match(t, /^Muatan: /m);
});

test("teksBagikan: baris persis", () => {
  const keluar = Date.parse("2026-12-13T08:05:00+07:00");
  const t = teksBagikan({
    rit: { ...ritContoh(2), kernet: "Andi" },
    perjalanan: { keluar, kembali: null, keluarSebelumAwal: false, berhenti: [], jarakKm: 0 },
    rencanaKm: 12.5,
  });
  assert.deepEqual(t.split("\n"), [
    "Validasi Rute — AE 9374 US · Rit DO DO/0001 · 13 Des 2026",
    "Sopir: Budi · Andi",
    "Muatan: 40 / 250 balok setara",
    "1. Agen 1 — Kecil 10 · Besar 5 (Ponorogo)",
    "2. Agen 2 — Kecil 10 · Besar 5",
    "Jarak rencana: 12,5 km",
    "Keluar 08.05 · Kembali -",
  ]);
  const tanpa = teksBagikan({ rit: { ...ritContoh(1), sopir: null, kapasitas: null }, perjalanan: null, rencanaKm: null }).split("\n");
  assert.equal(tanpa[1], "Sopir: -");
  assert.equal(tanpa[2], "Muatan: 20 / - balok setara");
  assert.equal(tanpa.length, 4);
});

test("saringTemuanEsBalok membuang inspeksi & satpam", () => {
  const t = [{ bahasan: "inspeksi", pihak: "satpam" }, { bahasan: "perilaku", pihak: "driver" }] as unknown as Temuan[];
  assert.equal(saringTemuanEsBalok(t).length, 1);
});

test("kesimpulan Es Balok tanpa perjalanan tidak melempar", () => {
  const k = nilaiKesimpulan(
    masukanKesimpulanEsBalok({ rit: ritContoh(2), perjalanan: null, analisis: null, masukanAnalisis: null, rencana: null, sekarang: "2026-12-12T10:00:00.000Z" }),
    AMBANG_BAWAAN
  );
  assert.ok(Array.isArray(k.temuan));
  assert.equal(k.status, "belum_berangkat");
});

test("masukanKesimpulanEsBalok: jadwal, muatan, estimasi, tiba", () => {
  const keluar = Date.parse("2026-12-13T08:00:00+07:00");
  const kembali = Date.parse("2026-12-13T11:00:00+07:00");
  const m = masukanKesimpulanEsBalok({
    rit: { ...ritContoh(2), selesaiMuat: { olehNama: "A", pada: "2026-12-13T00:50:00.000Z" } },
    perjalanan: { keluar, kembali, keluarSebelumAwal: false, berhenti: [], jarakKm: 0 },
    analisis: null,
    masukanAnalisis: null,
    rencana: { durasiMenit: 90 },
    sekarang: "2026-12-13T05:00:00.000Z",
  });
  assert.equal(m.jadwal.berangkat, new Date(keluar).toISOString());
  assert.equal(m.jadwal.jamJadwal, new Date(keluar).toISOString());
  assert.equal(m.jadwal.selesaiMuat, "2026-12-13T00:50:00.000Z");
  assert.equal(m.jadwal.mulaiMuat, null);
  assert.equal(m.jadwal.estimasiKembali, new Date(keluar + 90 * 60_000).toISOString());
  assert.deepEqual(m.jadwal.tiba, { jam: new Date(kembali).toISOString(), sumber: "OTOMATIS" });
  assert.equal(m.jadwal.muatan, 40);
  assert.equal(m.jadwal.kapasitas, 250);
  assert.equal(m.jadwal.retur, 0);
  assert.equal(m.adaDriver, false);
  assert.equal(m.jumlahBan, 6);
  assert.equal(m.jejak, null);
  assert.deepEqual(m.catatan, { istirahat: [], bbm: [], sos: [], terkendala: [] });
});

test("masukanKesimpulanEsBalok: belum berangkat memakai 00.00 WIB tanggal rit; retur dihitung setara", () => {
  const rit = ritContoh(1);
  rit.pesanan[0].kecilRetur = 2;
  rit.pesanan[0].besarRetur = 1;
  const m = masukanKesimpulanEsBalok({ rit, perjalanan: null, analisis: null, masukanAnalisis: null, rencana: null, sekarang: "2026-12-13T01:00:00.000Z" });
  assert.equal(m.jadwal.jamJadwal, "2026-12-12T17:00:00.000Z");
  assert.equal(m.jadwal.berangkat, null);
  assert.equal(m.jadwal.estimasiKembali, null);
  assert.equal(m.jadwal.tiba, null);
  assert.equal(m.jadwal.retur, 4);
});

test("jalurPenjualanEsBalok: jejak dulu, rencana sebagai cadangan, dikurangi merata", () => {
  const j = jalurPenjualanEsBalok({ titik: [[1, 2], [3, 4]], waktu: [10, 20] }, [[9, 9], [8, 8]]);
  assert.deepEqual(j.jalur, [{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }]);
  assert.deepEqual(j.waktu, [10, 20]);
  const r = jalurPenjualanEsBalok(null, [[111, -7], [112, -8]]);
  assert.deepEqual(r.jalur, [{ lat: -7, lng: 111 }, { lat: -8, lng: 112 }]);
  assert.deepEqual(r.waktu, [null, null]);
  const besar = Array.from({ length: 4000 }, (_, i): [number, number] => [i, i]);
  const k = jalurPenjualanEsBalok({ titik: besar, waktu: besar.map((_, i) => i) }, null);
  assert.equal(k.jalur.length, 1500);
  assert.equal(k.jalur[0].lat, 0);
  assert.equal(k.jalur[1499].lat, 3999);
  assert.equal(k.waktu.length, 1500);
  assert.deepEqual(jalurPenjualanEsBalok(null, null), { jalur: [], waktu: [] });
});

test("nilaiKesimpulanEsBalok: rit sudah berangkat dan bersih tidak bermasalah; health check tanpa driver dibuang", () => {
  const keluar = Date.parse("2026-12-13T08:00:00+07:00");
  const m = masukanKesimpulanEsBalok({
    rit: ritContoh(2),
    perjalanan: { keluar, kembali: null, keluarSebelumAwal: false, berhenti: [], jarakKm: 0 },
    analisis: null,
    masukanAnalisis: null,
    rencana: null,
    sekarang: "2026-12-13T02:00:00.000Z",
  });
  assert.equal(nilaiKesimpulan(m, AMBANG_BAWAAN).status, "bermasalah"); // sebelum disaring: cek berangkat satpam
  const k = nilaiKesimpulanEsBalok(m, AMBANG_BAWAAN);
  assert.notEqual(k.status, "bermasalah");
  assert.ok(!k.temuan.some((t) => t.kode === "health_check" || t.bahasan === "inspeksi"));
  assert.equal(
    nilaiKesimpulanEsBalok(masukanKesimpulanEsBalok({ rit: ritContoh(1), perjalanan: null, analisis: null, masukanAnalisis: null, rencana: null, sekarang: "2026-12-13T01:00:00.000Z" }), AMBANG_BAWAAN).status,
    "belum_berangkat"
  );
});

test("rencanaUbahKru: kru lama tak diganti tidak dicek; trim; bentrok hanya bila ada yang diganti", () => {
  // Hanya catatan berubah: sopir lama (mungkin nonaktif) dikirim ulang apa adanya.
  assert.deepEqual(rencanaUbahKru({ sopirId: "0122 ", kernetId: "" }, { sopirId: "0122", kernetId: null }), {
    sopirGanti: false, kernetGanti: false, perluCek: [], bentrok: false,
  });
  // Ganti kernet saja → hanya kernet dicek.
  assert.deepEqual(rencanaUbahKru({ sopirId: "0122", kernetId: null }, { sopirId: "0122", kernetId: "0150" }).perluCek, ["0150"]);
  // Data lama sopir = kernet dibiarkan → bukan bentrok; mengganti salah satu jadi sama → bentrok.
  assert.equal(rencanaUbahKru({ sopirId: "01", kernetId: "01" }, { sopirId: "01", kernetId: "01" }).bentrok, false);
  assert.equal(rencanaUbahKru({ sopirId: "01", kernetId: "02" }, { sopirId: "01", kernetId: "01" }).bentrok, true);
});
