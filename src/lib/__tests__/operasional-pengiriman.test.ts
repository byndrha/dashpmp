import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isTakeAway,
  sinyalKeputusan,
  susunKPIPengirimanBulanan,
  susunKPIPengirimanHarian,
  type ArmadaKunci,
  type MuatanBaris,
} from "../queries/operasional-pengiriman";

function armada(over: Partial<ArmadaKunci>): ArmadaKunci {
  return { armadaId: 1, nama: "GM 14", platNomor: null, kapasitas: 200, expeditionDetailId: "0120", vehicleNo: "AE 9874 SH", ...over };
}

function muatan(over: Partial<MuatanBaris>): MuatanBaris {
  return { tanggalUsaha: "2027-01-01", expeditionId: "012", vehicleNo: "0120", kantong: 100, ...over };
}

test("take away hanya ExpeditionID '014' dan '015' persis", () => {
  assert.equal(isTakeAway("014"), true);
  assert.equal(isTakeAway("015"), true);
  for (const lain of ["0140", "14", "1015", "012", "", null]) assert.equal(isTakeAway(lain), false, String(lain));
});

test("sinyal keputusan: batas 80 dan 90 termasuk seimbang", () => {
  assert.match(sinyalKeputusan(79.9), /masih longgar/);
  assert.equal(sinyalKeputusan(80), "Utilisasi armada seimbang");
  assert.equal(sinyalKeputusan(90), "Utilisasi armada seimbang");
  assert.match(sinyalKeputusan(90.1), /mendekati penuh/);
  assert.equal(sinyalKeputusan(null), "Belum ada data load factor armada");
});

test("harian: VehicleNo cocok lewat ID ERP, plat, atau nama armada", () => {
  const hasil = susunKPIPengirimanHarian(
    [armada({})],
    [muatan({ vehicleNo: "0120", kantong: 50 }), muatan({ vehicleNo: "ae 9874 sh ", kantong: 40 }), muatan({ vehicleNo: "GM 14", kantong: 10 })]
  );
  assert.deepEqual(hasil.perArmada, [{ armadaId: 1, nama: "GM 14", platNomor: null, kapasitas: 200, muatan: 100, loadFactor: 50 }]);
  assert.match(hasil.sinyalKeputusan, /masih longgar/);
});

test("harian: take away tidak masuk muatan armada; persentase dari total", () => {
  const hasil = susunKPIPengirimanHarian(
    [armada({})],
    [muatan({ kantong: 170 }), muatan({ expeditionId: "014", kantong: 30 }), muatan({ expeditionId: "", vehicleNo: "", kantong: 100 })]
  );
  assert.equal(hasil.perArmada[0].muatan, 170);
  assert.equal(hasil.takeAwayTotal, 30);
  assert.equal(hasil.distribusiTotal, 270);
  assert.equal(hasil.tanpaArmadaTotal, 100);
  assert.equal(hasil.takeAwayPersen, 10);
  assert.equal(hasil.distribusiPersen, 90);
});

test("harian: tanpa kapasitas atau tanpa muatan = load factor null, tidak ikut rata-rata", () => {
  const hasil = susunKPIPengirimanHarian(
    [
      armada({}),
      armada({ armadaId: 2, nama: "A2", expeditionDetailId: "0121", vehicleNo: null, kapasitas: null }),
      armada({ armadaId: 3, nama: "A3", expeditionDetailId: null, vehicleNo: null }),
    ],
    [muatan({ kantong: 190 }), muatan({ vehicleNo: "0121", kantong: 5 })]
  );
  assert.deepEqual(
    hasil.perArmada.map((a) => [a.muatan, a.loadFactor]),
    [
      [190, 95],
      [5, null],
      [0, null],
    ]
  );
  assert.match(hasil.sinyalKeputusan, /mendekati penuh/);
});

test("harian: tanpa data = nol, bukan NaN", () => {
  const hasil = susunKPIPengirimanHarian([], []);
  assert.equal(hasil.takeAwayPersen, 0);
  assert.equal(hasil.distribusiPersen, 0);
  assert.equal(hasil.sinyalKeputusan, "Belum ada data load factor armada");
});

test("bulanan: load factor rata-rata per hari operasi, UE armada per hari kalender", () => {
  const hasil = susunKPIPengirimanBulanan(
    "2027-02",
    [armada({}), armada({ armadaId: 2, nama: "Nganggur", expeditionDetailId: "0999", vehicleNo: null })],
    [
      muatan({ tanggalUsaha: "2027-02-01", kantong: 100 }),
      muatan({ tanggalUsaha: "2027-02-01", vehicleNo: "GM 14", kantong: 80 }),
      muatan({ tanggalUsaha: "2027-02-02", kantong: 160 }),
      muatan({ tanggalUsaha: "2027-02-03", expeditionId: "015", kantong: 60 }),
    ]
  );
  assert.deepEqual(hasil.perArmada[0], {
    armadaId: 1,
    nama: "GM 14",
    platNomor: null,
    kapasitas: 200,
    muatan: 340,
    loadFactor: 85,
    hariOperasi: 2,
    ueArmada: (2 * 100) / 28,
  });
  assert.equal(hasil.perArmada[1].hariOperasi, 0);
  assert.equal(hasil.perArmada[1].ueArmada, 0);
  assert.equal(hasil.perArmada[1].loadFactor, null);
  assert.equal(hasil.ringkasan.loadFactorRataRata, 85);
  assert.equal(hasil.ringkasan.sinyalKeputusan, "Utilisasi armada seimbang");
  assert.equal(hasil.ringkasan.takeAwayTotal, 60);
  assert.equal(hasil.ringkasan.distribusiTotal, 340);
  assert.equal(hasil.ringkasan.takeAwayPersen, 15);
});

test("bulan tidak valid ditolak", () => {
  assert.throws(() => susunKPIPengirimanBulanan("2027-13", [], []), /Bulan tidak valid/);
});
