// Validasi & ringkasan hasil kunjungan marketing terstruktur (tanpa akses DB,
// supaya bisa dites; dipakai confirmKunjunganAction dan buatPesananMarketingAction).
import { AppError } from "@/lib/action-result";
import { shiftDateISO } from "@/lib/business-date";
import type { KantongVariant } from "@/lib/queries/sales-order";

export const JENIS_KUNJUNGAN = ["PENAGIHAN", "PEMESANAN", "MAINTENANCE"] as const;
export type JenisKunjungan = (typeof JENIS_KUNJUNGAN)[number];
export type MetodeBayar = "TUNAI" | "TRANSFER";

// Batas atas tanggal kirim — mencegah salah ketik tahun/bulan.
export const PESANAN_MAKS_HARI_KE_DEPAN = 30;
const CATATAN_MAKS = 500; // NVARCHAR(500)

export interface PesananKunjungan {
  variant: KantongVariant;
  qtyKantong: number;
  tanggalKirim: string;
  jamKirim: string;
}

export interface HasilKunjunganInput {
  jenisKunjungan: string[];
  hasilPenagihan?: boolean;
  jumlahBayar?: number;
  metodeBayar?: MetodeBayar;
  fotoBuktiTransferPath?: string;
  pemesanan?: PesananKunjungan;
  catatan?: string;
}

export type HasilKunjunganBersih = Omit<HasilKunjunganInput, "jenisKunjungan"> & {
  jenisKunjungan: JenisKunjungan[];
};

// Membuang isian yang tidak relevan dengan jenis terpilih, dan menolak yang
// wajib tapi kosong. Rincian pesanan diperiksa terpisah oleh periksaPesanan.
export function periksaHasilKunjungan(input: HasilKunjunganInput): HasilKunjunganBersih {
  const dipilih = Array.isArray(input.jenisKunjungan) ? input.jenisKunjungan : [];
  if (dipilih.length === 0) throw new AppError("Pilih minimal satu jenis kunjungan.");
  if (dipilih.some((j) => !(JENIS_KUNJUNGAN as readonly string[]).includes(j))) {
    throw new AppError("Jenis kunjungan tidak valid.");
  }
  const hasil: HasilKunjunganBersih = { jenisKunjungan: JENIS_KUNJUNGAN.filter((j) => dipilih.includes(j)) };

  if (hasil.jenisKunjungan.includes("PENAGIHAN")) {
    if (typeof input.hasilPenagihan !== "boolean") {
      throw new AppError("Tentukan penagihan berhasil atau tidak.");
    }
    hasil.hasilPenagihan = input.hasilPenagihan;
    if (input.hasilPenagihan) {
      const jumlah = Number(input.jumlahBayar);
      if (!Number.isFinite(jumlah) || jumlah <= 0 || jumlah > 1e12) {
        throw new AppError("Jumlah bayar harus lebih dari 0.");
      }
      if (input.metodeBayar !== "TUNAI" && input.metodeBayar !== "TRANSFER") {
        throw new AppError("Metode bayar tidak valid.");
      }
      hasil.jumlahBayar = jumlah;
      hasil.metodeBayar = input.metodeBayar;
      if (input.metodeBayar === "TRANSFER") hasil.fotoBuktiTransferPath = input.fotoBuktiTransferPath || undefined;
    }
  }

  if (hasil.jenisKunjungan.includes("PEMESANAN")) {
    if (!input.pemesanan) throw new AppError("Rincian pesanan belum diisi.");
    hasil.pemesanan = input.pemesanan;
  }

  const catatan = String(input.catatan ?? "").trim();
  if (catatan.length > CATATAN_MAKS) throw new AppError(`Catatan maksimal ${CATATAN_MAKS} karakter.`);
  if (catatan) hasil.catatan = catatan;

  return hasil;
}

// hariIni = tanggal operasional hari ini (getBusinessDateISO, dihitung server).
export function periksaPesanan(input: PesananKunjungan, hariIni: string): PesananKunjungan {
  if (input.variant !== "10kg" && input.variant !== "5kg") throw new AppError("Varian kantong tidak valid.");
  const qty = Number(input.qtyKantong);
  if (!Number.isInteger(qty) || qty <= 0) throw new AppError("Qty harus bilangan bulat lebih dari 0.");
  if (qty > 100000) throw new AppError("Qty terlalu besar.");
  const tanggal = String(input.tanggalKirim ?? "");
  const jam = String(input.jamKirim ?? "");
  const cekTanggal = new Date(`${tanggal}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(tanggal) ||
    Number.isNaN(cekTanggal.getTime()) ||
    cekTanggal.toISOString().slice(0, 10) !== tanggal
  ) {
    throw new AppError("Tanggal kirim tidak valid.");
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(jam)) throw new AppError("Jam kirim tidak valid.");
  // Toleransi hari ini: jam berapa pun pada tanggal hari ini tetap diterima.
  if (tanggal < hariIni) throw new AppError("Tanggal kirim tidak boleh sebelum hari ini.");
  if (tanggal > shiftDateISO(hariIni, PESANAN_MAKS_HARI_KE_DEPAN)) {
    throw new AppError(`Tanggal kirim paling jauh ${PESANAN_MAKS_HARI_KE_DEPAN} hari ke depan.`);
  }
  return { variant: input.variant, qtyKantong: qty, tanggalKirim: tanggal, jamKirim: jam };
}

// Nilai kolom lama HasilKunjungan — panel Piutang Tertinggi & riwayat lama
// masih membaca teks ini.
export function buildRingkasanKunjungan(hasil: HasilKunjunganBersih | HasilKunjunganInput): string {
  const bagian: string[] = [];
  if (hasil.jenisKunjungan.includes("PENAGIHAN")) {
    if (hasil.hasilPenagihan) {
      const metode = hasil.metodeBayar === "TRANSFER" ? "Transfer" : "Tunai";
      bagian.push(`Penagihan: Berhasil (Rp ${(hasil.jumlahBayar ?? 0).toLocaleString("id-ID")}, ${metode})`);
    } else {
      bagian.push("Penagihan: Tidak berhasil");
    }
  }
  if (hasil.jenisKunjungan.includes("PEMESANAN") && hasil.pemesanan) {
    const { variant, qtyKantong, tanggalKirim } = hasil.pemesanan;
    const tanggal = new Date(`${tanggalKirim}T00:00:00Z`).toLocaleDateString("id-ID", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });
    bagian.push(`Pesanan: ${variant.toUpperCase()} × ${qtyKantong} (kirim ${tanggal})`);
  }
  if (hasil.jenisKunjungan.includes("MAINTENANCE")) bagian.push("Maintenance");
  return bagian.join(" | ");
}
