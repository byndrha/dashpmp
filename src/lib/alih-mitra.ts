// Riwayat alih mitra antar Marketing (tabel DashboardMarketingAlihMitra):
// penjualan sebelum tanggal berlaku tetap milik Marketing lama, mulai tanggal
// itu milik Marketing baru (permintaan user 2026-12-23).

/** Pemilik lama, berlaku untuk tanggal SEBELUM `sampai` (tengah malam UTC). */
export interface PemilikLama {
  akunId: string;
  sampai: Date;
}

export interface KepemilikanBerwaktu {
  /** Pemilik sekarang (setelah semua alih). */
  ownerAkunId: string;
  /** Urut dari yang paling lama. */
  pemilikLama?: PemilikLama[];
}

export function pemilikPadaTanggal(k: KepemilikanBerwaktu, tanggal: Date): string {
  const lama = k.pemilikLama?.find((p) => tanggal.getTime() < p.sampai.getTime());
  return lama ? lama.akunId : k.ownerAkunId;
}

/** Semua pemilik dalam [mulai, akhir) beserta jumlah harinya. */
export function pemilikDalamRentang(k: KepemilikanBerwaktu, mulai: Date, akhir: Date): { akunId: string; hari: number }[] {
  const hasil = new Map<string, number>();
  let dari = mulai.getTime();
  const tambah = (akunId: string, sampai: number) => {
    if (sampai <= dari) return;
    hasil.set(akunId, (hasil.get(akunId) ?? 0) + Math.round((sampai - dari) / 86400000));
    dari = sampai;
  };
  for (const p of k.pemilikLama ?? []) tambah(p.akunId, Math.min(p.sampai.getTime(), akhir.getTime()));
  tambah(k.ownerAkunId, akhir.getTime());
  return [...hasil].map(([akunId, hari]) => ({ akunId, hari }));
}
