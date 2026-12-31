// Format angka & warna bersama 5 panel Audit Operasional. null = tidak ada data.

export function angka(nilai: number | null): string {
  return nilai === null ? "-" : nilai.toLocaleString("id-ID", { maximumFractionDigits: 1 });
}

export function persen(nilai: number | null): string {
  return nilai === null ? "-" : `${angka(nilai)}%`;
}

// UE: < 70% merah, 70-90% kuning, > 90% hijau.
export function warnaUE(ue: number | null): string {
  if (ue === null) return "";
  if (ue < 70) return "text-red-600 dark:text-red-400";
  return ue <= 90 ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400";
}

// Selisih stok: kurang = merah, pas = hijau, lebih = kuning (sama mencurigakan).
export function warnaSelisih(selisih: number | null): string {
  if (selisih === null) return "";
  if (selisih < 0) return "text-red-600 dark:text-red-400";
  return selisih === 0 ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400";
}
