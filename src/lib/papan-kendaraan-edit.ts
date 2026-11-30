// Logika murni edit langsung Papan per Kendaraan (spec 2026-11-30 "C"):
// keputusan seret-lepas di klien, aturan tolak di server, urutan drop, dan
// selisih kantong saat qty diubah. Tanpa import "@/..." agar bisa diuji
// langsung dengan node --test.

export type StatusJadwal = "Draft" | "Terbit";

export const PESAN_QTY_BARIS_JAMAK = "Lebih dari satu baris — ubah lewat Ubah Pemesanan";

/**
 * Ubah qty dari kartu hanya untuk SO dengan TEPAT satu baris jual varian itu
 * (updateSalesOrderDetailQty mengubah satu baris; qty kartu = jumlah semua
 * baris). null = boleh; selain itu alasan penolakan.
 */
export function alasanTolakUbahQty(jumlahBarisJual: number): string | null {
  if (jumlahBarisJual > 1) return `${PESAN_QTY_BARIS_JAMAK}.`;
  return null;
}

/**
 * Tujuan pindah pesanan — bentuk yang sama dengan input pindahkanPesananAction.
 * `tanggal` (pengiriman baru) = tanggal operasional papan; server menolak bila
 * `jam` jatuh di luar jendela tanggal itu.
 */
export type TujuanPindah = { jadwalId: number } | { armadaId: number; jam: string; tanggal?: string } | "belum";

/** Wadah kartu di papan: baris Belum Dijadwalkan, pengiriman nyata, atau slot pengiriman baru (klien saja). */
export type WadahSeret =
  | { jenis: "belum" }
  | { jenis: "pengiriman"; jadwalId: number; draf: boolean }
  | { jenis: "baru"; armadaId: number; jam: string };

export interface KartuUrut {
  salesOrderId: string;
  jadwalDetailId: number | null;
  cadangan: boolean;
}

export type KeputusanSeret =
  | { aksi: "abaikan" }
  | { aksi: "tolak"; pesan: string }
  | { aksi: "urut"; jadwalId: number; urutanJadwalDetailIds: number[] }
  | { aksi: "pindah"; tujuan: TujuanPindah };

/**
 * Urutan drop baru setelah kartu `aktif` digeser ke posisi kartu `atas` di
 * pengiriman yang sama — aturan yang sama dengan Validasi Rute
 * (route-validation-dialog handleDragEnd): hanya tujuan antar (non-cadangan)
 * yang diurutkan (arrayMove), muatan cadangan selalu di akhir urutan.
 * null bila tidak ada perubahan / salah satu kartu cadangan / tidak ditemukan.
 */
export function urutanSetelahGeser(pesanan: KartuUrut[], aktif: string, atas: string): number[] | null {
  if (aktif === atas) return null;
  const tujuan = pesanan.filter((k) => !k.cadangan && k.jadwalDetailId != null);
  const cadangan = pesanan.filter((k) => k.cadangan && k.jadwalDetailId != null);
  const dari = tujuan.findIndex((k) => k.salesOrderId === aktif);
  const ke = tujuan.findIndex((k) => k.salesOrderId === atas);
  if (dari === -1 || ke === -1) return null;
  const baru = [...tujuan];
  const [dipindah] = baru.splice(dari, 1);
  baru.splice(ke, 0, dipindah);
  return [...baru, ...cadangan].map((k) => k.jadwalDetailId as number);
}

/**
 * Keputusan saat kartu dilepas di papan (klien). Server tetap memeriksa
 * ulang semuanya — ini hanya supaya kartu langsung kembali tanpa memanggil
 * server untuk seretan yang pasti ditolak.
 * - SO terhapus & pengiriman Terbit (asal/tujuan) tidak bisa diubah.
 * - Pengiriman sama + dilepas di atas kartu lain → atur urutan drop.
 * - Lain-lain → pindah ke tujuan (Belum Dijadwalkan / pengiriman / slot baru).
 */
