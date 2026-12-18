// Sisi server fitur "Perbaiki alamat otomatis" Mitra Es Balok: memuat data
// wilayah Kemendagri (sekali per proses), menurunkan wilayah layanan PT dari
// daftar Wilayah ERP-nya, lalu memetakan kabupaten saran ke WilayahID ERP
// yang bernama sama (PMP_Wilayah). Tidak menulis apa pun — penyimpanan tetap
// lewat form Mitra (aksiSimpanMitraEsBalok).
import data from "@/data/wilayah-jawa.json";
import { kunciWilayah, namaDariNilai, namaWilayahStandar } from "@/lib/wilayah-standar";
import { getWilayahOptions, type SumberAgen } from "@/lib/queries/mitra-es-balok";
import {
  bangunIndeks,
  preferensiDariWilayah,
  sarankanAlamat,
  usulanTeksAlamat,
  type DataWilayah,
  type HasilSaranAlamat,
  type IndeksWilayah,
  type SaranAlamat,
} from "@/lib/perbaiki-alamat";

let indeks: IndeksWilayah | null = null;
const ambilIndeks = () => (indeks ??= bangunIndeks(data as unknown as DataWilayah));

export interface SaranAlamatMitra extends SaranAlamat {
  /** WilayahID ERP yang namanya = kabupaten saran; null = belum ada di ERP. */
  wilayahId: string | null;
  wilayahNama: string | null;
  /** Nama Kab/Kota baku untuk dropdown Wilayah ("Tulungagung", "Kota Madiun"). */
  wilayahStandar: string;
  /** Usulan isi kolom Alamat (null = biarkan). */
  alamatBaru: string | null;
}

export interface HasilSaranAlamatMitra extends Omit<HasilSaranAlamat, "terbaik" | "kandidat"> {
  terbaik: SaranAlamatMitra | null;
  kandidat: SaranAlamatMitra[];
}

export async function saranAlamatMitraEsBalok(
  kode: string,
  sumber: SumberAgen,
  input: { alamat: string | null; kecamatan: string | null; wilayahId: string | null }
): Promise<HasilSaranAlamatMitra> {
  const idx = ambilIndeks();
  const opsi = await getWilayahOptions(kode, sumber);
  // Isian form bisa "std:<Nama>" (sudah dipilih dari dropdown baku).
  const namaWilayahLama = namaDariNilai(input.wilayahId) ?? opsi.find((w) => w.wilayahId === input.wilayahId)?.nama ?? null;
  const pref = preferensiDariWilayah(
    idx,
    opsi.map((w) => w.nama)
  );
  const hasil = sarankanAlamat(idx, [input.alamat, input.kecamatan, namaWilayahLama], pref);
  const lengkapi = (s: SaranAlamat): SaranAlamatMitra => {
    // Cocokkan dengan kunci baku (Kota Madiun ≠ MADIUN), bukan kabupatenKunci.
    const baku = namaWilayahStandar(s.kabupaten);
    const w = opsi.find((o) => kunciWilayah(o.nama) === kunciWilayah(baku)) ?? null;
    return { ...s, wilayahId: w?.wilayahId ?? null, wilayahNama: w?.nama ?? null, wilayahStandar: baku, alamatBaru: usulanTeksAlamat(input.alamat, s, namaWilayahLama) };
  };
  return { yakin: hasil.yakin, terbaik: hasil.terbaik ? lengkapi(hasil.terbaik) : null, kandidat: hasil.kandidat.map(lengkapi) };
}
