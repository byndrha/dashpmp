// Penjualan pada Kesimpulan Pengiriman: mitra sekitar rute yang belum pesan
// dan calon mitra (Overture). Murni (tanpa I/O) supaya bisa diuji dan jalan di browser.

import { jarakM, jarakKeGarisM } from "../klasifikasi-berhenti";
import type { AmbangKesimpulan } from "./ambang";
import kategoriOverture from "./kategori-overture.json";

type Titik = { lat: number; lng: number };

export interface MitraKandidat {
  bpId: string;
  nama: string;
  marketing: string | null;
  lat: number;
  lng: number;
  tanggalPesanan: string[]; // YYYY-MM-DD, terbaru dulu, 180 hari
  rataKantong: number | null;
  /** Wilayah | Kecamatan alamat utama mitra (BusinessPartner). */
  wilayah?: string | null;
  kecamatan?: string | null;
}

export type KelompokMitra = "telat_pesan" | "tidur" | "belum_pernah" | "belum_jadwal";

const MS_HARI = 86_400_000;
const hariUtc = (s: string) => Date.parse(`${s}T00:00:00Z`) / MS_HARI;

export function kelompokMitra(
  tanggalPesanan: string[],
  tanggal: string,
  a: AmbangKesimpulan,
): { kelompok: KelompokMitra; intervalHari: number | null; hariSejakPesan: number | null } {
  // Hari unik, hanya sebelum tanggal operasional, terbaru dulu.
  const hari = [...new Set(tanggalPesanan)].filter((d) => d < tanggal).sort().reverse();
  if (hari.length === 0) return { kelompok: "belum_pernah", intervalHari: null, hariSejakPesan: null };

  const hariSejakPesan = hariUtc(tanggal) - hariUtc(hari[0]);
  let intervalHari: number | null = null;
  if (hari.length >= a.mitraMinPesanan) {
    const terakhir = hari.slice(0, 8);
    const selisih: number[] = [];
    for (let i = 1; i < terakhir.length; i++) selisih.push(hariUtc(terakhir[i - 1]) - hariUtc(terakhir[i]));
    selisih.sort((x, y) => x - y);
    const m = selisih.length >> 1;
    intervalHari = selisih.length % 2 ? selisih[m] : (selisih[m - 1] + selisih[m]) / 2;
  }

  if (intervalHari !== null && hariSejakPesan > a.mitraTelatFaktor * intervalHari)
    return { kelompok: "telat_pesan", intervalHari, hariSejakPesan };
  if (hariSejakPesan > a.mitraTidurHari) return { kelompok: "tidur", intervalHari, hariSejakPesan };
  return { kelompok: "belum_jadwal", intervalHari, hariSejakPesan };
}

export function jarakKeJalur(
  t: Titik,
  jalur: Titik[],
  waktu?: (number | null)[],
): { m: number; waktu: number | null } {
  const m = jarakKeGarisM(t, jalur);
  if (m === null) return { m: Infinity, waktu: null };
  // Waktu diambil dari titik jalur terdekat.
  let idx = 0;
  let min = Infinity;
  for (let i = 0; i < jalur.length; i++) {
    const d = jarakM(t, jalur[i]);
    if (d < min) {
      min = d;
      idx = i;
    }
  }
  return { m, waktu: waktu?.[idx] ?? null };
}

export interface MitraSekitar extends MitraKandidat {
  kelompok: KelompokMitra;
  intervalHari: number | null;
  hariSejakPesan: number | null;
  jarakM: number;
  lewatPada: number | null;
}

const URUTAN: Record<KelompokMitra, number> = { telat_pesan: 0, tidur: 1, belum_pernah: 2, belum_jadwal: 3 };

export function pilihMitraSekitar(
  kandidat: MitraKandidat[],
  jalur: Titik[],
  waktu: (number | null)[] | undefined,
  tanggal: string,
  a: AmbangKesimpulan,
): MitraSekitar[] {
  const hasil: MitraSekitar[] = [];
  for (const k of kandidat) {
    const j = jarakKeJalur(k, jalur, waktu);
    if (!(j.m <= a.koridorM)) continue;
    hasil.push({ ...k, ...kelompokMitra(k.tanggalPesanan, tanggal, a), jarakM: j.m, lewatPada: j.waktu });
  }
  return hasil.sort((x, y) => URUTAN[x.kelompok] - URUTAN[y.kelompok] || x.jarakM - y.jarakM);
}

export interface TempatOverture {
  id: string;
  nama: string;
  kategori: string;
  confidence: number;
  lat: number;
  lng: number;
  alamat: string | null;
  /** Telepon & jam buka dari data Overture (null bila tidak tersedia). */
  telepon?: string | null;
  jamBuka?: string | null;
  /** Wilayah/Kecamatan/marketing perkiraan: diambil dari mitra terdekat. */
  wilayah?: string | null;
  kecamatan?: string | null;
  marketing?: string | null;
  acuanJarakM?: number | null;
}

const KATEGORI = new Set<string>(kategoriOverture);

export function pilihCalonMitra(
  tempat: TempatOverture[],
  pinMitra: Titik[],
  jalur: Titik[],
  a: AmbangKesimpulan,
): (TempatOverture & { jarakM: number })[] {
  const hasil: (TempatOverture & { jarakM: number })[] = [];
  for (const t of tempat) {
    if (t.confidence < a.calonConfidenceMin || !KATEGORI.has(t.kategori)) continue;
    const m = jarakKeJalur(t, jalur).m;
    if (!(m <= a.koridorM)) continue;
    if (pinMitra.some((p) => jarakM(t, p) <= a.calonJarakMitraM)) continue;
    hasil.push({ ...t, jarakM: m });
  }
  return hasil.sort((x, y) => x.jarakM - y.jarakM || y.confidence - x.confidence);
}

// Jenis usaha calon mitra dalam bahasa sehari-hari (kategori Overture →
// label singkat). Kategori di luar daftar: garis bawah jadi spasi.
const LABEL_KATEGORI: Record<string, string> = {
  restaurant: "Rumah makan",
  indonesian_restaurant: "Rumah makan Indonesia",
  diner: "Warung makan",
  coffee_shop: "Kedai kopi",
  cafe: "Kafe",
  grocery_store: "Toko kelontong",
  convenience_store: "Minimarket",
  chicken_restaurant: "Rumah makan ayam",
  bakery: "Toko roti",
  fast_food_restaurant: "Restoran cepat saji",
  food_court: "Pujasera",
  tea_room: "Kedai teh",
  seafood_restaurant: "Rumah makan seafood",
  bar: "Bar",
  food_and_drink: "Usaha makanan & minuman",
  food_truck_stand: "Gerobak / food truck",
  fishmonger: "Penjual ikan",
  food_beverage_distributor: "Distributor makanan & minuman",
  farmers_market: "Pasar tani",
  smoothie_juice_bar: "Kedai jus",
  ice_cream_shop: "Toko es krim",
  dessert_shop: "Toko kudapan manis",
  food_and_beverage_store: "Toko makanan & minuman",
  bubble_tea_shop: "Kedai boba",
  shaved_ice_shop: "Kedai es serut",
  night_market: "Pasar malam",
  wholesale_grocer: "Grosir sembako",
  butcher_shop: "Toko daging",
};

export function labelJenisUsaha(kategori: string): string {
  const label = LABEL_KATEGORI[kategori];
  if (label) return label;
  const teks = kategori.replace(/_/g, " ");
  return teks.charAt(0).toUpperCase() + teks.slice(1);
}

export function tautanGoogleMaps(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}
