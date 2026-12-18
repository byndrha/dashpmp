// Nama Wilayah baku (Kabupaten/Kota Kemendagri) untuk Mitra Es Balok.
// Client-safe. Isian form "Wilayah" Es Balok berisi salah satu dari:
//  - WilayahID ERP (PMP_Wilayah) — nilai tersimpan, dibaca dari kartu;
//  - "std:<Nama>" — kabupaten/kota baku yang dipilih di form; server
//    memetakannya ke PMP_Wilayah bernama sama (atau membuatnya) saat Simpan.
// Konvensi nama sama dengan Es Kristal (/api/wilayah/regencies):
// "Kabupaten Ponorogo" → "Ponorogo", "Kota Madiun" tetap "Kota Madiun".

export const AWALAN_STANDAR = "std:";

export function nilaiStandar(nama: string): string {
  return AWALAN_STANDAR + nama;
}

/** Nama baku dari isian "std:…", null bila isian berupa WilayahID/kosong. */
export function namaDariNilai(nilai: string | null | undefined): string | null {
  return nilai && nilai.startsWith(AWALAN_STANDAR) ? nilai.slice(AWALAN_STANDAR.length) : null;
}

/** "Kabupaten Tulungagung" → "Tulungagung"; "Kota Madiun" → "Kota Madiun". */
export function namaWilayahStandar(namaResmi: string): string {
  return namaResmi.replace(/^\s*(kabupaten|kab\.?)\s+/i, "").trim();
}

/**
 * Kunci pembanding nama Wilayah: huruf besar & angka saja, awalan Kabupaten
 * dibuang, "Kota" dipertahankan (Kab. Madiun ≠ Kota Madiun). "TUBAN",
 * "Tuban", "Kabupaten Tuban" → "TUBAN".
 */
export function kunciWilayah(nama: string): string {
  return namaWilayahStandar(nama)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export interface DataWilayahStandar {
  /** Kabupaten/kota baku: kode Kemendagri + nama ("Tulungagung", "Kota Madiun"). */
  kab: { kode: string; nama: string }[];
  /** Kecamatan per kode kabupaten, urut abjad. */
  kec: Record<string, string[]>;
}
