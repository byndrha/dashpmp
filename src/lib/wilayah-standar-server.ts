// Data Wilayah baku (Jatim + Jateng + DIY, Kemendagri) dari berkas lokal
// src/data/wilayah-jawa.json — sumber yang sama dengan "Perbaiki alamat
// otomatis", jadi nama saran selalu ada di dropdown.
import data from "@/data/wilayah-jawa.json";
import { kunciWilayah, namaWilayahStandar, type DataWilayahStandar } from "@/lib/wilayah-standar";

type Mentah = { kab: [string, string, string][]; kec: [string, number, string][] };

let cache: DataWilayahStandar | null = null;

export function dataWilayahStandar(): DataWilayahStandar {
  if (cache) return cache;
  const d = data as unknown as Mentah;
  const kab = d.kab.map(([kode, nama]) => ({ kode, nama: namaWilayahStandar(nama) })).sort((a, b) => a.nama.localeCompare(b.nama, "id"));
  const kec: Record<string, string[]> = {};
  for (const [kodeKec, , nama] of d.kec) {
    const kodeKab = kodeKec.split(".").slice(0, 2).join(".");
    (kec[kodeKab] ??= []).push(nama);
  }
  for (const k of Object.values(kec)) k.sort((a, b) => a.localeCompare(b, "id"));
  cache = { kab, kec };
  return cache;
}

/** Nama baku persis (mis. "Tulungagung") bila `nama` adalah kabupaten/kota baku. */
export function cariWilayahStandar(nama: string): string | null {
  const k = kunciWilayah(nama);
  return dataWilayahStandar().kab.find((x) => kunciWilayah(x.nama) === k)?.nama ?? null;
}
