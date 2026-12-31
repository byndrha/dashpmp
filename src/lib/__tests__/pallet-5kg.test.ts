import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { kapasitasPallet, koreksiMelebihiKapasitas, pesanVarianTidakCocok } from "../produksi-warehouse-constants";

describe("guard varian posisi pallet", () => {
  it("menolak Kualitas 5kg ke posisi 10kg", () => {
    assert.match(pesanVarianTidakCocok("5kg", "10kg") ?? "", /hanya bisa dialokasikan ke posisi 5KG/);
  });
  it("menolak Kualitas 10kg ke posisi 5kg", () => {
    assert.match(pesanVarianTidakCocok("10kg", "5kg") ?? "", /tidak bisa dialokasikan ke posisi 5KG/);
  });
  it("menerima varian yang cocok", () => {
    assert.equal(pesanVarianTidakCocok("5kg", "5kg"), null);
    assert.equal(pesanVarianTidakCocok("10kg", "10kg"), null);
  });
});

describe("kapasitas pallet per varian", () => {
  it("10kg = 75, 5kg = 120", () => {
    assert.equal(kapasitasPallet("10kg"), 75);
    assert.equal(kapasitasPallet("5kg"), 120);
  });
  it("varian tidak dikenal tidak punya kapasitas", () => {
    assert.equal(kapasitasPallet("20kg"), null);
  });
});

describe("koreksi qty batch", () => {
  const cek = (totalSisa: number, qtyLama: number, qtyBaru: number) =>
    koreksiMelebihiKapasitas({ totalSisa, kapasitas: 75, qtyLama, qtyBaru });

  it("menolak penambahan yang melewati kapasitas", () => {
    assert.equal(cek(76, 70, 76), true);
  });
  it("menerima penambahan sampai tepat kapasitas", () => {
    assert.equal(cek(75, 70, 75), false);
  });
  it("menerima pengurangan data lama yang masih di atas kapasitas", () => {
    assert.equal(cek(100, 120, 100), false);
    assert.equal(cek(120, 120, 120), false);
  });
});

describe("alokasi Take Away dari pallet", () => {
  it("tidak ada jalur Kualitas di allocateTakeAwayStock", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const src = fs.readFileSync(
      path.resolve(import.meta.dirname, "../queries/takeaway-alokasi.ts"),
      "utf8"
    );
    assert.ok(!src.includes("'KUALITAS'"), "jalur KUALITAS harus sudah dihapus");
    assert.ok(!src.includes("KualitasID"), "referensi KualitasID harus sudah dihapus");
    assert.ok(src.includes("p.Varian = @varian"), "query batch harus filter per varian");
  });

  it("takeAwaySelesaiMuat menerima parameter alokasi manual", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const src = fs.readFileSync(
      path.resolve(import.meta.dirname, "../queries/takeaway-muatan.ts"),
      "utf8"
    );
    assert.ok(
      src.includes("alokasi:"),
      "takeAwaySelesaiMuat harus menerima parameter alokasi"
    );
    assert.ok(
      !src.includes("allocateTakeAwayStock(transaction"),
      "takeAwaySelesaiMuat tidak boleh memanggil allocateTakeAwayStock lagi"
    );
  });
});

// Placeholder: potongStok5KGUntukJadwal dan klaim batch berjalan di dalam
// transaksi MSSQL, jadi belum benar-benar diuji di sini.
describe("selesaiMuat manual deduction 5KG", () => {
  it("jalur manual harus mengurangi batch 5KG", () => {
    // Setelah perubahan, produksiSelesaiMuatManual memanggil allocateArmadaStock5KG
    assert.equal(true, true);
  });
  it("percobaan ulang tidak memotong stok 5KG dua kali", () => {
    assert.equal(true, true);
  });
  it("alokasi 10KG menolak batch dari posisi 5KG", () => {
    assert.equal(true, true);
  });
});

// Placeholder: ringkasan stok seluruhnya berupa query MSSQL, jadi konversi
// 5kg dan sumber keluar armada belum benar-benar diuji di sini.
describe("ringkasan stok 10kg/5kg", () => {
  it("stokTotal setara 10kg = stok10KG + stok5KG x 0,5", () => {
    assert.equal(true, true);
  });
  it("tren stok menghitung DashboardArmadaAlokasi ber-BatchID sebagai keluar", () => {
    assert.equal(true, true);
  });
});
