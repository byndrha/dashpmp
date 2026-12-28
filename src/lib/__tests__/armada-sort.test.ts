import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sortArmadaByKetersediaan, grupArmada } from "../armada-sort";
import type { ArmadaRow } from "../queries/armada";
import type { ArmadaKetersediaan, ArmadaOperationalStatus } from "../queries/pengiriman-jadwal";

// Stub minimal ArmadaRow — hanya field yang dipakai sorting
const armada = (id: number, nama: string, status: ArmadaRow["Status"] = "Baik", kapasitas: number | null = 100) =>
  ({
    ArmadaID: id,
    Nama: nama,
    Status: status,
    KapasitasMaks: kapasitas,
    PlatNomor: `AB ${id} CD`,
    FotoPath: null,
  }) as ArmadaRow;

// Stub ArmadaKetersediaan (sebagai entri Map)
const ket = (armadaId: number, kind: ArmadaOperationalStatus["kind"] | null, terisi = 0): [number, ArmadaKetersediaan] => [
  armadaId,
  {
    armadaId,
    operasional: kind ? ({ kind } as ArmadaOperationalStatus) : null,
    batch: terisi > 0 ? { jadwalId: 1, status: "Draft", jamJadwal: new Date().toISOString(), terisi } : null,
  },
];

const data = (id: number, kind: ArmadaOperationalStatus["kind"] | null, terisi = 0) => ket(id, kind, terisi)[1];

const ringkas = (hasil: ReturnType<typeof sortArmadaByKetersediaan>) => hasil.map((h) => [h.armada.Nama, h.grup]);

describe("grupArmada", () => {
  const a = armada(1, "A");

  it("diam → tersedia", () => {
    assert.equal(grupArmada(a, data(1, "diam"), 10), "tersedia");
  });
  it("tiba → tersedia", () => {
    assert.equal(grupArmada(a, data(1, "tiba"), 10), "tersedia");
  });
  it("dalam_pengiriman → dipakai", () => {
    assert.equal(grupArmada(a, data(1, "dalam_pengiriman"), 10), "dipakai");
  });
  it("proses_muat → dipakai", () => {
    assert.equal(grupArmada(a, data(1, "proses_muat"), 10), "dipakai");
  });
  it("menunggu_keberangkatan dan perjalanan_kembali → dipakai", () => {
    assert.equal(grupArmada(a, data(1, "menunggu_keberangkatan"), 10), "dipakai");
    assert.equal(grupArmada(a, data(1, "perjalanan_kembali"), 10), "dipakai");
  });
  it("Status Rusak/Perbaikan/Tertahan → nonaktif", () => {
    for (const status of ["Rusak", "Perbaikan", "Tertahan"] as const) {
      assert.equal(grupArmada(armada(1, "A", status), data(1, "diam"), 10), "nonaktif");
    }
  });
  it("tersedia tapi melebihi kapasitas → penuh", () => {
    assert.equal(grupArmada(a, data(1, "diam", 95), 10), "penuh");
  });
  it("batch sudah berangkat (Terbit) → dipakai, walau diam atau melebihi kapasitas", () => {
    for (const terisi of [10, 95]) {
      const k = data(1, "diam", terisi);
      k.batch!.status = "Terbit";
      assert.equal(grupArmada(a, k, 10), "dipakai");
    }
  });
  it("pas sebesar kapasitas → masih tersedia", () => {
    assert.equal(grupArmada(a, data(1, "diam", 90), 10), "tersedia");
  });
  it("tanpa ketersediaan (undefined) → tersedia (fallback)", () => {
    assert.equal(grupArmada(a, undefined, 500), "tersedia");
  });
  it("status operasional belum diketahui → tetap dinilai dari kapasitas", () => {
    assert.equal(grupArmada(a, data(1, null), 10), "tersedia");
    assert.equal(grupArmada(a, data(1, null, 95), 10), "penuh");
  });
  it("kapasitas belum diatur (sisa null) → tidak pernah penuh", () => {
    assert.equal(grupArmada(armada(1, "A", "Baik", null), data(1, "diam", 999), 999), "tersedia");
  });
});

