import { test } from "node:test";
import assert from "node:assert/strict";
import {
  semuaPengiriman,
  susunPapanKendaraan,
  type ArmadaMentah,
  type JadwalMentah,
  type PesananMentah,
  type StopMentah,
} from "../papan-kendaraan";
import { kelompokTerbuka, kunciGandaPerSo, type SoUntukGanda } from "../pemesanan-ganda";

const armada = (armadaId: number, nama: string, lain: Partial<ArmadaMentah> = {}): ArmadaMentah => ({
  armadaId,
  nama,
  plat: `AE ${armadaId}`,
  kapasitas: 175,
  aktif: true,
  ...lain,
});

const jadwal = (jadwalId: number, armadaId: number, jam: string, status: JadwalMentah["status"] = "Draft"): JadwalMentah => ({
  jadwalId,
  armadaId,
  jam,
  status,
});

const pesanan = (salesOrderId: string, lain: Partial<PesananMentah> = {}): PesananMentah => ({
  salesOrderId,
  voucherNo: `SO ${salesOrderId}`,
  mitra: `Mitra ${salesOrderId}`,
  kantong: 10,
  qty10: 10,
  qty5: 0,
  bonus: 0,
  cadangan: false,
  jamDiminta: null,
  ...lain,
});

const stop = (jadwalId: number, jadwalDetailId: number, urutan: number, salesOrderId: string, lain: Partial<PesananMentah> = {}): StopMentah => ({
  ...pesanan(salesOrderId, lain),
  jadwalId,
  jadwalDetailId,
  urutan,
});

const kosong = { sumber: new Map(), gandaPer: new Map() };

test("pengiriman urut jam, kartu urut Urutan lalu JadwalDetailID", () => {
  const papan = susunPapanKendaraan({
    businessDate: "2026-11-30",
    armada: [armada(1, "GM 14")],
    jadwal: [jadwal(20, 1, "2026-11-30T03:00:00.000Z"), jadwal(10, 1, "2026-11-29T23:00:00.000Z")],
    stops: [stop(20, 201, 1, "C"), stop(20, 202, 0, "B"), stop(20, 200, 1, "A"), stop(10, 100, 0, "D")],
    belum: [],
    ...kosong,
  });
  const [k] = papan.kendaraan;
  assert.deepEqual(k.pengiriman.map((p) => p.jadwalId), [10, 20]);
  assert.deepEqual(k.pengiriman[1].pesanan.map((p) => p.salesOrderId), ["B", "A", "C"]);
  assert.equal(k.pengiriman[1].pesanan[0].jadwalDetailId, 202);
  assert.equal(k.pengiriman[1].pesanan[0].urutan, 0);
});

test("terisi = jumlah kantong semua stop termasuk cadangan; kapasitas dari armada", () => {
  const papan = susunPapanKendaraan({
    businessDate: "2026-11-30",
    armada: [armada(1, "GM 14", { kapasitas: 175 })],
    jadwal: [jadwal(10, 1, "2026-11-30T00:00:00.000Z")],
    stops: [stop(10, 1, 0, "A", { kantong: 52 }), stop(10, 2, 1, "B", { kantong: 2.5, qty10: 0, qty5: 5 }), stop(10, 3, 2, "X", { kantong: 20, cadangan: true })],
    belum: [],
    ...kosong,
  });
  const p = papan.kendaraan[0].pengiriman[0];
  assert.equal(p.terisi, 74.5);
  assert.equal(p.kapasitas, 175);
  assert.equal(p.armadaNama, "GM 14");
  assert.equal(p.draf, true);
  assert.equal(p.status, "Draft");
  assert.equal(p.pesanan[2].cadangan, true);
});

test("nomorDrop hanya atas stop non-cadangan (sama dengan Validasi Rute); cadangan tetap ikut terisi", () => {
  const papan = susunPapanKendaraan({
    businessDate: "2026-11-30",
    armada: [armada(1, "GM 14")],
    jadwal: [jadwal(10, 1, "2026-11-30T00:00:00.000Z")],
    stops: [
      stop(10, 1, 0, "A"),
      stop(10, 2, 1, "X", { cadangan: true, kantong: 20 }),
      stop(10, 3, 2, "B"),
      stop(10, 4, 3, "C", { soTerhapus: true }),
    ],
    belum: [pesanan("Z")],
    ...kosong,
  });
  const p = papan.kendaraan[0].pengiriman[0];
  assert.deepEqual(p.pesanan.map((k) => [k.salesOrderId, k.nomorDrop]), [["A", 1], ["X", null], ["B", 2], ["C", 3]]);
  assert.equal(p.terisi, 50);
  assert.equal(p.pesanan[3].soTerhapus, true);
  assert.equal(p.pesanan[0].soTerhapus, false);
  assert.equal(papan.belumDijadwalkan[0].nomorDrop, null);
  assert.equal(papan.belumDijadwalkan[0].soTerhapus, false);
});

