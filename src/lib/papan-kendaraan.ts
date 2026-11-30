// Logika murni Papan per Kendaraan (Pemesanan, spec 2026-11-30 "C"): menyusun
// baris mentah DB (armada, jadwal, stop, SO belum dijadwalkan) menjadi
// kendaraan → pengiriman (urut jam) → kartu pesanan (urut drop).
// Tanpa import "@/..." agar bisa diuji langsung dengan node --test.
import type { PengirimanRingkas } from "./kapasitas-pengiriman";

export type SumberPesanan = "MARKETING" | "OO";
export type StatusPengiriman = "Draft" | "Terbit";

export interface KartuPesanan {
  salesOrderId: string;
  /** null = Belum Dijadwalkan */
  jadwalDetailId: number | null;
  mitra: string;
  /** Kantong mentah per kemasan (bonus ikut terhitung, konvensi getJadwalDetail). */
  qty10: number;
  qty5: number;
  /** Bagian bonus (setara 10 KG, 5 KG = setengah). */
  bonus: number;
  /**
   * Qty baris JUAL per varian (tanpa baris bonus) — yang diubah lewat input
   * qty di kartu (updateSalesOrderDetailQty). null = SO tanpa baris jual
   * varian itu (tidak ada yang bisa diubah).
   */
  qtyJual10: number | null;
  qtyJual5: number | null;
  /** Jumlah baris jual per varian — > 1: qty tidak bisa diubah dari kartu (alasanTolakUbahQty). */
  barisJual10: number;
  barisJual5: number;
  urutan: number | null;
  sumber: SumberPesanan | null;
  gandaKunci: string | null;
  voucherNo: string;
  /** Total kantong setara 10 KG (5 KG = setengah) — ukuran yang sama dengan cek kapasitas. */
  kantong: number;
  /** Mitra Cadangan (Complimentary) — muatan cadangan, bukan tujuan antar. */
  cadangan: boolean;
  /** DueDate SO (instan ISO) — jam kirim yang diminta; null bila tidak ada. */
  jamDiminta: string | null;
  /**
   * Nomor drop 1..n (sama dengan Validasi Rute): dihitung hanya atas stop
   * non-cadangan urut Urutan. null untuk muatan cadangan & Belum Dijadwalkan.
   */
  nomorDrop: number | null;
  /** SO stop ini sudah di-soft-delete (baris jadwal tertinggal) — tampil, ditandai. */
  soTerhapus: boolean;
}

export interface PengirimanKendaraan extends PengirimanRingkas {
  status: StatusPengiriman;
  pesanan: KartuPesanan[];
}

export interface KendaraanPapan {
  armadaId: number;
  nama: string;
  plat: string | null;
  kapasitas: number | null;
  pengiriman: PengirimanKendaraan[];
}

export interface PapanKendaraan {
  /** Tanggal operasional (rollover 14.00 WIB) YYYY-MM-DD */
  businessDate: string;
  kendaraan: KendaraanPapan[];
  belumDijadwalkan: KartuPesanan[];
}

export interface ArmadaMentah {
  armadaId: number;
  nama: string;
  plat: string | null;
  kapasitas: number | null;
  /** Status armada "Baik" — armada lain hanya tampil bila punya pengiriman hari itu. */
  aktif: boolean;
}

export interface JadwalMentah {
  jadwalId: number;
  armadaId: number;
  /** JamJadwal, instan ISO */
  jam: string;
  status: StatusPengiriman;
}

export interface PesananMentah {
  salesOrderId: string;
  voucherNo: string;
  mitra: string;
  kantong: number;
  qty10: number;
  qty5: number;
  bonus: number;
  qtyJual10?: number | null;
  qtyJual5?: number | null;
  barisJual10?: number;
  barisJual5?: number;
  cadangan: boolean;
  jamDiminta: string | null;
  /** Hanya bermakna untuk stop; Belum Dijadwalkan selalu SO aktif. */
  soTerhapus?: boolean;
}

export interface StopMentah extends PesananMentah {
  jadwalId: number;
  jadwalDetailId: number;
  urutan: number;
}

function waktu(iso: string | null): number {
  if (!iso) return Number.POSITIVE_INFINITY;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
}

const urutNama = (a: string, b: string) => a.localeCompare(b, "id", { numeric: true, sensitivity: "base" });

function kartu(
  p: PesananMentah,
  stop: { jadwalDetailId: number; urutan: number } | null,
  sumber: Map<string, SumberPesanan>,
  gandaPer: Map<string, string>,
): KartuPesanan {
  return {
    salesOrderId: p.salesOrderId,
    jadwalDetailId: stop?.jadwalDetailId ?? null,
    mitra: p.mitra,
    qty10: p.qty10,
    qty5: p.qty5,
    bonus: p.bonus,
    qtyJual10: p.qtyJual10 ?? null,
    qtyJual5: p.qtyJual5 ?? null,
    barisJual10: p.barisJual10 ?? (p.qtyJual10 == null ? 0 : 1),
    barisJual5: p.barisJual5 ?? (p.qtyJual5 == null ? 0 : 1),
    urutan: stop?.urutan ?? null,
    sumber: sumber.get(p.salesOrderId) ?? null,
    gandaKunci: gandaPer.get(p.salesOrderId) ?? null,
    voucherNo: p.voucherNo,
    kantong: p.kantong,
    cadangan: p.cadangan,
    jamDiminta: p.jamDiminta,
    nomorDrop: null,
    soTerhapus: p.soTerhapus ?? false,
  };
}