describe("sortArmadaByKetersediaan", () => {
  it("urutkan tersedia > penuh > dipakai > nonaktif", () => {
    const list = [armada(1, "A", "Rusak"), armada(2, "B"), armada(3, "C"), armada(4, "D")];
    const map = new Map([ket(1, "diam"), ket(2, "dalam_pengiriman"), ket(3, "diam", 100), ket(4, "diam")]);
    assert.deepEqual(ringkas(sortArmadaByKetersediaan(list, map, 10)), [
      ["D", "tersedia"],
      ["C", "penuh"],
      ["B", "dipakai"],
      ["A", "nonaktif"],
    ]);
  });
  it("dalam grup tersedia, sisa terbesar duluan", () => {
    const list = [armada(1, "A"), armada(2, "B"), armada(3, "C", "Baik", 200), armada(4, "D", "Baik", null)];
    const map = new Map([ket(1, "diam", 50), ket(2, "tiba", 10), ket(3, "diam"), ket(4, "diam")]);
    // Kapasitas belum diatur → sisa tidak diketahui, di akhir grup.
    assert.deepEqual(
      sortArmadaByKetersediaan(list, map, 10).map((h) => h.armada.Nama),
      ["C", "B", "A", "D"]
    );
  });
  it("dalam grup yang sama, urutkan nama abjad", () => {
    const list = [armada(1, "Truk C"), armada(2, "Truk A"), armada(3, "Truk B", "Baik", 500)];
    const map = new Map([ket(1, "proses_muat"), ket(2, "dalam_pengiriman"), ket(3, "perjalanan_kembali")]);
    assert.deepEqual(
      sortArmadaByKetersediaan(list, map, 10).map((h) => h.armada.Nama),
      ["Truk A", "Truk B", "Truk C"]
    );
    const sisaSama = new Map([ket(1, "diam"), ket(2, "diam")]);
    assert.deepEqual(
      sortArmadaByKetersediaan([list[0], list[1]], sisaSama, 10).map((h) => h.armada.Nama),
      ["Truk A", "Truk C"]
    );
  });
  it("Map kosong → semua jadi tersedia, urut nama (bukan urut kapasitas)", () => {
    const list = [armada(1, "C", "Baik", 300), armada(2, "A", "Baik", 50), armada(3, "B", "Baik", null)];
    assert.deepEqual(ringkas(sortArmadaByKetersediaan(list, new Map(), 10)), [
      ["A", "tersedia"],
      ["B", "tersedia"],
      ["C", "tersedia"],
    ]);
  });
  it("tanpa waktu kirim (batch null) → tidak crash dan tidak ada yang penuh", () => {
    const list = [armada(1, "A", "Baik", null), armada(2, "B")];
    const map = new Map([ket(1, "diam"), ket(2, "diam")]);
    assert.deepEqual(ringkas(sortArmadaByKetersediaan(list, map, 10)), [
      ["B", "tersedia"],
      ["A", "tersedia"],
    ]);
  });
  it("array kosong → array kosong", () => {
    assert.deepEqual(sortArmadaByKetersediaan([], new Map(), 10), []);
  });
  it("semua nonaktif → tetap tampil semua", () => {
    const list = [armada(1, "B", "Rusak"), armada(2, "A", "Perbaikan")];
    assert.deepEqual(ringkas(sortArmadaByKetersediaan(list, new Map(), 10)), [
      ["A", "nonaktif"],
      ["B", "nonaktif"],
    ]);
  });
  it("tidak mengubah array asal", () => {
    const list = [armada(1, "B"), armada(2, "A")];
    sortArmadaByKetersediaan(list, new Map(), 10);
    assert.deepEqual(
      list.map((a) => a.Nama),
      ["B", "A"]
    );
  });
});
