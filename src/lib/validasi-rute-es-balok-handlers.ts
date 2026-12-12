// Logika bersama dialog Validasi Rute Es Balok (PMPutra/PMPersada/PMPakis).
// Tiap PT memanggil lewat actions.ts-nya sendiri (guard akses + `oleh` dari
// sesi) — sengaja BUKAN "use server", supaya `kode` tidak bisa dipilih bebas
// dari klien (pola papan-pengiriman-es-balok-handlers).
//
// Fungsi tulis hanya meneruskan ke validasi-rute-es-balok-tulis.ts dan tidak
// mengembalikan data: setiap tulis ERP mengubah versi rit, klien memuat ulang
// lewat muatValidasiEsBalok.
import { AppError } from "@/lib/action-result";
import { perusahaanIdDari } from "@/lib/gps-es-balok-handlers";
import type { AmbangKesimpulan } from "@/lib/kesimpulan/ambang";
import type { MitraKandidat, TempatOverture } from "@/lib/kesimpulan/penjualan";
import { biayaUrutan, optimasiUrutan } from "@/lib/optimasi-rute";
import { getMatriksPenuh, getMultiPointRoute, type RouteLeg } from "@/lib/osrm";
import { intiPlat, jejakDiperluas, titikPabrik } from "@/lib/papan-pengiriman-es-balok-handlers";
import type { TitikJejak } from "@/lib/pengiriman-es-balok/deteksi-tiba";
import { deteksiPerjalanan, pisahPerjalananHari, type Perjalanan } from "@/lib/pengiriman-es-balok/deteksi-perjalanan";
import { getLatestVehiclePositions, type VehiclePositionRow } from "@/lib/queries/armada-gps";
import type { KodeEsBalok } from "@/lib/queries/pemesanan-es-balok";
import {
  getAmbangBalok,
  getKandidatAgenEsBalok,
  getPesananBelumTerjadwal,
  getPinAgenEsBalok,
  getRitValidasi,
  getSopirEsBalok,
  getTempatOvertureEsBalok,
  type KotakWilayah,
  type PesananValidasi,
  type RitValidasi,
} from "@/lib/queries/validasi-rute-es-balok";
import {
  batalSelesaiMuat,
  keluarkanPesanan,
  pindahPesanan,
  samakanQtyPesanan,
  simpanAmbangBalok,
  simpanCatatanRit,
  simpanUrutan,
  tambahPesanan,
  tandaiSelesaiMuat,
  ubahKruRit,
  type Oleh,
} from "@/lib/queries/validasi-rute-es-balok-tulis";
import { perjalananRit, titikRencana, type UrutanSimpan } from "@/lib/validasi-rute-es-balok/aturan";

type Titik = { lat: number; lng: number };

export interface DataValidasiEsBalok {
  rit: RitValidasi;
  sopirPilihan: { id: string; nama: string }[];
  pabrik: Titik | null;
  pin: Record<string, Titik>; // per AgenID pesanan rit ini
  jejak: TitikJejak[];
  perjalanan: Perjalanan | null;
  sudahKeluarPabrik: boolean;
  // null bila titikRencana kosong (tanpa pabrik / tanpa satu pun pin) atau OSRM gagal.
  rencana: { geometry: [number, number][]; jarakKm: number; durasiMenit: number; legs: RouteLeg[] } | null;
  posisi: VehiclePositionRow | null;
  ambang: AmbangKesimpulan;
}

export interface DataPenjualanEsBalok {
  mitra: MitraKandidat[];
  overture: TempatOverture[];
}

const MAKS_TUJUAN_OPTIMASI = 40;
const MAKS_TITIK_JALUR = 5000;
const MAKS_URUTAN = 200;
const M_PER_DERAJAT_LAT = 111_320;
const JEDA_JENDELA_MS = 15 * 60_000;

