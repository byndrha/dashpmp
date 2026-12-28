// Perhitungan bonus kantong es per aturan mitra. Murni (tanpa side effect dan
// tanpa import "@/...") agar bisa dipakai di client, server, dan diuji langsung.

export type SkemaBonus = "REGULER" | "BERJENJANG";
export type KategoriBonus = "AGEN" | "COMPLIMENTARY";

export interface TierBerjenjang {
  batasBawah: number;
  bonus: number;
  perKelipatan?: boolean;
}

export interface AturanBonus {
  kunci: string;
  kategori: KategoriBonus;
  skema: SkemaBonus;
  minKelipatan: number | null;
  bonusPerKel: number | null;
  tpiters: TierBerjenjang[] | null;
  label: string | null;
}

function tierValid(tier: unknown): tier is TierBerjenjang {
  if (typeof tier !== "object" || tier === null) return false;
  const { batasBawah, bonus } = tier as Partial<TierBerjenjang>;
  return typeof batasBawah === "number" && batasBawah > 0 && typeof bonus === "number" && bonus >= 0;
}

// JSON rusak atau ada satu tier tidak valid → [] (tidak ada bonus), bukan
// bonus dari sebagian tier.
export function parseTierJSON(json: string | null): TierBerjenjang[] {
  if (!json) return [];
  try {
    const data: unknown = JSON.parse(json);
    return Array.isArray(data) && data.every(tierValid) ? data : [];
  } catch {
    return [];
  }
}

function bonusBerjenjang(qty: number, tiers: TierBerjenjang[]): number {
  const urut = [...tiers].sort((a, b) => b.batasBawah - a.batasBawah);
  const kelipatan = urut.find((t) => t.perKelipatan);
  if (!kelipatan) return urut.find((t) => qty >= t.batasBawah)?.bonus ?? 0;

  // Tier perKelipatan berulang; sisanya dicocokkan ke tier di bawahnya.
  const sisa = qty % kelipatan.batasBawah;
  const tierSisa = urut.find((t) => t.batasBawah < kelipatan.batasBawah && sisa >= t.batasBawah);
  return Math.floor(qty / kelipatan.batasBawah) * kelipatan.bonus + (tierSisa?.bonus ?? 0);
}

export function hitungBonus(qty: number, aturan: AturanBonus | null): number {
  if (!aturan || !(qty > 0)) return 0;
  if (aturan.skema === "BERJENJANG") return bonusBerjenjang(qty, aturan.tpiters ?? []);

  const { minKelipatan, bonusPerKel } = aturan;
  if (!minKelipatan || minKelipatan < 0 || !bonusPerKel) return 0;
  return Math.floor(qty / minKelipatan) * bonusPerKel;
}
