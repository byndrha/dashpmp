// Sisi server fitur "Perbaiki alamat otomatis" Mitra Es Balok: memuat data
// wilayah Kemendagri (sekali per proses), menurunkan wilayah layanan PT dari
// daftar Wilayah ERP-nya, lalu memetakan kabupaten saran ke WilayahID ERP
// yang bernama sama (PMP_Wilayah). Tidak menulis apa pun — penyimpanan tetap
// lewat form Mitra (aksiSimpanMitraEsBalok).
import data from "@/data/wilayah-jawa.json";
import { getWilayahOptions, type SumberAgen } from "@/lib/queries/mitra-es-balok";
import {
  bangunIndeks,
  kunciNama,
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
  const namaWilayahLama = opsi.find((w) => w.wilayahId === input.wilayahId)?.nama ?? null;
  const perKunci = new Map<string, { wilayahId: string; nama: string }>();
  for (const w of opsi) {
    const k = kunciNama(w.nama);
    if (!perKunci.has(k)) perKunci.set(k, { wilayahId: w.wilayahId, nama: w.nama });
  }
  const pref = preferensiDariWilayah(
    idx,
    opsi.map((w) => w.nama)
  );
  const hasil = sarankanAlamat(idx, [input.alamat, input.kecamatan, namaWilayahLama], pref);
  const lengkapi = (s: SaranAlamat): SaranAlamatMitra => {
    const w = perKunci.get(s.kabupatenKunci) ?? null;
    return { ...s, wilayahId: w?.wilayahId ?? null, wilayahNama: w?.nama ?? null, alamatBaru: usulanTeksAlamat(input.alamat, s, namaWilayahLama) };
  };
  return { yakin: hasil.yakin, terbaik: hasil.terbaik ? lengkapi(hasil.terbaik) : null, kandidat: hasil.kandidat.map(lengkapi) };
}