// ---------------------------------------------------------------------------
// Validasi masukan (argumen server action bisa apa saja dari klien)
// ---------------------------------------------------------------------------

function idWajib(v: unknown, label: string): string {
  if (typeof v !== "string" || !v.trim() || v.trim().length > 16) throw new AppError(`${label} tidak valid`);
  return v.trim();
}

function versiWajib(v: unknown): string {
  if (typeof v !== "string" || v.length > 200_000) throw new AppError("Versi data tidak valid — muat ulang");
  return v;
}

function teksOpsional(v: unknown, label: string): string | null {
  if (v == null) return null;
  if (typeof v !== "string" || v.length > 2000) throw new AppError(`${label} tidak valid`);
  return v;
}

const titikValid = (p: unknown): p is Titik =>
  typeof p === "object" &&
  p != null &&
  Number.isFinite((p as Titik).lat) &&
  Number.isFinite((p as Titik).lng) &&
  Math.abs((p as Titik).lat) <= 90 &&
  Math.abs((p as Titik).lng) <= 180;

// ---------------------------------------------------------------------------
// Baca
// ---------------------------------------------------------------------------

interface GpsRit {
  pabrik: Titik | null;
  posisi: VehiclePositionRow | null;
  jejak: TitikJejak[];
  perjalanan: Perjalanan | null;
}

/**
 * GPS rit: kendaraan dicocokkan lewat plat, jejak tanggal rit (diperluas
 * lintas tengah malam), perjalanan ke-i hari itu = rit ke-i kendaraan itu.
 * Rit lanjutan tetap dihitung dari tanggal rit itu sendiri. Galat GPS hanya
 * diberi peringatan (jejak kosong); `ketat` = galat dilempar, dan pabrik tak
 * diketahui pada kendaraan ber-GPS juga dianggap galat.
 */
async function gpsRit(kode: KodeEsBalok, rit: RitValidasi, ketat = false): Promise<GpsRit> {
  const perusahaanId = await perusahaanIdDari(kode);
  const [semuaPosisi, pabrik] = await Promise.all([getLatestVehiclePositions(perusahaanId), titikPabrik(perusahaanId)]);
  const posisi = semuaPosisi.find((p) => intiPlat(p.plateRaw) === intiPlat(rit.kendaraanNama)) ?? null;
  if (!posisi) return { pabrik, posisi: null, jejak: [], perjalanan: null };
  if (ketat && !pabrik) throw new Error("Lokasi pabrik tidak diketahui");
  try {
    const jejak = await jejakDiperluas(perusahaanId, posisi, rit.tanggal, pabrik);
    const awalHari = Date.parse(`${rit.tanggal}T00:00:00+07:00`);
    let perjalanan: Perjalanan | null = null;
    if (pabrik) {
      const { hariIni } = pisahPerjalananHari(deteksiPerjalanan(jejak, pabrik), awalHari);
      perjalanan = perjalananRit(hariIni, rit.urutanRit, rit.id);
    }
    // Deteksi memakai jejak diperluas penuh; yang dikirim ke klien hanya
    // jendela perjalanan ±15 menit (tanpa perjalanan: hari rit 00.00–24.00 WIB).
    const [dari, sampai] = perjalanan
      ? [perjalanan.keluar - JEDA_JENDELA_MS, (perjalanan.kembali ?? Date.now()) + JEDA_JENDELA_MS]
      : [awalHari, awalHari + 24 * 3600_000];
    return { pabrik, posisi, jejak: jejak.filter((t) => t.t >= dari && t.t <= sampai), perjalanan };
  } catch (err) {
    if (ketat) throw err;
    console.warn(`[validasi-rute-es-balok] jejak ${rit.kendaraanNama} gagal:`, err instanceof Error ? err.message : err);
    return { pabrik, posisi, jejak: [], perjalanan: null };
  }
}

const agenRit = (rit: RitValidasi) => rit.pesanan.map((p) => p.agenId).filter((a): a is string => !!a);

