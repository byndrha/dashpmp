// Masukan Kesimpulan untuk rit Es Balok. Murni — memetakan data rit + GPS ke
// MasukanKesimpulan milik modul netral lib/kesimpulan; tanpa I/O.
import type { AnalisisJejak, MasukanAnalisis } from "@/lib/analisis-jejak";
import { balokSetara } from "@/lib/balok-setara";
import { nilaiKesimpulan, statusAkhir } from "@/lib/kesimpulan/aturan";
import type { AmbangKesimpulan } from "@/lib/kesimpulan/ambang";
import type { Kesimpulan, MasukanKesimpulan, Temuan } from "@/lib/kesimpulan/tipe";
import type { Perjalanan } from "@/lib/pengiriman-es-balok/deteksi-perjalanan";
import type { RitValidasi } from "@/lib/queries/validasi-rute-es-balok";

const WIB = "+07:00";
const iso = (ms: number) => new Date(ms).toISOString();

export function masukanKesimpulanEsBalok(d: {
  rit: RitValidasi;
  perjalanan: Perjalanan | null;
  analisis: AnalisisJejak | null;
  masukanAnalisis: MasukanAnalisis | null;
  rencana: { durasiMenit: number } | null;
  sekarang: string;
}): MasukanKesimpulan {
  const { rit, perjalanan: p, analisis, masukanAnalisis: ma, rencana } = d;
  const keluar = p ? iso(p.keluar) : null;
  return {
    sekarang: d.sekarang,
    jadwal: {
      // Tanpa jadwal jam di ERP Es Balok: jam jadwal = keberangkatan (telat 0)
      // atau 00.00 WIB tanggal rit bila belum berangkat.
      jamJadwal: keluar ?? iso(Date.parse(`${rit.tanggal}T00:00:00${WIB}`)),
      mulaiMuat: null,
      selesaiMuat: rit.selesaiMuat?.pada ?? null,
      berangkat: keluar,
      estimasiKembali: p && rencana ? iso(p.keluar + rencana.durasiMenit * 60_000) : null,
      tiba: p?.kembali != null ? { jam: iso(p.kembali), sumber: "OTOMATIS" } : null,
      muatan: rit.pesanan.reduce((n, x) => n + x.setara, 0),
      kapasitas: rit.kapasitas,
      retur: rit.pesanan.reduce((n, x) => n + balokSetara(x.kecilRetur, x.besarRetur), 0),
    },
    cekBerangkat: null,
    cekDatang: null,
    healthCheck: null,
    adaDriver: false,
    jumlahBan: 6,
    jejak:
      ma && analisis
        ? {
            analisis,
            titik: ma.titik,
            waktu: ma.waktu,
            kecepatan: ma.kecepatan,
            final: ma.final,
            adaRencana: rencana != null,
          }
        : null,
    tujuan: (ma?.tujuan ?? []).map((t) => ({ id: t.id, nomor: t.nomor, nama: t.nama, lat: t.lat, lng: t.lng })),
    catatan: { istirahat: [], bbm: [], sos: [], terkendala: [] },
  };
}

/**
 * Es Balok tidak punya inspeksi satpam maupun aplikasi driver: buang bahasan
 * inspeksi, pihak satpam, dan temuan Health Check "tanpa driver".
 */
export function saringTemuanEsBalok(t: Temuan[]): Temuan[] {
  return t.filter((x) => x.bahasan !== "inspeksi" && x.pihak !== "satpam" && x.kode !== "health_check");
}

/** Kesimpulan dengan temuan tersaring dan status dihitung ulang dari temuan itu. */
export function nilaiKesimpulanEsBalok(m: MasukanKesimpulan, a: AmbangKesimpulan): Kesimpulan {
  const k = nilaiKesimpulan(m, a);
  const temuan = saringTemuanEsBalok(k.temuan);
  return { ...k, temuan, status: m.jadwal.berangkat ? statusAkhir(temuan) : "belum_berangkat" };
}

const MAKS_TITIK_PENJUALAN = 1500;

/**
 * Jalur untuk mencari peluang penjualan: jejak GPS aktual bila ada, kalau
 * tidak rute rencana (OSRM [lng, lat]). Dikurangi merata agar muatan kecil.
 */
export function jalurPenjualanEsBalok(
  ma: Pick<MasukanAnalisis, "titik" | "waktu"> | null,
  rencana: [number, number][] | null
): { jalur: { lat: number; lng: number }[]; waktu: (number | null)[] } {
  const titik: { lat: number; lng: number }[] =
    ma && ma.titik.length >= 2 ? ma.titik.map(([lat, lng]) => ({ lat, lng })) : (rencana ?? []).map(([lng, lat]) => ({ lat, lng }));
  const waktu: (number | null)[] = ma && ma.titik.length >= 2 ? ma.waktu : titik.map(() => null);
  if (titik.length <= MAKS_TITIK_PENJUALAN) return { jalur: titik, waktu };
  const langkah = (titik.length - 1) / (MAKS_TITIK_PENJUALAN - 1);
  const idx = Array.from({ length: MAKS_TITIK_PENJUALAN }, (_, i) => Math.round(i * langkah));
  return { jalur: idx.map((i) => titik[i]), waktu: idx.map((i) => waktu[i] ?? null) };
}
