// Kapasitas gabungan per posisi pallet per varian, dalam kantong varian itu
// (SUM SisaQty10KG semua batch aktif di posisi itu -- nama kolom historis,
// di posisi 5kg satuannya kantong 5kg). Dipisah dari src/lib/queries/produksi-warehouse.ts
// (yang meng-import @/lib/db -> mssql/tedious) supaya komponen client bisa
// mengimpornya sebagai value tanpa menyeret seluruh chain mssql ke bundle
// browser -- itulah yang terjadi sebelum file ini ada (ditemukan lewat
// verifikasi browser: tab Stok Es blank karena error "Module not found:
// Can't resolve 'dgram'").
export const KAPASITAS_PALLET: Record<string, number> = {
  "10kg": 75,
  "5kg": 120,
};

/** null untuk varian yang tidak dikenal. */
export function kapasitasPallet(varian: string): number | null {
  return KAPASITAS_PALLET[varian] ?? null;
}

/** Varian tidak boleh dicampur: pesan penolakan, atau null kalau cocok. */
export function pesanVarianTidakCocok(varianKualitas: string, varianPosisi: string): string | null {
  if (varianKualitas === varianPosisi) return null;
  return varianKualitas === "5kg"
    ? "Varian 5kg hanya bisa dialokasikan ke posisi 5KG (T3C/T3B/T3A)."
    : "Varian 10kg tidak bisa dialokasikan ke posisi 5KG.";
}

// Pengurangan tetap diizinkan walau total masih di atas kapasitas: pallet data
// lama bisa berisi lebih dari kapasitas sekarang dan harus tetap bisa dikoreksi.
export function koreksiMelebihiKapasitas(input: {
  totalSisa: number;
  kapasitas: number;
  qtyLama: number;
  qtyBaru: number;
}): boolean {
  return input.totalSisa > input.kapasitas && input.qtyBaru > input.qtyLama;
}
