import { test } from "node:test";
import assert from "node:assert/strict";
import { muat, pilihanSaatPenuh, type PengirimanRingkas } from "../kapasitas-pengiriman";

const p = (
  jadwalId: number,
  armadaId: number,
  jam: string,
  lain: Partial<PengirimanRingkas> = {},
): PengirimanRingkas => ({
  jadwalId,
  armadaId,
  armadaNama: `Truk ${armadaId}`,
  jam,
  kapasitas: 100,
  terisi: 50,
  draf: true,
  ...lain,
});

test("muat: qty pas sama dengan sisa → true", () => {
  assert.equal(muat(p(1, 1, "2026-11-30T01:00:00.000Z"), 50), true);
});

test("muat: sisa kurang → false", () => {
  assert.equal(muat(p(1, 1, "2026-11-30T01:00:00.000Z"), 51), false);
});

test("muat: kapasitas null → selalu true", () => {
  assert.equal(muat(p(1, 1, "2026-11-30T01:00:00.000Z", { kapasitas: null, terisi: 9999 }), 500), true);
});

test("pilihanSaatPenuh: hanya draf yang muat, kendaraan sama urut jam, jam sama dari armada lain", () => {
  const tujuan = p(1, 1, "2026-11-30T03:00:00.000Z", { terisi: 100 });
  const semua: PengirimanRingkas[] = [
    tujuan,
    p(2, 1, "2026-11-30T06:00:00.000Z"), // kendaraan sama, lebih siang
    p(3, 1, "2026-11-30T01:00:00.000Z"), // kendaraan sama, lebih pagi
    p(4, 1, "2026-11-30T02:00:00.000Z", { draf: false }), // bukan draf
    p(5, 1, "2026-11-30T04:00:00.000Z", { terisi: 95 }), // tidak muat
    p(6, 2, "2026-11-30T03:00:00.000Z"), // armada lain jam sama
    p(7, 3, "2026-11-30T03:00:00.000Z", { kapasitas: null }), // armada lain jam sama, tanpa batas
    p(8, 2, "2026-11-30T03:30:00.000Z"), // armada lain jam beda
    p(9, 4, "2026-11-30T03:00:00.000Z", { draf: false }), // jam sama bukan draf
    p(10, 5, "2026-11-30T03:00:00.000Z", { terisi: 99 }), // jam sama tidak muat
  ];
  const hasil = pilihanSaatPenuh(tujuan, semua, 10);
  assert.deepEqual(hasil.kendaraanSama.map((x) => x.jadwalId), [3, 2]);
  assert.deepEqual(hasil.jamSama.map((x) => x.jadwalId), [6, 7]);
});