export async function muatValidasiEsBalok(kode: KodeEsBalok, ritId: string): Promise<DataValidasiEsBalok> {
  const id = idWajib(ritId, "Rit");
  const [rit, sopirPilihan, ambang] = await Promise.all([getRitValidasi(kode, id), getSopirEsBalok(kode), getAmbangBalok(kode)]);
  const [pin, gps] = await Promise.all([getPinAgenEsBalok(kode, agenRit(rit)), gpsRit(kode, rit)]);

  let rencana: DataValidasiEsBalok["rencana"] = null;
  const titik = titikRencana(
    gps.pabrik,
    rit.pesanan.map((p) => (p.agenId ? (pin[p.agenId] ?? null) : null))
  );
  if (titik.length > 0) {
    try {
      const r = await getMultiPointRoute(titik);
      rencana = { geometry: r.geometry, jarakKm: r.distanceKm, durasiMenit: r.durationMinutes, legs: r.legs };
    } catch (err) {
      console.warn(`[validasi-rute-es-balok] rute rencana rit ${id} gagal:`, err instanceof Error ? err.message : err);
    }
  }

  return {
    rit,
    sopirPilihan,
    pabrik: gps.pabrik,
    pin,
    jejak: gps.jejak,
    perjalanan: gps.perjalanan,
    sudahKeluarPabrik: gps.perjalanan != null,
    rencana,
    posisi: gps.posisi,
    ambang,
  };
}

/**
 * Usulan urutan tujuan tercepat (pabrik → tujuan → pabrik). Hanya pesanan
 * ber-pin yang dioptimasi; pesanan tanpa pin tetap di akhir dengan urutan
 * sekarang. `kunciIds` = pesanan yang tetap di posisinya di antara tujuan
 * ber-pin (node solver: 0 = pabrik, k = tujuan ber-pin ke-k). Hanya
 * menghitung — urutan disimpan klien lewat simpanUrutan.
 */
export async function usulanUrutanEsBalok(
  kode: KodeEsBalok,
  ritId: string,
  kunciIds: string[]
): Promise<{ urutan: string[]; sekarang: { menit: number; km: number }; usulan: { menit: number; km: number } }> {
  const id = idWajib(ritId, "Rit");
  if (!Array.isArray(kunciIds) || kunciIds.length > MAKS_TUJUAN_OPTIMASI || !kunciIds.every((k) => typeof k === "string")) {
    throw new AppError("Tujuan terkunci tidak valid");
  }
  const rit = await getRitValidasi(kode, id);
  const perusahaanId = await perusahaanIdDari(kode);
  const [pin, pabrik] = await Promise.all([getPinAgenEsBalok(kode, agenRit(rit)), titikPabrik(perusahaanId)]);
  if (!pabrik) throw new AppError("Lokasi pabrik belum diketahui");

  const berpin: { id: string; titik: Titik }[] = [];
  const tanpaPin: string[] = [];
  for (const p of rit.pesanan) {
    const t = p.agenId ? pin[p.agenId] : undefined;
    if (t) berpin.push({ id: p.id, titik: t });
    else tanpaPin.push(p.id);
  }
  if (berpin.length < 2) throw new AppError("Butuh ≥ 2 tujuan berpin");
  if (berpin.length > MAKS_TUJUAN_OPTIMASI) throw new AppError(`Maksimal ${MAKS_TUJUAN_OPTIMASI} tujuan per optimasi`);

  const kunciSet = new Set(kunciIds);
  const kunci = new Set(berpin.flatMap((b, i) => (kunciSet.has(b.id) ? [i + 1] : [])));
  let matriks: { durasi: number[][]; jarak: number[][] };
  try {
    matriks = await getMatriksPenuh([pabrik, ...berpin.map((b) => b.titik)]);
  } catch (err) {
    console.error("[validasi-rute-es-balok] optimasi gagal:", err instanceof Error ? err.message : err);
    throw new AppError("Gagal menghitung rute optimal");
  }
  const usulan = optimasiUrutan(matriks.durasi, kunci);
  const sekarang = berpin.map((_, i) => i + 1);
  const ringkas = (u: number[]) => ({
    menit: Math.round(biayaUrutan(matriks.durasi, u) / 60),
    km: Math.round(biayaUrutan(matriks.jarak, u) / 100) / 10,
  });
  return {
    urutan: [...usulan.map((k) => berpin[k - 1].id), ...tanpaPin],
    sekarang: ringkas(sekarang),
    usulan: ringkas(usulan),
  };
}