export function putuskanSeret(input: {
  kartu: { salesOrderId: string; cadangan: boolean; soTerhapus: boolean };
  asal: WadahSeret;
  tujuan: WadahSeret | null;
  /** Kartu tempat dilepas (bila dilepas di atas kartu), null bila di area kosong wadah. */
  atasSalesOrderId: string | null;
  /** Isi pengiriman asal, untuk atur urutan. */
  pesananAsal: KartuUrut[];
}): KeputusanSeret {
  const { kartu, asal, tujuan } = input;
  if (!tujuan) return { aksi: "abaikan" };
  if (kartu.soTerhapus) return { aksi: "tolak", pesan: "SO ini sudah dihapus — tidak bisa dipindah." };
  if (asal.jenis === "pengiriman" && !asal.draf) {
    return { aksi: "tolak", pesan: "Pengiriman asal sudah Terbit — terkunci." };
  }
  if (tujuan.jenis === "pengiriman" && !tujuan.draf) {
    return { aksi: "tolak", pesan: "Pengiriman tujuan sudah Terbit — tidak bisa menerima pesanan." };
  }
  if (asal.jenis === "belum" && tujuan.jenis === "belum") return { aksi: "abaikan" };
  if (asal.jenis === "pengiriman" && tujuan.jenis === "pengiriman" && asal.jadwalId === tujuan.jadwalId) {
    if (!input.atasSalesOrderId) return { aksi: "abaikan" };
    if (kartu.cadangan) {
      return { aksi: "tolak", pesan: "Muatan cadangan tidak punya nomor drop — selalu di akhir urutan." };
    }
    const urutan = urutanSetelahGeser(input.pesananAsal, kartu.salesOrderId, input.atasSalesOrderId);
    return urutan ? { aksi: "urut", jadwalId: asal.jadwalId, urutanJadwalDetailIds: urutan } : { aksi: "abaikan" };
  }
  if (tujuan.jenis === "belum") return { aksi: "pindah", tujuan: "belum" };
  if (tujuan.jenis === "pengiriman") return { aksi: "pindah", tujuan: { jadwalId: tujuan.jadwalId } };
  return { aksi: "pindah", tujuan: { armadaId: tujuan.armadaId, jam: tujuan.jam } };
}

export interface KeadaanSo {
  ada: boolean;
  terhapus: boolean;
  punyaDO: boolean;
  takeAway: boolean;
  /** Status semua pengiriman aktif yang memuat SO ini. */
  penugasan: StatusJadwal[];
}

/** Aturan tolak server untuk pindah pesanan & ubah qty; null = boleh. */
export function alasanTolakEdit(so: KeadaanSo): string | null {
  if (!so.ada) return "Pesanan tidak ditemukan — muat ulang papan.";
  if (so.terhapus) return "SO ini sudah dihapus — tidak bisa diubah.";
  if (so.takeAway) return "Pesanan Ambil Sendiri tidak diatur dari papan ini.";
  if (so.penugasan.includes("Terbit")) return "Pesanan ini ada di pengiriman yang sudah Terbit — terkunci.";
  if (so.punyaDO) return "Pesanan ini sudah ber-DO — tidak bisa diubah dari sini.";
  if (so.penugasan.length > 1) {
    return "Pesanan ini tercatat di lebih dari satu pengiriman — bereskan dulu di Papan Pengiriman.";
  }
  return null;
}

/** Selisih kantong (setara 10 KG, 5 KG = setengah — konvensi cek kapasitas) bila qty jual satu varian diubah. */
export function selisihKantong(variant: "10kg" | "5kg", qtyLama: number, qtyBaru: number): number {
  const faktor = variant === "5kg" ? 0.5 : 1;
  return (qtyBaru - qtyLama) * faktor;
}

/** Qty kantong yang sah diketik di kartu: bilangan bulat 1..100.000. */
export function qtySah(qty: number): boolean {
  return Number.isInteger(qty) && qty > 0 && qty <= 100_000;
}

/**
 * Galat batas keras kapasitas dari assertWithinCapacity (pengiriman-jadwal.ts:
 * "Total muatan (…) melebihi kapasitas maksimum armada (…)") — dipakai untuk
 * mengubahnya menjadi jawaban "penuh" + pilihan, bukan toast galat.
 */
export function galatKapasitas(pesan: string): boolean {
  return /melebihi kapasitas/i.test(pesan);
}

/**
 * Jam awal "Kirim di pengiriman berikutnya": instan (ms) dibulatkan ke atas
 * ke kelipatan `langkahMenit` berikutnya. NaN/tak hingga → null.
 */
/**
 * Instan (ms) berada di jendela tanggal operasional `businessDate`
 * (rollover 14.00 WIB): (d-1) 14.00 WIB ≤ t < d 14.00 WIB, yaitu
 * (d-1) 07.00 UTC ≤ t < d 07.00 UTC. Aritmetika murni, tanpa zona proses.
 */
export function dalamTanggalOperasional(ms: number, businessDate: string): boolean {
  if (!Number.isFinite(ms) || !/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) return false;
  const [y, m, d] = businessDate.split("-").map(Number);
  const akhir = Date.UTC(y, m - 1, d, 7, 0, 0);
  const awal = akhir - 24 * 60 * 60 * 1000;
  return ms >= awal && ms < akhir;
}

export function bulatkanKeAtas(ms: number, langkahMenit: number): number | null {
  if (!Number.isFinite(ms) || !(langkahMenit > 0)) return null;
  const langkah = langkahMenit * 60 * 1000;
  return Math.ceil(ms / langkah) * langkah;
}
