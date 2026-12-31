import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rentangBulan,
  buatRingkasanKPI,
  selisihPerluInvestigasi,
  susunKartuShift,
  susunKPIBulanan,
  type ShiftData,
} from "../queries/operasional-kpi-orang";
import type { AuditStokShiftRow } from "../queries/operasional-audit-stok";

const NANTI = new Date("2027-02-01T00:00:00Z"); // semua shift uji sudah selesai
const TANPA_KERUSAKAN = { pecahKemasanQty: 0, esJatuhQty: 0, gantiReturnQty: 0, sealerJebolQty: 0 };

function audit(over: Partial<AuditStokShiftRow> = {}): AuditStokShiftRow {
  return {
    shift: 1,
    stokFormula10KG: null,
    stokAktual10KG: null,
    selisih10KG: null,
    stokFormula5KG: null,
    stokAktual5KG: null,
    selisih5KG: null,
    akunId: null,
    catatan: null,
    ...over,
  };
}

function shift(over: Partial<ShiftData> = {}): ShiftData {
  return { tanggalUsaha: "2027-01-05", shift: 1, stafAkunId: 7, produksi: 1000, kerusakan: TANPA_KERUSAKAN, audit: audit(), ...over };
}

test("rentangBulan memberi semua tanggal kalender", () => {
  assert.equal(rentangBulan("2027-01").tanggal.length, 31);
  assert.equal(rentangBulan("2027-02").tanggal.length, 28);
  assert.equal(rentangBulan("2028-02").sampai, "2028-02-29");
  assert.equal(rentangBulan("2027-04").dari, "2027-04-01");
  assert.equal(rentangBulan("2027-04").tanggal[29], "2027-04-30");
});

test("rentangBulan menolak format bulan yang salah", () => {
  for (const salah of ["2027-13", "2027-00", "2027-1", "2027-01-01", ""]) {
    assert.throws(() => rentangBulan(salah), /Bulan tidak valid/);
  }
});

test("ringkasan: ambang UE, selisih, dan kerusakan bersifat eksklusif", () => {
  const dasar = { ue: 100, perluInvestigasi: false, kerusakan: TANPA_KERUSAKAN, jumlahShift: 1 };
  assert.equal(buatRingkasanKPI(dasar), "Tidak ada catatan khusus");
  assert.equal(buatRingkasanKPI({ ...dasar, ue: 100.1 }), "Produksi melebihi target");
  assert.equal(buatRingkasanKPI({ ...dasar, ue: 70 }), "Tidak ada catatan khusus");
  assert.equal(buatRingkasanKPI({ ...dasar, ue: 69.9 }), "Produksi di bawah standar");
  assert.equal(buatRingkasanKPI({ ...dasar, ue: null }), "Tidak ada catatan khusus");
  assert.equal(buatRingkasanKPI({ ...dasar, perluInvestigasi: true }), "Selisih stok perlu investigasi");
  const lima0 = { pecahKemasanQty: 20, esJatuhQty: 30, gantiReturnQty: 0, sealerJebolQty: 0 };
  assert.equal(buatRingkasanKPI({ ...dasar, kerusakan: lima0 }), "Tidak ada catatan khusus");
  assert.equal(
    buatRingkasanKPI({ ...dasar, kerusakan: { ...lima0, sealerJebolQty: 1 } }),
    "Kerusakan tinggi: pecah kemasan 20, es jatuh 30, ganti retur 0, sealer jebol 1"
  );
});

test("selisih > 2% dinilai per varian, tidak saling meniadakan", () => {
  assert.equal(selisihPerluInvestigasi(audit()), false);
  assert.equal(selisihPerluInvestigasi(audit({ stokFormula10KG: 100, selisih10KG: 2 })), false);
  assert.equal(selisihPerluInvestigasi(audit({ stokFormula10KG: 100, selisih10KG: -3 })), true);
  assert.equal(selisihPerluInvestigasi(audit({ stokFormula10KG: 100, selisih10KG: 0, stokFormula5KG: 0, selisih5KG: 1 })), true);
  assert.equal(selisihPerluInvestigasi(audit({ stokFormula10KG: 100, selisih10KG: 5, stokFormula5KG: 100, selisih5KG: -10 })), true);
});

