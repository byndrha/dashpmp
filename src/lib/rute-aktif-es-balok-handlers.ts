// Rute aktif tiap kendaraan PT Es Balok untuk peta GPS Kendaraan: rute
// rencana rit yang sedang berjalan (atau rit berikutnya bila truk masih di
// pabrik) + jejak GPS aktual sejak keluar pabrik — padanan rute aktif Es
// Kristal (getRuteAktifArmada). Tiap PT memanggil lewat actions.ts-nya
// sendiri (guard akses) — sengaja BUKAN "use server" (pola
// papan-pengiriman-es-balok-handlers).
//
// Es Balok tidak punya jam berangkat: perjalanan dideteksi dari GPS
// (keluar → kembali ke pabrik), dan perjalanan ke-i hari itu = rit ke-i
// kendaraan itu (sama dengan Papan & Validasi Rute).
import { getMultiPointRoute } from "@/lib/osrm";
import { perusahaanIdDari } from "@/lib/gps-es-balok-handlers";
import { jejakDiperluas, muatPapanEsBalok } from "@/lib/papan-pengiriman-es-balok-handlers";
import type { KodeEsBalok } from "@/lib/queries/pemesanan-es-balok";
import { getRitValidasi } from "@/lib/queries/validasi-rute-es-balok";
import { titikRencana } from "@/lib/validasi-rute-es-balok/aturan";

type Titik = { lat: number; lng: number };

export interface StopRuteEsBalok {
  urutan: number;
  nama: string;
  lat: number;
  lng: number;
  selesai: boolean; // terdeteksi dikunjungi (diam di dekat pin)
}

export interface RuteAktifEsBalok {
  externalVehicleId: string; // perangkat SoloFleet kendaraan ini
  kendaraan: string; // plat ERP
  ritId: string;
  noDokumen: string;
  urutanRit: number; // rit ke-n kendaraan ini pada tanggalnya
  sudahBerangkat: boolean;
  keluar: number | null; // epoch ms keluar pabrik
  pabrik: Titik;
  stops: StopRuteEsBalok[];
  tanpaTitik: number;
  geometri: [number, number][] | null; // [lat, lng]
  jarakKm: number | null;
  jejak: { titik: [number, number][]; waktu: number[]; kecepatan: (number | null)[] } | null;
}

// Geometri rute rencana per rit+titik — polling 45 detik tidak boleh
// memanggil OSRM ulang tiap kali.
const CACHE_RUTE_MS = 15 * 60_000;
const cacheRute = new Map<string, { kedaluwarsa: number; geometri: [number, number][] | null; jarakKm: number | null }>();

async function geometriRencana(kunci: string, titik: Titik[]) {
  const ada = cacheRute.get(kunci);
  if (ada && ada.kedaluwarsa > Date.now()) return ada;
  let hasil: { geometri: [number, number][] | null; jarakKm: number | null } = { geometri: null, jarakKm: null };
  try {
    const r = await getMultiPointRoute(titik);
    hasil = { geometri: r.geometry, jarakKm: r.distanceKm };
  } catch (err) {
    console.warn("[rute-aktif-es-balok] OSRM gagal:", err instanceof Error ? err.message : err);
  }
  cacheRute.set(kunci, { kedaluwarsa: Date.now() + CACHE_RUTE_MS, ...hasil });
  return hasil;
}

const tanggalWibHariIni = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

export async function muatRuteAktifEsBalok(kode: KodeEsBalok): Promise<RuteAktifEsBalok[]> {
  const tanggal = tanggalWibHariIni();
  const [papan, perusahaanId] = await Promise.all([muatPapanEsBalok(kode, tanggal, true, false), perusahaanIdDari(kode)]);
  const pabrik = papan.pabrik;
  if (!pabrik) return [];

  const hasil = await Promise.all(
    papan.kendaraan.map(async (k): Promise<RuteAktifEsBalok | null> => {
      const v = papan.gps[k.id];
      if (!v) return null;
      const hariIni = papan.perjalanan[k.id] ?? [];
      const lanjutan = (papan.lanjutan[k.id] ?? []).find((l) => l.perjalanan.kembali == null && l.rit);

      // Rit yang sedang berjalan (perjalanan belum kembali), lalu lanjutan
      // dari kemarin, lalu rit berikutnya yang belum berangkat.
      let ritId: string | null = null;
      let urutanRit = 0;
      let keluar: number | null = null;
      const iJalan = hariIni.findIndex((p) => p.kembali == null);
      if (iJalan >= 0 && k.rit[iJalan]) {
        ritId = k.rit[iJalan].id;
        urutanRit = iJalan + 1;
        keluar = hariIni[iJalan].keluar;
      } else if (iJalan < 0 && lanjutan?.rit) {
        ritId = lanjutan.rit.id;
        urutanRit = lanjutan.urutan ?? 1;
        keluar = lanjutan.perjalanan.keluar;
      } else if (iJalan < 0 && k.rit[hariIni.length]) {
        ritId = k.rit[hariIni.length].id;
        urutanRit = hariIni.length + 1;
      }
      if (!ritId) return null;

      try {
        // Urutan tujuan = urutan Validasi Rute (terapkanUrutan), bukan urutan ERP mentah.
        const rit = await getRitValidasi(kode, ritId);
        let tanpaTitik = 0;
        const stops: StopRuteEsBalok[] = [];
        rit.pesanan.forEach((p) => {
          const pin = p.agenId ? papan.pin[p.agenId] : undefined;
          if (!pin) {
            tanpaTitik++;
            return;
          }
          stops.push({ urutan: stops.length + 1, nama: p.agen, lat: pin.lat, lng: pin.lng, selesai: papan.kunjungan[p.id] != null });
        });
        const titik = titikRencana(pabrik, stops);
        const kunci = `${kode}:${ritId}:${titik.map((t) => `${t.lat.toFixed(5)},${t.lng.toFixed(5)}`).join(";")}`;
        const { geometri, jarakKm } = titik.length > 0 ? await geometriRencana(kunci, titik) : { geometri: null, jarakKm: null };

        let jejak: RuteAktifEsBalok["jejak"] = null;
        if (keluar != null) {
          const semua = (await jejakDiperluas(perusahaanId, v, tanggal, pabrik))
            .filter((t) => t.t >= keluar!)
            .sort((a, b) => a.t - b.t);
          jejak = {
            titik: semua.map((t) => [t.lat, t.lng]),
            waktu: semua.map((t) => t.t),
            kecepatan: semua.map((t) => t.spd ?? null),
          };
        }
        return {
          externalVehicleId: v.externalVehicleId,
          kendaraan: k.nama,
          ritId,
          noDokumen: rit.noDokumen,
          urutanRit,
          sudahBerangkat: keluar != null,
          keluar,
          pabrik,
          stops,
          tanpaTitik,
          geometri,
          jarakKm,
          jejak,
        };
      } catch (err) {
        console.warn(`[rute-aktif-es-balok] ${k.nama} gagal:`, err instanceof Error ? err.message : err);
        return null;
      }
    })
  );
  return hasil.filter((r): r is RuteAktifEsBalok => r != null);
}