test("Terbit → draf false", () => {
  const papan = susunPapanKendaraan({
    businessDate: "2026-11-30",
    armada: [armada(1, "GM 14")],
    jadwal: [jadwal(10, 1, "2026-11-30T00:00:00.000Z", "Terbit")],
    stops: [],
    belum: [],
    ...kosong,
  });
  const p = papan.kendaraan[0].pengiriman[0];
  assert.equal(p.draf, false);
  assert.equal(p.terisi, 0);
  assert.deepEqual(p.pesanan, []);
});

test("kendaraan: urut nama alami, armada non-aktif tanpa pengiriman disembunyikan, armada hilang tetap tampil", () => {
  const papan = susunPapanKendaraan({
    businessDate: "2026-11-30",
    armada: [
      armada(3, "GM 14"),
      armada(2, "GM 2"),
      armada(4, "TRUK 52", { aktif: false }),
      armada(5, "TRUK 60", { aktif: false }),
    ],
    jadwal: [jadwal(10, 5, "2026-11-30T00:00:00.000Z"), jadwal(11, 99, "2026-11-30T00:00:00.000Z")],
    stops: [],
    belum: [],
    ...kosong,
  });
  assert.deepEqual(
    papan.kendaraan.map((k) => k.nama),
    ["Armada #99", "GM 2", "GM 14", "TRUK 60"],
  );
  const hilang = papan.kendaraan.find((k) => k.armadaId === 99)!;
  assert.equal(hilang.kapasitas, null);
  assert.equal(hilang.pengiriman[0].kapasitas, null);
});

test("Belum Dijadwalkan: urut jam diminta (tanpa jam di akhir), lalu mitra; sumber & ganda terpasang", () => {
  const papan = susunPapanKendaraan({
    businessDate: "2026-11-30",
    armada: [],
    jadwal: [],
    stops: [],
    belum: [
      pesanan("1", { mitra: "Zaki", jamDiminta: null }),
      pesanan("2", { mitra: "Budi", jamDiminta: "2026-11-30T03:00:00.000Z" }),
      pesanan("3", { mitra: "Andi", jamDiminta: "2026-11-30T03:00:00.000Z" }),
      pesanan("4", { mitra: "Cici", jamDiminta: "2026-11-29T23:00:00.000Z" }),
    ],
    sumber: new Map([["2", "MARKETING" as const]]),
    gandaPer: new Map([["3", "BP|2026-11-30"]]),
  });
  assert.deepEqual(papan.belumDijadwalkan.map((k) => k.salesOrderId), ["4", "3", "2", "1"]);
  const b = papan.belumDijadwalkan.find((k) => k.salesOrderId === "2")!;
  assert.equal(b.sumber, "MARKETING");
  assert.equal(b.jadwalDetailId, null);
  assert.equal(b.urutan, null);
  assert.equal(papan.belumDijadwalkan.find((k) => k.salesOrderId === "3")!.gandaKunci, "BP|2026-11-30");
  assert.equal(papan.belumDijadwalkan.find((k) => k.salesOrderId === "1")!.sumber, null);
});

test("semuaPengiriman meratakan pengiriman semua kendaraan", () => {
  const papan = susunPapanKendaraan({
    businessDate: "2026-11-30",
    armada: [armada(1, "A"), armada(2, "B")],
    jadwal: [jadwal(10, 1, "2026-11-30T00:00:00.000Z"), jadwal(20, 2, "2026-11-30T00:00:00.000Z")],
    stops: [],
    belum: [],
    ...kosong,
  });
  assert.deepEqual(semuaPengiriman(papan).map((p) => p.jadwalId), [10, 20]);
});

const so = (salesOrderId: string, lain: Partial<SoUntukGanda> = {}): SoUntukGanda => ({
  salesOrderId,
  businessPartnerId: "BP1",
  tanggalOperasional: "2026-11-30",
  berjalan: false,
  punyaDO: false,
  ...lain,
});

test("kelompokTerbuka membuang kelompok yang semua SO-nya sudah ber-DO", () => {
  const per = new Map([
    ["A", so("A", { punyaDO: true })],
    ["B", so("B", { punyaDO: true })],
    ["C", so("C", { punyaDO: true })],
    ["D", so("D")],
  ]);
  const hasil = kelompokTerbuka(
    new Map([
      ["k1", ["A", "B"]],
      ["k2", ["C", "D"]],
    ]),
    per,
  );
  assert.deepEqual([...hasil.keys()], ["k2"]);
});

test("kunciGandaPerSo: SO duplikat dihitung sekali, kelompok ber-DO semua dibuang", () => {
  const hasil = kunciGandaPerSo(
    [so("A"), so("A"), so("B", { businessPartnerId: "BP2" }), so("C", { businessPartnerId: "BP3", punyaDO: true }), so("D", { businessPartnerId: "BP3", punyaDO: true })],
    new Map(),
  );
  assert.equal(hasil.size, 0);
  const ganda = kunciGandaPerSo([so("A"), so("A"), so("B", { berjalan: true })], new Map());
  assert.equal(ganda.get("A"), "BP1|2026-11-30");
  assert.equal(ganda.get("B"), "BP1|2026-11-30");
});
