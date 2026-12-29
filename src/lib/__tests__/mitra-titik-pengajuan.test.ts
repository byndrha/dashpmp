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

/** `titikSaatIni` = titik yang "tersimpan" di DB palsu (null = belum ada). */
function execPalsu(
  titikSaatIni: { Latitude: number; Longitude: number } | null = null,
  { cadangan = false, menunggu = [] as { LatBaru: number; LngBaru: number }[] } = {}
) {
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
          if (/FROM DashboardMitraCadangan/.test(q)) return { recordset: cadangan ? [{ Ada: 1 }] : [] };
          if (/SELECT LatBaru, LngBaru/.test(q)) return { recordset: menunggu };
          if (/SELECT Latitude, Longitude/.test(q)) return { recordset: titikSaatIni ? [titikSaatIni] : [] };
          return { recordset: [{ id: panggilan.length }], rowsAffected: [1] };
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

  for (const [nama, lokasiPengirimanId] of [["pin utama", null], ["lokasi pengiriman", 5]] as const) {
    it(`menyimpan titik lama saat disetujui, bukan saat diajukan (${nama})`, async () => {
      // Diajukan ketika titik masih A (-7.1); saat disetujui titik sudah B (-7.3).
      const { exec, panggilan } = execPalsu({ Latitude: -7.3, Longitude: 111.3 });
      await modul.terapkanPengajuan(exec, 42, { ...contoh, lokasiPengirimanId });
      const u = panggilan.find((p) => /UPDATE DashboardMitraTitikPengajuan/.test(p.sql));
      assert.deepEqual(u?.input, { id: 42, latLama: -7.3, lngLama: 111.3 });
    });
  }

  it("titik lama jadi NULL bila saat disetujui belum ada titik", async () => {
    const { exec, panggilan } = execPalsu();
    await modul.terapkanPengajuan(exec, 42, contoh);
    const u = panggilan.find((p) => /UPDATE DashboardMitraTitikPengajuan/.test(p.sql));
    assert.deepEqual(u?.input, { id: 42, latLama: null, lngLama: null });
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

  it("menolak menerapkan titik ke mitra Cadangan tanpa menulis", async () => {
    const { exec, panggilan } = execPalsu(null, { cadangan: true });
    await assert.rejects(modul.terapkanPengajuan(exec, 42, contoh), /Cadangan/);
    assert.equal(panggilan.length, 1);
  });

  it("log titik mencatat pengaju, bukan approver", async () => {
    const { exec, panggilan } = execPalsu({ Latitude: -7.3, Longitude: 111.3 });
    await modul.terapkanPengajuan(exec, 42, { ...contoh, olehAkunId: "77" });
    const log = panggilan.find((p) => /INSERT INTO DashboardMitraTitikLog/.test(p.sql));
    assert.equal(log?.input.akunId, "77");
  });

  describe("confirmKunjungan bypass", () => {
    const menunggu = [{ LatBaru: -7.2, LngBaru: 111.2 }];
    const cek = (lat: number, daftar = menunggu) =>
      modul.adaPengajuanMenungguDariAkun("BP-UJI", "1", { lat, lng: 111.2 }, 100, execPalsu(null, { menunggu: daftar }).exec);

    it("lolos bila dalam 100 m dari titik yang diajukan", async () => {
      assert.equal(await cek(-7.2005), true); // ~56 m
    });

    it("ditolak bila lebih dari 100 m", async () => {
      assert.equal(await cek(-7.202), false); // ~222 m
    });

    it("ditolak bila tidak ada pengajuan menunggu", async () => {
      assert.equal(await cek(-7.2, []), false);
    });
  });
});
