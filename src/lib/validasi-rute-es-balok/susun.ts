// Penyusunan data dialog Validasi Rute Es Balok: masukan analisis jejak GPS
// dan teks Bagikan. Murni — tanpa impor db/server, aman dipakai komponen klien.
import type { MasukanAnalisis } from "@/lib/analisis-jejak";
import type { TujuanRute } from "@/lib/klasifikasi-berhenti";
import type { Perjalanan } from "@/lib/pengiriman-es-balok/deteksi-perjalanan";
import type { TitikJejak } from "@/lib/pengiriman-es-balok/deteksi-tiba";
import type { RitValidasi } from "@/lib/queries/validasi-rute-es-balok";

type Titik = { lat: number; lng: number };

// Jejak dianalisis dalam jendela keluar − 5 menit … kembali + 5 menit.
const JEDA_JENDELA_MS = 5 * 60_000;
const WIB_MS = 7 * 3600_000;

const iso = (t: number) => new Date(t).toISOString();

/**
 * Masukan analisisJejak untuk satu rit. null bila perjalanan belum
 * terdeteksi. Tujuan hanya pesanan ber-pin; `nomor` = nomor kartu (urutan
 * daftar, termasuk yang tanpa pin); `id` = Number(PemesananID) (ID ERP
 * selalu digit). `rencana` = geometri OSRM [lng, lat].
 */
export function masukanAnalisis(d: {
  pesanan: { id: string; agen: string; agenId: string | null }[];
  pin: Record<string, Titik>;
  jejak: TitikJejak[];
  perjalanan: Perjalanan | null;
  pabrik: Titik | null;
  rencana: [number, number][] | null;
}): MasukanAnalisis | null {
  const p = d.perjalanan;
  if (!p) return null;
  const dari = p.keluar - JEDA_JENDELA_MS;
  const sampai = p.kembali == null ? Infinity : p.kembali + JEDA_JENDELA_MS;
  const jejak = d.jejak.filter((t) => t.t >= dari && t.t <= sampai).sort((a, b) => a.t - b.t);

  const tujuan: TujuanRute[] = d.pesanan.flatMap((x, i) => {
    const pin = x.agenId ? d.pin[x.agenId] : undefined;
    return pin ? [{ id: Number(x.id), nama: x.agen, nomor: i + 1, lat: pin.lat, lng: pin.lng }] : [];
  });

  return {
    titik: jejak.map((t): [number, number] => [t.lat, t.lng]),
    waktu: jejak.map((t) => t.t),
    kecepatan: jejak.map((t) => t.spd),
    berhenti: p.berhenti.map((b) => ({
      lat: b.lat,
      lng: b.lng,
      mulai: iso(b.mulai),
      selesai: iso(b.selesai),
      menit: Math.round((b.selesai - b.mulai) / 60_000),
    })),
    tujuan,
    pabrik: d.pabrik,
    rencana: (d.rencana ?? []).map(([lng, lat]) => ({ lat, lng })),
    final: p.kembali != null,
  };
}

const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const dua = (n: number) => String(n).padStart(2, "0");
const ribuan = (n: number) => n.toLocaleString("id-ID");

/** "YYYY-MM-DD" → "dd MMM yyyy" (bulan Indonesia). */
export function tanggalPanjang(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return `${dua(d)} ${BULAN[m - 1] ?? "?"} ${y}`;
}

/** Epoch ms → "hh.mm" WIB. */
export function jamWibTitik(ms: number): string {
  const t = new Date(ms + WIB_MS);
  return `${dua(t.getUTCHours())}.${dua(t.getUTCMinutes())}`;
}

/** Teks Bagikan satu rit (qty = realisasi, sama dasar dengan muatan setara). */
export function teksBagikan(d: { rit: RitValidasi; perjalanan: Perjalanan | null; rencanaKm: number | null }): string {
  const { rit, perjalanan } = d;
  const setara = rit.pesanan.reduce((n, p) => n + p.setara, 0);
  const baris = [
    `Validasi Rute — ${rit.kendaraanNama} · Rit DO ${rit.nomor} · ${tanggalPanjang(rit.tanggal)}`,
    `Sopir: ${rit.sopir ?? "-"}${rit.kernet ? " · " + rit.kernet : ""}`,
    `Muatan: ${ribuan(setara)} / ${rit.kapasitas != null ? ribuan(rit.kapasitas) : "-"} balok setara`,
    ...rit.pesanan.map(
      (p, i) =>
        `${i + 1}. ${p.agen} — Kecil ${ribuan(p.kecilRealisasi ?? 0)} · Besar ${ribuan(p.besarRealisasi ?? 0)}${
          p.wilayah ? " (" + p.wilayah + ")" : ""
        }`
    ),
  ];
  if (d.rencanaKm != null) {
    baris.push(`Jarak rencana: ${d.rencanaKm.toLocaleString("id-ID", { maximumFractionDigits: 1 })} km`);
  }
  if (perjalanan) {
    baris.push(`Keluar ${jamWibTitik(perjalanan.keluar)} · Kembali ${perjalanan.kembali != null ? jamWibTitik(perjalanan.kembali) : "-"}`);
  }
  return baris.join("\n");
}
