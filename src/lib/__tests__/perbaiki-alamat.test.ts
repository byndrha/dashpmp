import { test } from "node:test";
import assert from "node:assert/strict";
import data from "../../data/wilayah-jawa.json";
import {
  bangunIndeks,
  kunciKabupaten,
  preferensiDariWilayah,
  sarankanAlamat,
  usulanTeksAlamat,
  type DataWilayah,
} from "../perbaiki-alamat";

// Contoh nyata Wilayah ERP Es Balok (diperiksa 2026-12-14).
const idx = bangunIndeks(data as unknown as DataWilayah);
const WIL_PUTRA = [
  "PONOROGO", "MADIUN", "PACITAN", "TUBAN", "PRIGI", "TRENGGALEK", "NGAWI", "POPOH", "SRAGEN", "NGANJUK", "MAOSPATI",
  "BANARAN", "PURWANTORO", "CARUBAN", "PAGOTAN", "WALIKUKUN", "KERTOSONO", "BARAT", "MAGETAN", "GORANG - GARENG",
  "JATISRONO", "JIWAN", "KEDUNG MIRI", "JOGJA", "LAMONGAN", "SAWOO", "DOLOPO", "MLILIR",
];
const WIL_PERSADA = [
  "Tambakboyo", "Brondong", "Sarang", "Rembang", "Kragan", "Palang", "Tuban", "Lamongan", "Jenu", "Bulu", "Glondong",
  "Weru", "Bojonegoro", "Ponorogo", "Gresik", "Luwes", "Plumpang", "Bonang", "TPI Weru",
];
const P_PUTRA = preferensiDariWilayah(idx, WIL_PUTRA);
const P_PERSADA = preferensiDariWilayah(idx, WIL_PERSADA);

function saran(alamat: string, wilayah: string, pref = P_PUTRA) {
  return sarankanAlamat(idx, [alamat, wilayah], pref);
}

test("data wilayah lengkap: Jatim+Jateng+DIY", () => {
  assert.equal(idx.data.kab.length, 78);
  assert.ok(idx.data.desa.length > 17_000);
});

test("Wilayah = nama kecamatan → kabupatennya (MAOSPATI → Magetan)", () => {
  const h = saran("", "MAOSPATI");
  assert.equal(h.terbaik?.kabupaten, "Kabupaten Magetan");
  assert.equal(h.terbaik?.kecamatan, "Maospati");
});

test("Alamat lebih diutamakan dari Wilayah ERP (BARAT di wilayah MAOSPATI)", () => {
  const h = saran("BARAT", "MAOSPATI");
  assert.equal(h.terbaik?.kabupaten, "Kabupaten Magetan");
  assert.equal(h.terbaik?.kecamatan, "Barat");
  assert.ok(h.kandidat.some((k) => k.kecamatan === "Maospati"), "Maospati tetap jadi kandidat");
});

test("Wilayah = nama desa → desa, kecamatan, kabupaten (PRIGI, WALIKUKUN)", () => {
  const prigi = saran("PRIGI", "PRIGI");
  assert.deepEqual([prigi.terbaik?.kabupaten, prigi.terbaik?.kecamatan, prigi.terbaik?.desa], ["Kabupaten Trenggalek", "Watulimo", "Prigi"]);
  assert.equal(prigi.yakin, "tinggi");
  const wk = saran("", "WALIKUKUN");
  assert.deepEqual([wk.terbaik?.kabupaten, wk.terbaik?.kecamatan], ["Kabupaten Ngawi", "Widodaren"]);
});

test("alias tempat populer (POPOH, JOGJA, CARUBAN)", () => {
  assert.equal(saran("POPOH", "POPOH").terbaik?.kabupaten, "Kabupaten Tulungagung");
  assert.equal(saran("", "JOGJA").terbaik?.kabupaten, "Kota Yogyakarta");
  assert.equal(saran("", "CARUBAN").terbaik?.kecamatan, "Mejayan");
});

test("nama kabupaten saja: kecamatan hanya dugaan, tidak 'tinggi'", () => {
  const h = saran("TAMPERAN", "PACITAN");
  assert.equal(h.terbaik?.kabupaten, "Kabupaten Pacitan");
  assert.equal(h.terbaik?.kecamatanDugaan, true);
  assert.notEqual(h.yakin, "tinggi");
  // Madiun: Kabupaten diutamakan dari Kota, Kota tetap kandidat.
  const m = saran("MADIUN", "MADIUN");
  assert.equal(m.terbaik?.kabupaten, "Kabupaten Madiun");
  assert.ok(m.kandidat.some((k) => k.kabupaten === "Kota Madiun"));
});

test("dusun dalam alamat + kabupaten: kecamatan dari kata di alamat (DUSUN PALANG SELATAN, TUBAN)", () => {
  const h = saran("DUSUN PALANG SELATAN ", "TUBAN");
  assert.deepEqual([h.terbaik?.kabupaten, h.terbaik?.kecamatan], ["Kabupaten Tuban", "Palang"]);
});

test("nama ganda dipecah wilayah layanan PT (PMPersada: Weru → Paciran, Bulu → Rembang)", () => {
  const weru = saran("Weru", "Weru", P_PERSADA);
  assert.deepEqual([weru.terbaik?.kabupaten, weru.terbaik?.kecamatan, weru.terbaik?.desa], ["Kabupaten Lamongan", "Paciran", "Weru"]);
  assert.ok(weru.kandidat.some((k) => k.kabupaten === "Kabupaten Sukoharjo"), "Sukoharjo tetap jadi kandidat");
  assert.equal(saran("Bulu", "Bulu", P_PERSADA).terbaik?.kabupaten, "Kabupaten Rembang");
  assert.equal(saran("", "TPI Weru", P_PERSADA).terbaik?.kecamatan, "Paciran");
});

test("potongan kata dari teks panjang tidak 'tinggi' (KEDUNG MIRI)", () => {
  assert.notEqual(saran("", "KEDUNG MIRI").yakin, "tinggi");
});

test("tidak dikenal → tanpa saran, keyakinan rendah", () => {
  const h = saran("Luwes", "Luwes", P_PERSADA);
  assert.equal(h.terbaik, null);
  assert.equal(h.yakin, "rendah");
});

test("preferensi: kabupaten yang disebut langsung = utama, dari kecamatan unik = turunan", () => {
  assert.ok(P_PUTRA.utama.has("PONOROGO"));
  assert.ok(P_PUTRA.utama.has("MAGETAN"));
  assert.ok(P_PUTRA.turunan.has("WONOGIRI")); // Purwantoro, Jatisrono
  assert.ok(!P_PUTRA.turunan.has("MAGETAN"));
  assert.equal(kunciKabupaten("Kota Madiun"), "MADIUN");
});

test("usulan teks Alamat: nama saja → Desa X; alamat berketerangan tidak diubah", () => {
  const s = saran("PRIGI", "PRIGI").terbaik!;
  assert.equal(usulanTeksAlamat("PRIGI", s, "PRIGI"), "Desa Prigi");
  assert.equal(usulanTeksAlamat("Jl. Raya Prigi No. 5", s, "PRIGI"), "Jl. Raya Prigi No. 5");
  const t = saran("TAMPERAN", "PACITAN").terbaik!;
  assert.equal(usulanTeksAlamat("TAMPERAN", t, "PACITAN"), "TAMPERAN");
});
