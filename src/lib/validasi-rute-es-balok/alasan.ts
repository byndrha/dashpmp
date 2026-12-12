// Kategori alasan saat qty pesanan disamakan dengan realisasi (Validasi Rute Es Balok).
export const KATEGORI_ALASAN: { kode: string; label: string; wajibTeks: boolean }[] = [
  { kode: "mitra_minta_kurang", label: "Mitra minta kurang", wajibTeks: false },
  { kode: "mitra_minta_tambah", label: "Mitra minta tambah", wajibTeks: false },
  { kode: "stok_kurang", label: "Stok pabrik kurang", wajibTeks: false },
  { kode: "rusak", label: "Balok rusak/pecah", wajibTeks: false },
  { kode: "salah_input", label: "Salah input pesanan", wajibTeks: false },
  { kode: "lainnya", label: "Lainnya", wajibTeks: true },
];

// Peta kategori -> kode AlasanBedaRealisasi ERP. Kode ERP belum diketahui, jadi semuanya null:
// kolom AlasanBedaRealisasi tidak diubah sampai peta ini diisi.
export const KODE_ERP_ALASAN: Record<string, string | null> = {
  mitra_minta_kurang: null,
  mitra_minta_tambah: null,
  stok_kurang: null,
  rusak: null,
  salah_input: null,
  lainnya: null,
};
