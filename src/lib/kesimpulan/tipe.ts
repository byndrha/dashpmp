// Tipe Kesimpulan Pengiriman. Murni (tanpa I/O).
import type { JumlahBan, VehicleCheckRow } from "../vehicle-check-types";
import type { AnalisisJejak } from "../analisis-jejak";

export type Tingkat = "baik" | "perhatian" | "masalah" | "info" | "tidak_dinilai";
export type Pihak = "driver" | "muat" | "satpam" | "data_mitra" | "info";
export type Bahasan = "waktu" | "perilaku" | "pengiriman" | "kendaraan" | "inspeksi" | "kelengkapan";
export type KodeAturan =
  | "berangkat_telat"
  | "tunggu_berangkat"
  | "lama_muat"
  | "tiba_telat"
  | "ngebut"
  | "berhenti_tanpa_catatan"
  | "keluar_jalur"
  | "urutan_beda"
  | "tidak_didatangi"
  | "hanya_melintas"
  | "drop_meleset"
  | "bongkar_lama"
  | "retur"
  | "health_check"
  | "tekanan_ban"
  | "bbm_datang"
  | "selisih_km"
  | "muatan_lebih"
  | "tiba_tanpa_inspeksi"
  | "cek_berangkat"
  | "foto_inspeksi"
  | "muatan_cek"
  | "bbm_berangkat"
  | "odometer_mundur"
  | "catatan_satpam"
  | "sinyal_hilang"
  | "pin_di_pabrik"
  | "tanpa_jejak";

export interface Temuan {
  kode: KodeAturan;
  bahasan: Bahasan;
  tingkat: Tingkat;
  pihak: Pihak;
  judul: string;
  rincian?: string;
  fokus?: { lat: number; lng: number };
}

export interface CatatanDriver {
  istirahat: { mulai: string; selesai: string | null; keterangan: string }[];
  // mulai = WaktuMasukSpbu ?? WaktuIsi, selesai = WaktuIsi
  bbm: { mulai: string; selesai: string | null }[];
  sos: { waktu: string; jenis: string }[];
  terkendala: { jadwalDetailId: number; alasan: string }[];
}

export interface MasukanKesimpulan {
  sekarang: string;
  jadwal: {
    jamJadwal: string;
    mulaiMuat: string | null;
    selesaiMuat: string | null;
    berangkat: string | null;
    estimasiKembali: string | null;
    tiba: { jam: string; sumber: "INSPEKSI" | "MANUAL" | "OTOMATIS" } | null;
    muatan: number;
    kapasitas: number | null;
    retur: number;
  };
  cekBerangkat: VehicleCheckRow | null;
  cekDatang: VehicleCheckRow | null;
  healthCheck: { lolos: boolean; ambilAlih: boolean } | null;
  // Status Health Check gagal dimuat (jaringan/server) — D14 tidak dinilai,
  // bukan dianggap "tidak ada Health Check".
  healthCheckGagalDimuat?: boolean;
  // Jadwal punya driver (Health Check hanya berlaku untuk driver). false =
  // D14 tidak dinilai; tidak diisi = dianggap ada driver.
  adaDriver?: boolean;
  jumlahBan: JumlahBan;
  jejak: {
    analisis: AnalisisJejak;
    titik: [number, number][];
    waktu: (number | null)[];
    kecepatan: (number | null)[];
    final: boolean;
    // Rute rencana tersedia (≥ 2 titik) — tanpa rencana, keluar jalur tidak
    // bisa dihitung sehingga tidak dinilai.
    adaRencana: boolean;
  } | null;
  // lat/lng = pin tujuan (untuk memeriksa sinyal hilang di sekitarnya).
  tujuan: { id: number; nomor: number; nama: string; lat?: number | null; lng?: number | null }[];
  catatan: CatatanDriver;
}

export interface Kesimpulan {
  // "belum_berangkat": armada belum berangkat — status netral, temuan yang
  // sudah bisa dinilai (mis. muat) tetap ditampilkan.
  status: "baik" | "perlu_perhatian" | "bermasalah" | "belum_berangkat";
  sementara: boolean;
  temuan: Temuan[];
}