/**
 * Susun papan. Aturan:
 * - Kendaraan: semua armada aktif + armada lain yang punya pengiriman hari itu;
 *   jadwal yang armadanya sudah tidak ada (deleteArmada tidak ikut menghapus
 *   jadwal) tetap tampil di kendaraan "Armada #id" tanpa kapasitas.
 *   Urut nama (angka alami: GM 2 sebelum GM 14).
 * - Pengiriman: urut jam lalu jadwalId. terisi = jumlah kantong SEMUA stop
 *   (termasuk muatan cadangan) — sama dengan sumSalesOrderQty pada cek kapasitas.
 * - Kartu: urut Urutan lalu jadwalDetailId (urutan yang sama dengan Validasi Rute);
 *   nomorDrop berjalan hanya atas stop non-cadangan (cadangan tanpa nomor).
 * - Belum Dijadwalkan: urut jam diminta (tanpa jam di akhir), lalu mitra.
 */
export function susunPapanKendaraan(input: {
  businessDate: string;
  armada: ArmadaMentah[];
  jadwal: JadwalMentah[];
  stops: StopMentah[];
  belum: PesananMentah[];
  sumber: Map<string, SumberPesanan>;
  gandaPer: Map<string, string>;
}): PapanKendaraan {
  const { sumber, gandaPer } = input;

  const stopPer = new Map<number, StopMentah[]>();
  for (const s of input.stops) {
    const daftar = stopPer.get(s.jadwalId);
    if (daftar) daftar.push(s);
    else stopPer.set(s.jadwalId, [s]);
  }

  const armadaPer = new Map(input.armada.map((a) => [a.armadaId, a]));
  const pengirimanPer = new Map<number, PengirimanKendaraan[]>();
  for (const j of input.jadwal) {
    const a = armadaPer.get(j.armadaId);
    const stops = [...(stopPer.get(j.jadwalId) ?? [])].sort(
      (x, y) => x.urutan - y.urutan || x.jadwalDetailId - y.jadwalDetailId,
    );
    const p: PengirimanKendaraan = {
      jadwalId: j.jadwalId,
      armadaId: j.armadaId,
      armadaNama: a?.nama ?? `Armada #${j.armadaId}`,
      jam: j.jam,
      kapasitas: a?.kapasitas ?? null,
      terisi: stops.reduce((t, s) => t + s.kantong, 0),
      draf: j.status === "Draft",
      status: j.status,
      pesanan: [],
    };
    let nomor = 0;
    for (const s of stops) {
      const k = kartu(s, s, sumber, gandaPer);
      if (!s.cadangan) k.nomorDrop = ++nomor;
      p.pesanan.push(k);
    }
    const daftar = pengirimanPer.get(j.armadaId);
    if (daftar) daftar.push(p);
    else pengirimanPer.set(j.armadaId, [p]);
  }

  const kendaraan: KendaraanPapan[] = [];
  for (const a of input.armada) {
    const pengiriman = pengirimanPer.get(a.armadaId) ?? [];
    if (!a.aktif && pengiriman.length === 0) continue;
    kendaraan.push({ armadaId: a.armadaId, nama: a.nama, plat: a.plat, kapasitas: a.kapasitas, pengiriman });
  }
  for (const [armadaId, pengiriman] of pengirimanPer) {
    if (armadaPer.has(armadaId)) continue;
    kendaraan.push({ armadaId, nama: `Armada #${armadaId}`, plat: null, kapasitas: null, pengiriman });
  }
  for (const k of kendaraan) k.pengiriman.sort((x, y) => waktu(x.jam) - waktu(y.jam) || x.jadwalId - y.jadwalId);
  kendaraan.sort((x, y) => urutNama(x.nama, y.nama) || x.armadaId - y.armadaId);

  const belumDijadwalkan = input.belum
    .map((p) => kartu(p, null, sumber, gandaPer))
    .sort((x, y) => {
      const tx = waktu(x.jamDiminta);
      const ty = waktu(y.jamDiminta);
      if (tx !== ty) return tx < ty ? -1 : 1;
      return urutNama(x.mitra, y.mitra);
    });

  return { businessDate: input.businessDate, kendaraan, belumDijadwalkan };
}

/** Pengiriman dalam bentuk ringkas (untuk pilihanSaatPenuh di Task 6). */
export function semuaPengiriman(papan: PapanKendaraan): PengirimanKendaraan[] {
  return papan.kendaraan.flatMap((k) => k.pengiriman);
}
