// Rincian kendaraan dari payload mentah provider GPS (armada_gps_riwayat.
// raw_payload) untuk panel info melayang GPS Kendaraan. Murni — aman di klien.
// Field yang tidak dikirim provider = null (bukan 0), supaya UI bisa
// menyembunyikannya alih-alih menampilkan angka palsu.

export interface RincianKendaraan {
  kode: string | null; // kode internal di akun provider, mis. "PP06"
  driver: string | null;
  lokasi: string | null; // "Tegalombo, Pacitan"
  kmHariIni: number | null;
  odometerKm: number | null;
  mesin: boolean | null; // kunci kontak / ignition
  teganganV: number | null;
  satelit: number | null;
  keadaanProvider: string | null; // Hino: IDLE / DRIVING / ...
  fotoUrl: string | null;
}

const teks = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const angka = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function rincianDariPayload(provider: string, raw: unknown, mesin: boolean | null): RincianKendaraan {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (provider === "solofleet") {
    const kec = teks(r.subd) ?? teks(r.dnm);
    const kota = teks(r.City);
    return {
      kode: teks(r.vehicleid),
      driver: teks(r.dv_nm),
      lokasi: [kec, kota].filter(Boolean).join(", ") || null,
      kmHariIni: angka(r.todaykm),
      odometerKm: angka(r.odokm) || null,
      mesin,
      teganganV: angka(r.powersupply),
      satelit: angka(r.satq),
      keadaanProvider: null,
      fotoUrl: teks(r.imgCar1),
    };
  }
  const info = (r.vehicleLastInfo && typeof r.vehicleLastInfo === "object" ? r.vehicleLastInfo : {}) as Record<string, unknown>;
  const jarakM = angka(info.distance_m);
  return {
    kode: teks(r.name) && teks(r.name) !== teks(r.vin) ? teks(r.name) : null,
    driver: null,
    lokasi: null,
    kmHariIni: null,
    odometerKm: jarakM != null ? Math.round(jarakM / 1000) : null,
    mesin,
    teganganV: null,
    satelit: null,
    keadaanProvider: teks(info.vehicleState),
    fotoUrl: null,
  };
}
