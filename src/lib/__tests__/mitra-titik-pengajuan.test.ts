// Jalankan: npx tsx --test src/lib/__tests__/mitra-titik-pengajuan.test.ts
// Tanpa database: executor palsu hanya merekam input & query.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as modul from "../queries/mitra-titik-pengajuan";
import type { AjukanTitikInput } from "../queries/mitra-titik-pengajuan";
import type { Exec } from "../queries/mitra";
import { LABEL_SUMBER_TITIK } from "../titik-mitra";

const contoh: AjukanTitikInput = {
  businessPartnerId: "BP-UJI",
  lokasiPengirimanId: null,
  latLama: -7.1,
  lngLama: 111.1,
  latBaru: -7.2,
  lngBaru: 111.2,
  sumber: "KUNJUNGAN",
  olehAkunId: "1",
};

function execPalsu() {
  const panggilan: { sql: string; input: Record<string, unknown> }[] = [];
  const exec = {
    request() {
      const input: Record<string, unknown> = {};
      const req = {
        input(nama: string, _tipe: unknown, nilai: unknown) {
          input[nama] = nilai;
          return req;
        },
        async query(q: string) {
          panggilan.push({ sql: q, input });
          return { recordset: [{ id: panggilan.length }] };
        },
      };
      return req;
    },
  } as unknown as Exec;
  return { exec, panggilan };
}

describe("mitra-titik-pengajuan", () => {
  it("mengekspor semua fungsi", () => {
    for (const nama of [
      "ajukanPerubahanTitik",
      "setujuiPengajuan",
      "tolakPengajuan",
      "kembalikanPengajuan",
      "getPengajuanMitra",
      "hitungPengajuanMenunggu",
      "adaPengajuanMenungguDariAkun",
    ] as const) {
      assert.equal(typeof modul[nama], "function", nama);
    }
  });

  it("test_pengajuan_ganda_diizinkan", async () => {
    const { exec, panggilan } = execPalsu();
    const a = await modul.ajukanPerubahanTitik(contoh, exec);
    const b = await modul.ajukanPerubahanTitik(contoh, exec);
    assert.notEqual(a, b);
    assert.equal(panggilan.length, 2);
    for (const p of panggilan) {
      assert.match(p.sql, /INSERT INTO DashboardMitraTitikPengajuan/);
      assert.equal(p.input.status, "MENUNGGU");
      assert.equal(p.input.diputuskanOleh, null);
    }
  });

  it("menolak koordinat tidak valid tanpa menulis", async () => {
    const { exec, panggilan } = execPalsu();
    await assert.rejects(modul.ajukanPerubahanTitik({ ...contoh, latBaru: Number.NaN }, exec), /Koordinat/);
    await assert.rejects(modul.ajukanPerubahanTitik({ ...contoh, lngBaru: 181 }, exec), /Koordinat/);
    assert.equal(panggilan.length, 0);
  });

  it("test_kembalikan_buat_revert_pengajuan", () => {
    const revert = modul.susunPengajuanRevert({ ...contoh, lokasiPengirimanId: 5 }, "9");
    assert.deepEqual(revert, {
      businessPartnerId: "BP-UJI",
      lokasiPengirimanId: 5,
      latLama: -7.2,
      lngLama: 111.2,
      latBaru: -7.1,
      lngBaru: 111.1,
      sumber: "REVERT",
      olehAkunId: "9",
    });
  });

  it("kembalikan ditolak bila sebelumnya belum ada titik", () => {
    assert.throws(() => modul.susunPengajuanRevert({ ...contoh, latLama: null, lngLama: null }, "9"), /belum ada titik/);
  });

  it("LABEL_SUMBER_TITIK punya REVERT", () => {
    assert.equal(LABEL_SUMBER_TITIK.REVERT, "Kembalikan");
  });
});
