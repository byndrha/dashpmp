import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bedaRealisasi,
  bolehBatalSelesaiMuat,
  bolehUbahIsi,
  denganUlangBentrok,
  hitungSamakanQty,
  perluHitungTotal,
  idDetailBerikut,
  perjalananRit,
  terapkanUrutan,
  titikRencana,
  versiPesanan,
  versiRit,
} from "@/lib/validasi-rute-es-balok/aturan";
import { KATEGORI_ALASAN, KODE_ERP_ALASAN } from "@/lib/validasi-rute-es-balok/alasan";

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
