// Logika murni Papan per Kendaraan (Pemesanan, spec 2026-11-30 "C"): menyusun
// baris mentah DB (armada, jadwal, stop, SO belum dijadwalkan) menjadi
// kendaraan → pengiriman (urut jam) → kartu pesanan (urut drop).
// Tanpa import "@/..." agar bisa diuji langsung dengan node --test.
import type { PengirimanRingkas } from "./kapasitas-pengiriman";

export type SumberPesanan = "MARKETING" | "OO";
export type StatusPengiriman = "Draft" | "Terbit";
/**
 * Tahap pengiriman yang tampil di kartu (diturunkan, lihat tahapPengiriman):
 * Draf → Mulai Muat → Selesai Muat → Pengiriman → Terkirim.
 */
export type TahapPengiriman = "Draf" | "Mulai Muat" | "Selesai Muat" | "Pengiriman" | "Terkirim";

export interface LokasiTerjauh {
  wilayah: string;
  kecamatan: string | null;
}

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
   * Kantong bonus mentah per kemasan (baris "Bonus" + Custom1 lama) — tampil
   * menyatu dengan chip qty: [10KG 40 + 3].
   */
  bonus10: number;
  bonus5: number;
  /** Kantong non-bonus per kemasan (angka utama chip; bonus ditambahkan "+ n"). */
  utama10: number;
  utama5: number;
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
  /** Wilayah & kecamatan tujuan (lokasi stop; Belum Dijadwalkan = lokasi utama mitra). */
  wilayah: string | null;
  kecamatan: string | null;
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
  /**
   * Hanya kartu Terlambat: tanggal operasional asli SO (YYYY-MM-DD) yang
   * sudah lewat tetapi belum masuk pengiriman. null untuk kartu lain.
   */
  terlambatDari: string | null;
}

export interface PengirimanKendaraan extends PengirimanRingkas {
  status: StatusPengiriman;
  tahap: TahapPengiriman;
  /** Driver (Salesman) jadwal; null = tanpa driver. */
  salesmanId: string | null;
  driver: string | null;
  /** Stop terjauh dari pabrik (garis lurus) — null bila tidak ada stop berkoordinat. */
  lokasiTerjauh: LokasiTerjauh | null;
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
  /** SO tanggal operasional 1–7 hari sebelumnya yang belum masuk pengiriman (urut tanggal, mitra). */
  terlambat: KartuPesanan[];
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
  /** JamMulaiMuat (instan ISO); null = belum mulai muat. */
  jamMulaiMuat?: string | null;
  /** JamAktualBerangkat (instan ISO); null = belum berangkat. */
  jamAktualBerangkat?: string | null;
  salesmanId?: string | null;
  driver?: string | null;
  lokasiTerjauh?: LokasiTerjauh | null;
}

export interface PesananMentah {
  salesOrderId: string;
  voucherNo: string;
  mitra: string;
  kantong: number;
  qty10: number;
  qty5: number;
  bonus: number;
  bonus10?: number;
  bonus5?: number;
  utama10?: number;
  utama5?: number;
  qtyJual10?: number | null;
  qtyJual5?: number | null;
  barisJual10?: number;
  barisJual5?: number;
  cadangan: boolean;
  jamDiminta: string | null;
  wilayah?: string | null;
  kecamatan?: string | null;
  /** Hanya bermakna untuk stop; Belum Dijadwalkan selalu SO aktif. */
  soTerhapus?: boolean;
  /** Tanggal operasional asli SO Terlambat (YYYY-MM-DD). */
  terlambatDari?: string | null;
}

export interface StopMentah extends PesananMentah {
  jadwalId: number;
  jadwalDetailId: number;
  urutan: number;
  /** Stop sudah diselesaikan driver (DashboardPengirimanStopDelivery.JamSelesai terisi). */
  selesai?: boolean;
}

/**
 * Tahap pengiriman (spec 2026-11-30):
 * - Draft tanpa JamMulaiMuat → "Draf"; Draft dengan JamMulaiMuat → "Mulai Muat";
 * - Terbit (Selesai Muat) belum berangkat → "Selesai Muat";
 * - sudah berangkat → "Pengiriman" sampai SEMUA stop non-cadangan selesai →
 *   "Terkirim" (sama dengan IsBerjalan getDriverJadwalList: muatan cadangan
 *   bukan tujuan, tidak ditunggu; tanpa stop non-cadangan = langsung selesai).
 */
