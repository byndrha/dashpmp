import { test } from "node:test";
import assert from "node:assert/strict";
import { susunDailyReport, type DataDailyReport } from "../queries/operasional-daily-report";
import type { AuditStokShiftRow } from "../queries/operasional-audit-stok";

const KOSONG: DataDailyReport = { benchmark: 5000, produksi: [], aktivitas: [], audit: new Map(), snapshot: [], pengiriman: [] };

function audit(over: Partial<AuditStokShiftRow>): AuditStokShiftRow {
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

test("bulan tanpa data tetap punya satu baris per tanggal, semua null", () => {
  const rows = susunDailyReport("2027-02", KOSONG);
  assert.equal(rows.length, 28);
  assert.deepEqual(rows[0], {
    tanggal: "2027-02-01",
    produksi: null,
    ue: null,
    stokAwal: null,
    stokAkhir: null,
    selisih: null,
    pengiriman: null,
    pengirimanKantong: null,
    kerusakan: null,
    catatan: null,
  });
  assert.equal(rows[27].tanggal, "2027-02-28");
});

test("baris harian menjumlahkan shift; stok awal = akhir shift 1 hari sebelumnya", () => {
  const rows = susunDailyReport("2027-01", {
    benchmark: 5000,
    produksi: [
      { tanggalUsaha: "2027-01-01", shift: 1, produksi: 1500 },
      { tanggalUsaha: "2027-01-01", shift: 2, produksi: 1000 },
    ],
    aktivitas: [
      { tanggalUsaha: "2027-01-01", shift: 1, stafAkunId: 7, kerusakan: { pecahKemasanQty: 1, esJatuhQty: 2, gantiReturnQty: 3, sealerJebolQty: 4 } },
      { tanggalUsaha: "2027-01-01", shift: 2, stafAkunId: 7, kerusakan: { pecahKemasanQty: 5, esJatuhQty: 0, gantiReturnQty: 0, sealerJebolQty: 0 } },
    ],
    audit: new Map([
      [
        "2027-01-01",
        [
          audit({ shift: 1, selisih10KG: -4, selisih5KG: 2, catatan: "cek ulang" }),
          audit({ shift: 2, selisih10KG: -1, selisih5KG: 0 }),
          audit({ shift: 3 }),
        ],
      ],
    ]),
    snapshot: [
      { tanggalUsaha: "2026-12-31", shift: 1, total: 700 },
      { tanggalUsaha: "2027-01-01", shift: 3, total: 111 },
      { tanggalUsaha: "2027-01-01", shift: 1, total: 900 },
    ],
    pengiriman: [{ tanggalUsaha: "2027-01-01", jumlahDO: 12, kantong: 840.5 }],
  });
  assert.deepEqual(rows[0], {
    tanggal: "2027-01-01",
    produksi: 2500,
    ue: 50,
    stokAwal: 700,
    stokAkhir: 900,
    selisih: -4,
    pengiriman: 12,
    pengirimanKantong: 840.5,
    kerusakan: 15,
    catatan: "Shift 1: cek ulang",
  });
  assert.equal(rows[1].stokAwal, 900);
  assert.equal(rows[1].stokAkhir, null);
});
