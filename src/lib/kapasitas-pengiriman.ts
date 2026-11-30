// Logika murni kapasitas pengiriman & pilihan alternatif saat kendaraan penuh.
// Tanpa import "@/..." agar bisa diuji langsung dengan node --test.

export interface PengirimanRingkas {
  jadwalId: number;
  armadaId: number;
  armadaNama: string;
  /** ISO */
  jam: string;
  kapasitas: number | null;
  terisi: number;
  draf: boolean;
}

/** Kapasitas null = tanpa batas (selalu muat). */
export function muat(p: PengirimanRingkas, qty: number): boolean {
  if (p.kapasitas == null) return true;
  return p.terisi + qty <= p.kapasitas;
}

function waktu(jam: string): number {
  const t = Date.parse(jam);
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
}

/**
 * Alternatif saat pengiriman tujuan penuh. Hanya draf yang masih muat.
 * - kendaraanSama: armada sama (selain tujuan), urut jam.
 * - jamSama: armada lain dengan jam sama persis.
 */
export function pilihanSaatPenuh(
  tujuan: PengirimanRingkas,
  semua: PengirimanRingkas[],
  qty: number,
): { kendaraanSama: PengirimanRingkas[]; jamSama: PengirimanRingkas[] } {
  const kandidat = semua.filter(
    (p) => p.jadwalId !== tujuan.jadwalId && p.draf && muat(p, qty),
  );
  const kendaraanSama = kandidat
    .filter((p) => p.armadaId === tujuan.armadaId)
    .sort((a, b) => waktu(a.jam) - waktu(b.jam));
  const jamTujuan = waktu(tujuan.jam);
  const jamSama = kandidat.filter(
    (p) => p.armadaId !== tujuan.armadaId && waktu(p.jam) === jamTujuan,
  );
  return { kendaraanSama, jamSama };
}