test("kartu shift: UE terhadap sepertiga benchmark, denda, selisih ekivalen", () => {
  const kartu = susunKartuShift(
    {
      ...shift({
        produksi: 500,
        kerusakan: { pecahKemasanQty: 2, esJatuhQty: 1, gantiReturnQty: 3, sealerJebolQty: 4 },
        audit: audit({ stokFormula10KG: 1000, selisih10KG: -5, stokFormula5KG: 100, selisih5KG: 2 }),
      }),
      timId: 3,
      timNama: "Tim A",
      stafNama: "Staf",
    },
    3000,
    NANTI
  );
  assert.equal(kartu.ue, 50);
  assert.equal(kartu.totalKerusakan, 10);
  assert.equal(kartu.denda, 5000);
  assert.equal(kartu.selisih, -4);
  assert.equal(kartu.aiSummary, "Produksi di bawah standar");
});

test("kartu shift yang belum selesai tidak dicap di bawah standar", () => {
  // Shift 1 tanggal 5 Jan: 07:00-14:59 WIB; "sekarang" = 10:00 WIB.
  const kartu = susunKartuShift(
    { ...shift({ produksi: 100 }), timId: null, timNama: null, stafNama: null },
    3000,
    new Date("2027-01-05T03:00:00Z")
  );
  assert.equal(kartu.ue, 10);
  assert.equal(kartu.aiSummary, "Tidak ada catatan khusus");
  assert.equal(kartu.selisih, null);
});

test("bulanan: akumulasi per staf, urut UE terendah, shift tanpa staf dilewati", () => {
  const rows = susunKPIBulanan(
    [
      shift({ stafAkunId: 7, produksi: 1000, kerusakan: { ...TANPA_KERUSAKAN, pecahKemasanQty: 1 } }),
      shift({
        stafAkunId: 7,
        shift: 2,
        produksi: 800,
        kerusakan: { ...TANPA_KERUSAKAN, esJatuhQty: 2 },
        audit: audit({ stokFormula10KG: 100, selisih10KG: -10 }),
      }),
      shift({ stafAkunId: 8, shift: 3, produksi: 300 }),
      shift({ stafAkunId: null, produksi: 999 }),
    ],
    3000,
    new Map([[7, "Tujuh"]]),
    NANTI
  );
  assert.deepEqual(rows.map((r) => r.akunId), [8, 7]);
  assert.equal(rows[0].nama, "Akun #8");
  assert.equal(rows[0].selisihStok, null);
  assert.deepEqual(
    { ...rows[1], aiSummary: undefined },
    {
      akunId: 7,
      nama: "Tujuh",
      jumlahShift: 2,
      produksiTotal: 1800,
      ueRataRata: 90,
      kerusakan: { pecahKemasanQty: 1, esJatuhQty: 2, gantiReturnQty: 0, sealerJebolQty: 0 },
      totalKerusakan: 3,
      denda: 7000,
      selisihStok: -10,
      aiSummary: undefined,
    }
  );
  assert.equal(rows[1].aiSummary, "Selisih stok perlu investigasi");
});

test("bulanan: kerusakan tinggi dinilai dari rata-rata per shift", () => {
  const empatPuluh = { ...TANPA_KERUSAKAN, pecahKemasanQty: 40 };
  const [row] = susunKPIBulanan([shift({ kerusakan: empatPuluh }), shift({ shift: 2, kerusakan: empatPuluh })], 3000, new Map(), NANTI);
  assert.equal(row.totalKerusakan, 80);
  assert.equal(row.aiSummary, "Tidak ada catatan khusus");
});

test("bulanan: shift berjalan masuk total tetapi tidak menurunkan rata-rata UE", () => {
  const [row] = susunKPIBulanan(
    [shift({ tanggalUsaha: "2027-01-04", produksi: 1000 }), shift({ produksi: 100 })],
    3000,
    new Map(),
    new Date("2027-01-05T03:00:00Z")
  );
  assert.equal(row.jumlahShift, 2);
  assert.equal(row.produksiTotal, 1100);
  assert.equal(row.ueRataRata, 100);
});