/**
 * Data Penjualan: agen ber-pin di kotak jalur (+ koridorM) yang tidak ada
 * di rit ini, dan tempat Overture di kotak yang sama. Pemilihan
 * (pilihMitraSekitar/pilihCalonMitra) dilakukan di klien.
 */
export async function muatPenjualanEsBalok(kode: KodeEsBalok, ritId: string, jalur: Titik[]): Promise<DataPenjualanEsBalok> {
  const id = idWajib(ritId, "Rit");
  if (!Array.isArray(jalur) || jalur.length > MAKS_TITIK_JALUR || !jalur.every(titikValid)) {
    throw new AppError("Jalur tidak valid");
  }
  if (jalur.length === 0) return { mitra: [], overture: [] };
  const [rit, ambang] = await Promise.all([getRitValidasi(kode, id), getAmbangBalok(kode)]);

  const lats = jalur.map((t) => t.lat);
  const lngs = jalur.map((t) => t.lng);
  const dLat = ambang.koridorM / M_PER_DERAJAT_LAT;
  const latMin = Math.min(...lats) - dLat;
  const latMax = Math.max(...lats) + dLat;
  const tengahLat = (latMin + latMax) / 2;
  const dLng = ambang.koridorM / (M_PER_DERAJAT_LAT * Math.max(0.1, Math.cos((tengahLat * Math.PI) / 180)));
  const kotak: KotakWilayah = { latMin, latMax, lngMin: Math.min(...lngs) - dLng, lngMax: Math.max(...lngs) + dLng };

  const [mitra, overture] = await Promise.all([
    getKandidatAgenEsBalok(kode, kotak, rit.tanggal, new Set(agenRit(rit).map((a) => a.trim()))),
    getTempatOvertureEsBalok(kotak, ambang.calonConfidenceMin),
  ]);
  return { mitra, overture };
}

/** Pesanan tanggal rit yang belum masuk rit mana pun (pilihan Tambah). */
export async function muatPesananBelumTerjadwalEsBalok(kode: KodeEsBalok, ritId: string): Promise<PesananValidasi[]> {
  const rit = await getRitValidasi(kode, idWajib(ritId, "Rit"));
  return getPesananBelumTerjadwal(kode, rit.tanggal);
}

// ---------------------------------------------------------------------------
// Tulis — `oleh` selalu dari sesi (actions.ts), bukan dari klien
// ---------------------------------------------------------------------------

export async function ubahKruRitEsBalok(
  kode: KodeEsBalok,
  ritId: string,
  versi: string,
  data: { sopirId: string | null; kernetId: string | null; catatanErp: string | null },
  oleh: Oleh
): Promise<void> {
  if (typeof data !== "object" || data == null) throw new AppError("Data kru tidak valid");
  await ubahKruRit(
    kode,
    idWajib(ritId, "Rit"),
    versiWajib(versi),
    {
      sopirId: data.sopirId == null || data.sopirId === "" ? null : idWajib(data.sopirId, "Sopir"),
      kernetId: data.kernetId == null || data.kernetId === "" ? null : idWajib(data.kernetId, "Kernet"),
      catatanErp: teksOpsional(data.catatanErp, "Catatan ERP"),
    },
    oleh
  );
}

