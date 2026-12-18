// Bagian peta rute bersama GPS Kendaraan Es Kristal (vehicle-gps-panel) dan
// Es Balok (gps-es-balok-panel): warna per armada, ikon mitra & pabrik, dan
// hitungan keluar jalur jejak aktual terhadap rute rencana. Hanya klien
// (Leaflet menyentuh `window`).
import L from "leaflet";
import { analisisJejak } from "@/lib/analisis-jejak";

// Rute rencana di peta: pita lebar semi-transparan di BAWAH jejak aktual
// (garis tipis warna sama). Tiap armada punya warnanya sendiri (jalur, nomor
// mitra, ikon truk, garis kartu) agar rute antar-armada tidak tertukar.
// Sengaja tanpa biru (biru = jejak riwayat) dan tanpa merah (merah = keluar jalur).
export const PALET_ARMADA = [
  "#f97316", // oranye
  "#db2777", // merah muda
  "#16a34a", // hijau
  "#9333ea", // ungu
  "#0d9488", // teal
  "#334155", // slate gelap
  "#ca8a04", // kuning tua
  "#0891b2", // sian
  "#65a30d", // hijau muda
  "#c026d3", // fuchsia
  "#b45309", // cokelat
  "#78716c", // abu hangat
];
export const WARNA_JEJAK = "#1d4ed8";
// Sama dengan Validasi Rute (log-pergerakan.tsx).
export const WARNA_KELUAR_JALUR = "#dc2626";

// Mitra selesai: lingkaran putih bertepi warna armada + ✓; belum: isi penuh.
export function ikonStop(nomor: number, selesai: boolean, warna: string) {
  const gaya = selesai
    ? `background:white;color:${warna};border:2px solid ${warna}`
    : `background:${warna};color:white;border:2px solid white`;
  return L.divIcon({
    className: "",
    html: `<div style="width:22px;height:22px;border-radius:9999px;${gaya};display:flex;align-items:center;justify-content:center;font:700 11px/1 system-ui,sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.4)">${selesai ? "✓" : nomor}</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

// Ikon Factory lucide (sama dengan menu Produksi), disisipkan sebagai SVG
// mentah karena divIcon Leaflet hanya menerima string HTML.
const SVG_PABRIK = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16h.01"/><path d="M16 16h.01"/><path d="M3 19a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5a.5.5 0 0 0-.769-.422l-4.462 2.844A.5.5 0 0 1 15 10.5v-2a.5.5 0 0 0-.769-.422L9.77 10.922A.5.5 0 0 1 9 10.5V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2z"/><path d="M8 16h.01"/></svg>`;

export const ikonPabrik = L.divIcon({
  className: "",
  html: `<div style="width:30px;height:30px;border-radius:8px;background:#334155;color:white;border:2px solid white;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 3px rgba(0,0,0,.45)">${SVG_PABRIK}</div>`,
  iconSize: [30, 30],
  iconAnchor: [15, 15],
});

export interface JejakAktual {
  titik: [number, number][];
  waktu: number[];
  kecepatan: (number | null)[];
}

export interface KeluarJalur {
  segmen: [number, number][][];
  kali: number;
  maksM: number;
}

// Bagian jejak yang keluar dari rute rencana — aturan sama dengan Log
// Pergerakan Validasi Rute (analisisJejak: > BATAS_MENYIMPANG_M dari garis
// rute, bukan di area pabrik, cukup lama/jauh supaya bukan pantulan GPS).
export function hitungKeluarJalur(
  jejak: JejakAktual,
  geometri: [number, number][],
  pabrik: { lat: number; lng: number }
): KeluarJalur {
  const a = analisisJejak({
    titik: jejak.titik,
    waktu: jejak.waktu,
    kecepatan: jejak.kecepatan,
    berhenti: [],
    tujuan: [],
    pabrik,
    rencana: geometri.map(([lat, lng]) => ({ lat, lng })),
    final: false,
  });
  let kali = 0;
  let maksM = 0;
  for (const c of a.catatan) {
    if (c.jenis !== "keluar_jalur") continue;
    kali++;
    maksM = Math.max(maksM, c.maksM);
  }
  return { segmen: a.segmenKeluar, kali, maksM };
}
