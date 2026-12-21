import { test } from "node:test";
import assert from "node:assert/strict";
import { petakanSnapshot, type MasukanSnapshot } from "../driver-api/snapshot";
import type { DriverJadwalCard, DriverStopRow } from "../queries/pengiriman-jadwal";
import type { DriverProfileRow } from "../queries/driver-profile";
import type { HealthCheckRow } from "../queries/driver-health-check";

function kartu(ubah: Partial<DriverJadwalCard> = {}): DriverJadwalCard {
  return {
    JadwalID: 11, ArmadaNama: "Hino Dutro", VehicleNo: "L 1234 AB", JamJadwal: "2026-12-07T00:30:00.000Z",
    Status: "Terbit" as DriverJadwalCard["Status"], JamSelesaiMuat: null, JamAktualBerangkat: null,
    TotalStop: 2, StopSelesai: 0, TotalKantong: 40, KantongCadangan: 0,
    Kantong10KG: 40, Kantong5KG: 0, Cadangan10KG: 0, Cadangan5KG: 0, IsSelesai: false, IsBerjalan: false,
    EstimasiSampai: null, ...ubah,
  };
}

function stop(id: number, urutan: number, ubah: Partial<DriverStopRow> = {}): DriverStopRow {
  return {
    JadwalDetailID: id, SalesOrderID: `SO-${id}`, DeliveryOrderID: null, InvoiceToken: null, Urutan: urutan,
    CustomerName: `Toko ${id}`, Qty: 10, BonusQty: 0, Qty10KG: 10, Qty5KG: 0, Wilayah: "Surabaya",
    Kecamatan: "Genteng", Alamat: "Jl. Contoh 1", MobileNo: null, Latitude: -7.2575, Longitude: 112.7521,
    PriceLevel: null, JamTiba: null, JamSelesai: null, BusinessPartnerID: "BP", UrutanOverride: null,
    IsTerkendala: false, TerkendalaAlasan: null, LokasiPilihan: null, ...ubah,
  } as DriverStopRow;
}

function profil(id: string, nama: string): DriverProfileRow {
  return {
    SalesmanID: id, Name: nama, TempatLahir: null, TanggalLahir: null, NIK: null, Alamat: null,
    BergabungSejak: null, HariKerja: null, JamMulaiKerja: null, JamSelesaiKerja: null,
    IsHiddenFromDropdown: false, Sims: [{ jenisSim: "B1", nomorSim: "1", berlakuHingga: "2027-01-01" }],
  };
}

function masukan(ubah: Partial<MasukanSnapshot> = {}): MasukanSnapshot {
  return {
    tanggal: "2026-12-07",
    dibuatPada: new Date("2026-12-07T01:00:00Z"),
    salesmanId: "SLS-01",
    profil: [profil("SLS-02", "Andi"), profil("SLS-01", "Budi")],
    pabrik: { latitude: -7.25, longitude: 112.75, alamat: null },
    istirahat: null,
    jadwal: [{ kartu: kartu(), stops: [stop(1, 1), stop(2, 2)], items: {}, healthCheck: null }],
    ...ubah,
  };
}

test("stop diurutkan menurut UrutanOverride lalu Urutan", () => {
  const s = petakanSnapshot(masukan({
    jadwal: [{ kartu: kartu(), stops: [stop(1, 1), stop(2, 2, { UrutanOverride: 0 })], items: {}, healthCheck: null }],
  }));
  assert.deepEqual(s.jadwal[0].stops.map((x) => x.jadwalDetailId), [2, 1]);
  assert.deepEqual(s.jadwal[0].stops.map((x) => x.urutanEfektif), [0, 1]);
});

test("tanggal Date menjadi string ISO", () => {
  const s = petakanSnapshot(masukan({
    jadwal: [{ kartu: kartu({ JamJadwal: new Date("2026-12-07T00:30:00Z") }), stops: [], items: {}, healthCheck: null }],
  }));
  assert.equal(s.jadwal[0].jamJadwal, "2026-12-07T00:30:00.000Z");
  assert.equal(s.dibuatPada, "2026-12-07T01:00:00.000Z");
});

test("profil milik salesman token saja", () => {
  const s = petakanSnapshot(masukan());
  assert.equal(s.profil?.salesmanId, "SLS-01");
  assert.equal(s.profil?.nama, "Budi");
  assert.deepEqual(s.profil?.sims, [{ jenisSim: "B1", berlakuHingga: "2027-01-01" }]);
});

test("health check kosong menjadi null", () => {
  const s = petakanSnapshot(masukan());
  assert.equal(s.jadwal[0].healthCheck, null);
  const hc = { Lolos: false, DiperiksaPada: "2026-12-07T00:00:00.000Z", AlasanGagal: "Tensi tinggi" } as HealthCheckRow;
  const s2 = petakanSnapshot(masukan({ jadwal: [{ kartu: kartu(), stops: [], items: {}, healthCheck: hc }] }));
  assert.deepEqual(s2.jadwal[0].healthCheck, { lolos: false, diperiksaPada: "2026-12-07T00:00:00.000Z", alasanGagal: "Tensi tinggi" });
});

test("item per stop ikut stopnya", () => {
  const s = petakanSnapshot(masukan({
    jadwal: [{
      kartu: kartu(), stops: [stop(1, 1)], healthCheck: null,
      items: { 1: [{ SalesOrderDetailID: "D1", ItemID: "ES10", Name: "Es Kristal 10 KG", Qty: 10, Price: 12000 }] },
    }],
  }));
  assert.deepEqual(s.jadwal[0].stops[0].items, [{ salesOrderDetailId: "D1", itemId: "ES10", nama: "Es Kristal 10 KG", qty: 10, harga: 12000 }]);
});

test("kantong per ukuran dikirim dalam jumlah kantong sungguhan, bukan setara 10 KG", () => {
  const s = petakanSnapshot(masukan({
    jadwal: [{
      kartu: kartu({ TotalKantong: 358, KantongCadangan: 7, Kantong10KG: 300, Kantong5KG: 116, Cadangan10KG: 5, Cadangan5KG: 4 }),
      stops: [], items: {}, healthCheck: null,
    }],
  }));
  const j = s.jadwal[0];
  assert.equal(j.totalKantong, 358);
  assert.equal(j.kantongCadangan, 7);
  assert.equal(j.kantong10kg, 300);
  assert.equal(j.kantong5kg, 116);
  assert.equal(j.cadangan10kg, 5);
  assert.equal(j.cadangan5kg, 4);
});