export async function keluarkanPesananEsBalok(kode: KodeEsBalok, ritId: string, versi: string, pemesananId: string, oleh: Oleh) {
  await keluarkanPesanan(kode, idWajib(ritId, "Rit"), versiWajib(versi), idWajib(pemesananId, "Pesanan"), oleh);
}

export async function pindahPesananEsBalok(
  kode: KodeEsBalok,
  ritAsal: string,
  versiAsal: string,
  ritTujuan: string,
  pemesananId: string,
  oleh: Oleh
) {
  await pindahPesanan(
    kode,
    idWajib(ritAsal, "Rit asal"),
    versiWajib(versiAsal),
    idWajib(ritTujuan, "Rit tujuan"),
    idWajib(pemesananId, "Pesanan"),
    oleh
  );
}

export async function tambahPesananEsBalok(kode: KodeEsBalok, ritId: string, versi: string, pemesananId: string, oleh: Oleh) {
  await tambahPesanan(kode, idWajib(ritId, "Rit"), versiWajib(versi), idWajib(pemesananId, "Pesanan"), oleh);
}

export async function samakanQtyPesananEsBalok(
  kode: KodeEsBalok,
  pemesananId: string,
  versi: string,
  alasan: { kategori: string; teks: string | null },
  oleh: Oleh
) {
  if (typeof alasan !== "object" || alasan == null || typeof alasan.kategori !== "string") {
    throw new AppError("Alasan tidak valid");
  }
  await samakanQtyPesanan(
    kode,
    idWajib(pemesananId, "Pesanan"),
    versiWajib(versi),
    { kategori: alasan.kategori, teks: teksOpsional(alasan.teks, "Keterangan alasan") },
    oleh
  );
}

export async function simpanUrutanEsBalok(kode: KodeEsBalok, ritId: string, urutan: UrutanSimpan[], oleh: Oleh) {
  if (!Array.isArray(urutan) || urutan.length > MAKS_URUTAN) throw new AppError("Urutan tidak valid");
  await simpanUrutan(kode, idWajib(ritId, "Rit"), urutan, oleh);
}

export async function simpanCatatanRitEsBalok(kode: KodeEsBalok, ritId: string, teks: string, oleh: Oleh) {
  await simpanCatatanRit(kode, idWajib(ritId, "Rit"), teksOpsional(teks, "Catatan") ?? "", oleh);
}

export async function tandaiSelesaiMuatEsBalok(kode: KodeEsBalok, ritId: string, oleh: Oleh) {
  await tandaiSelesaiMuat(kode, idWajib(ritId, "Rit"), oleh);
}

/** Batal Selesai Muat; "sudah keluar pabrik" dihitung di server dari GPS (perjalanan rit terdeteksi). */
export async function batalSelesaiMuatEsBalok(kode: KodeEsBalok, ritId: string, oleh: Oleh) {
  const rit = await getRitValidasi(kode, idWajib(ritId, "Rit"));
  // Gagal tertutup: galat GPS bukan berarti belum keluar pabrik. Kendaraan
  // tanpa perangkat / tanpa titik tetap dihitung belum keluar.
  let perjalanan: Perjalanan | null;
  try {
    ({ perjalanan } = await gpsRit(kode, rit, true));
  } catch (err) {
    console.warn(`[validasi-rute-es-balok] cek GPS batal Selesai Muat rit ${rit.id} gagal:`, err instanceof Error ? err.message : err);
    throw new AppError("GPS tidak bisa dicek — coba lagi");
  }
  await batalSelesaiMuat(kode, rit.id, perjalanan != null, oleh);
}

export async function simpanAmbangEsBalok(kode: KodeEsBalok, ambang: unknown, oleh: Oleh) {
  if (typeof ambang !== "object" || ambang == null || Array.isArray(ambang)) throw new AppError("Ambang tidak valid");
  await simpanAmbangBalok(kode, ambang, oleh);
}
