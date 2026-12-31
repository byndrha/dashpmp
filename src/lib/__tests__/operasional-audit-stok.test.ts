import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rekapStokPerVarian,
  susunAuditStokHarian,
  tentukanAksiSimpanAudit,
  validasiInputAuditStok,
  type InputAuditStok,
} from "../queries/operasional-audit-stok";

test("rekapStokPerVarian memisahkan 10KG dan 5KG tanpa konversi ekivalen", () => {
  assert.deepEqual(
    rekapStokPerVarian([
      { Varian: "10kg", Total: 1200 },
      { Varian: "5kg", Total: 300 },
    ]),
    { stok10KG: 1200, stok5KG: 300 }
  );
});

test("rekapStokPerVarian: varian tanpa stok bernilai 0", () => {
  assert.deepEqual(rekapStokPerVarian([{ Varian: "5kg", Total: 40 }]), { stok10KG: 0, stok5KG: 40 });
  assert.deepEqual(rekapStokPerVarian([]), { stok10KG: 0, stok5KG: 0 });
});

test("susunAuditStokHarian selalu 3 baris shift, baris kosong bernilai null", () => {
  const rows = susunAuditStokHarian([]);
  assert.deepEqual(rows.map((r) => r.shift), [1, 2, 3]);
  assert.deepEqual(rows[0], {
    shift: 1,
    stokFormula10KG: null,
    stokAktual10KG: null,
    selisih10KG: null,
    stokFormula5KG: null,
    stokAktual5KG: null,
    selisih5KG: null,
    akunId: null,
    catatan: null,
  });
});

test("susunAuditStokHarian: selisih = aktual - formula per varian", () => {
  const rows = susunAuditStokHarian([
    {
      Shift: 2,
      StokFormula10KG: 100,
      StokAktual10KG: 90,
      StokFormula5KG: 20,
      StokAktual5KG: 25,
      AkunID: 7,
      CatatanAudit: "cek ulang",
    },
  ]);
  assert.equal(rows[1].selisih10KG, -10);
  assert.equal(rows[1].selisih5KG, 5);
  assert.equal(rows[1].akunId, 7);
  assert.equal(rows[1].catatan, "cek ulang");
  assert.equal(rows[0].stokFormula10KG, null);
});

test("susunAuditStokHarian: aktual 0 tetap dihitung, aktual NULL tanpa selisih", () => {
  const dasar = { StokFormula10KG: 10, StokFormula5KG: 10, AkunID: null, CatatanAudit: null };
  const rows = susunAuditStokHarian([
    { ...dasar, Shift: 1, StokAktual10KG: 0, StokAktual5KG: 0 },
    { ...dasar, Shift: 3, StokAktual10KG: null, StokAktual5KG: null },
  ]);
  assert.equal(rows[0].selisih10KG, -10);
  assert.equal(rows[2].stokFormula10KG, 10);
  assert.equal(rows[2].selisih10KG, null);
  assert.equal(rows[2].selisih5KG, null);
});

test("tentukanAksiSimpanAudit", () => {
  assert.equal(tentukanAksiSimpanAudit(undefined), "insert");
  assert.equal(tentukanAksiSimpanAudit({ IsDeleted: false, StokAktual10KG: null, StokAktual5KG: null }), "isi");
  // baris ter-soft-delete masih menempati UNIQUE (TanggalUsaha, Shift)
  assert.equal(tentukanAksiSimpanAudit({ IsDeleted: true, StokAktual10KG: 5, StokAktual5KG: 5 }), "hidupkan");
  // sudah terisi (termasuk 0) tidak boleh ditimpa
  assert.equal(tentukanAksiSimpanAudit({ IsDeleted: false, StokAktual10KG: 0, StokAktual5KG: 0 }), "tolak");
});

const inputValid: InputAuditStok = { tanggalUsaha: "2026-12-31", shift: 1, stokAktual10KG: 0, stokAktual5KG: 12 };

test("validasiInputAuditStok menerima input valid", () => {
  assert.equal(validasiInputAuditStok(inputValid, new Date("2026-12-31T10:00:00+07:00")), null);
});

test("validasiInputAuditStok menolak input rusak", () => {
  const rusak: Partial<Record<keyof InputAuditStok, unknown>>[] = [
    { tanggalUsaha: "31-12-2026" },
    { tanggalUsaha: "2026-02-30" },
    { shift: 4 },
    { stokAktual10KG: -1 },
    { stokAktual10KG: Number.NaN },
    { stokAktual5KG: undefined },
    { stokAktual5KG: "3" },
    { catatan: "x".repeat(501) },
  ];
  for (const ubah of rusak) {
    const pesan = validasiInputAuditStok({ ...inputValid, ...ubah } as InputAuditStok);
    assert.equal(typeof pesan, "string", JSON.stringify(ubah));
  }
});

// Batas mulai shift "work" untuk tanggal usaha 2026-12-31 (jam WIB = UTC+7):
// shift 2 = 30 Des 15:00, shift 3 = 30 Des 23:00, shift 1 = 31 Des 07:00.
test("validasiInputAuditStok menolak shift yang belum dimulai", () => {
  const batas: [InputAuditStok["shift"], string][] = [
    [2, "2026-12-30T15:00:00+07:00"],
    [3, "2026-12-30T23:00:00+07:00"],
    [1, "2026-12-31T07:00:00+07:00"],
  ];
  for (const [shift, mulai] of batas) {
    const input = { ...inputValid, shift };
    const sebelum = new Date(new Date(mulai).getTime() - 1000);
    assert.equal(validasiInputAuditStok(input, sebelum), "Shift belum dimulai.", `shift ${shift} sebelum mulai`);
    assert.equal(validasiInputAuditStok(input, new Date(mulai)), null, `shift ${shift} tepat mulai`);
  }
});

test("validasiInputAuditStok hanya menerima shift berjalan dan shift sebelumnya", () => {
  const cek = (tanggalUsaha: string, shift: InputAuditStok["shift"], now: string) =>
    validasiInputAuditStok({ ...inputValid, tanggalUsaha, shift }, new Date(now));
  const terlaluLama = "Audit hanya untuk shift berjalan dan shift sebelumnya.";

  // Shift 1 tanggal 31 berjalan -> sebelumnya shift 3 tanggal 31.
  const pagi = "2026-12-31T10:00:00+07:00";
  assert.equal(cek("2026-12-31", 3, pagi), null);
  assert.equal(cek("2026-12-31", 2, pagi), terlaluLama);
  assert.equal(cek("2026-12-30", 1, pagi), terlaluLama);

  // Shift 2 (tanggal usaha 1 Jan) berjalan -> sebelumnya shift 1 tanggal 31.
  const sore = "2026-12-31T15:00:00+07:00";
  assert.equal(cek("2027-01-01", 2, sore), null);
  assert.equal(cek("2026-12-31", 1, sore), null);
  assert.equal(cek("2026-12-31", 3, sore), terlaluLama);

  // Shift 3 lewat tengah malam -> sebelumnya shift 2 tanggal usaha yang sama.
  const dini = "2026-12-31T02:00:00+07:00";
  assert.equal(cek("2026-12-31", 3, dini), null);
  assert.equal(cek("2026-12-31", 2, dini), null);
  assert.equal(cek("2026-12-30", 1, dini), terlaluLama);
});