export function tahapPengiriman(input: {
  status: StatusPengiriman;
  jamMulaiMuat: string | null;
  jamAktualBerangkat: string | null;
  stopNonCadangan: number;
  stopNonCadanganSelesai: number;
}): TahapPengiriman {
  if (input.status === "Draft") return input.jamMulaiMuat ? "Mulai Muat" : "Draf";
  if (!input.jamAktualBerangkat) return "Selesai Muat";
  return input.stopNonCadanganSelesai >= input.stopNonCadangan ? "Terkirim" : "Pengiriman";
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
    bonus10: p.bonus10 ?? 0,
    bonus5: p.bonus5 ?? 0,
    utama10: p.utama10 ?? p.qty10,
    utama5: p.utama5 ?? p.qty5,
    qtyJual10: p.qtyJual10 ?? null,
    qtyJual5: p.qtyJual5 ?? null,
    barisJual10: p.barisJual10 ?? (p.qtyJual10 == null ? 0 : 1),
    barisJual5: p.barisJual5 ?? (p.qtyJual5 == null ? 0 : 1),
    urutan: stop?.urutan ?? null,
    sumber: sumber.get(p.salesOrderId) ?? null,
    gandaKunci: gandaPer.get(p.salesOrderId) ?? null,
    voucherNo: p.voucherNo,
    wilayah: p.wilayah?.trim() || null,
    kecamatan: p.kecamatan?.trim() || null,
    kantong: p.kantong,
    cadangan: p.cadangan,
    jamDiminta: p.jamDiminta,
    nomorDrop: null,
    soTerhapus: p.soTerhapus ?? false,
    terlambatDari: p.terlambatDari ?? null,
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
 * - Terlambat: urut tanggal operasional asli (terlama dulu), lalu mitra.
 */
export function susunPapanKendaraan(input: {
  businessDate: string;
  armada: ArmadaMentah[];
  jadwal: JadwalMentah[];
  stops: StopMentah[];
  belum: PesananMentah[];
  /** SO tanggal lalu yang belum masuk pengiriman (terlambatDari terisi). */
  terlambat?: PesananMentah[];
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
      tahap: tahapPengiriman({
        status: j.status,
        jamMulaiMuat: j.jamMulaiMuat ?? null,
        jamAktualBerangkat: j.jamAktualBerangkat ?? null,
        stopNonCadangan: stops.filter((s) => !s.cadangan).length,
        stopNonCadanganSelesai: stops.filter((s) => !s.cadangan && s.selesai).length,
      }),
      salesmanId: j.salesmanId ?? null,
      driver: j.driver ?? null,
      lokasiTerjauh: j.lokasiTerjauh ?? null,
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

  const terlambat = (input.terlambat ?? [])
    .map((p) => kartu(p, null, sumber, gandaPer))
    .sort((x, y) => (x.terlambatDari ?? "").localeCompare(y.terlambatDari ?? "") || urutNama(x.mitra, y.mitra));

  return { businessDate: input.businessDate, kendaraan, belumDijadwalkan, terlambat };
}

/**
 * Ringkasan muatan per kemasan: kantong mentah 10 KG & 5 KG dan total setara
 * 10 KG (5 KG = setengah — ukuran yang sama dengan terisi/cek kapasitas).
 */
export function ringkasMuatan(pesanan: Pick<KartuPesanan, "qty10" | "qty5">[]): { qty10: number; qty5: number; setara: number } {
  const qty10 = pesanan.reduce((t, k) => t + k.qty10, 0);
  const qty5 = pesanan.reduce((t, k) => t + k.qty5, 0);
  return { qty10, qty5, setara: qty10 + qty5 / 2 };
}

/** Pengiriman dalam bentuk ringkas (untuk pilihanSaatPenuh di Task 6). */
export function semuaPengiriman(papan: PapanKendaraan): PengirimanKendaraan[] {
  return papan.kendaraan.flatMap((k) => k.pengiriman);
}
