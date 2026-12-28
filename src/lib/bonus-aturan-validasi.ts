// Periksa + bakukan satu aturan bonus sebelum disimpan. Dipakai server action
// (input klien tidak dipercaya). Tanpa import "@/..." agar bisa diuji langsung.
import type { AturanBonus, TierBerjenjang } from "./bonus-otomatis";

const bulat = (n: unknown, min: number): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= min && n <= 1_000_000;

export function periksaAturanBonus(input: AturanBonus): { aturan: AturanBonus } | { galat: string } {
  const { kategori, skema } = input;
  if (kategori !== "AGEN" && kategori !== "COMPLIMENTARY") return { galat: "Kategori tidak valid." };
  if (skema !== "REGULER" && skema !== "BERJENJANG") return { galat: "Skema tidak valid." };

  let kunci = String(input.kunci ?? "").trim();
  // Plat dibakukan seperti data awal ("AE 1234 XX") agar tidak tercatat ganda.
  if (kategori === "COMPLIMENTARY") kunci = kunci.toUpperCase().replace(/\s+/g, " ");
  if (!kunci) return { galat: kategori === "AGEN" ? "Pilih mitra." : "Isi plat truk." };
  if (kunci.length > 64) return { galat: "Kunci aturan terlalu panjang." };

  const label = String(input.label ?? "").trim().slice(0, 128) || null;
  const dasar = { kunci, kategori, skema, label };

  if (skema === "REGULER") {
    const { minKelipatan, bonusPerKel } = input;
    if (!bulat(minKelipatan, 1) || !bulat(bonusPerKel, 1)) {
      return { galat: "Kelipatan dan bonus harus bilangan bulat lebih dari 0." };
    }
    return { aturan: { ...dasar, minKelipatan, bonusPerKel, tpiters: null } };
  }

  if (!Array.isArray(input.tpiters) || input.tpiters.length === 0) return { galat: "Isi minimal satu tingkat." };
  const tiers: TierBerjenjang[] = [];
  for (const t of input.tpiters) {
    if (!bulat(t?.batasBawah, 1) || !bulat(t?.bonus, 0)) {
      return { galat: "Tiap tingkat butuh batas bawah lebih dari 0 dan bonus minimal 0." };
    }
    tiers.push({ batasBawah: t.batasBawah, bonus: t.bonus, ...(t.perKelipatan ? { perKelipatan: true } : {}) });
  }
  tiers.sort((a, b) => a.batasBawah - b.batasBawah);
  if (new Set(tiers.map((t) => t.batasBawah)).size !== tiers.length) {
    return { galat: "Batas bawah tiap tingkat tidak boleh sama." };
  }
  // hitungBonus hanya memakai tier di bawah tier per kelipatan.
  if (tiers.slice(0, -1).some((t) => t.perKelipatan)) {
    return { galat: "Hanya tingkat tertinggi yang boleh dihitung per kelipatan." };
  }
  return { aturan: { ...dasar, minKelipatan: null, bonusPerKel: null, tpiters: tiers } };
}
