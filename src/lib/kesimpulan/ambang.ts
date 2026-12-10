// Ambang penilaian Kesimpulan Pengiriman. Murni (tanpa I/O) supaya bisa diuji.

export interface AmbangTiga {
  baikMaks: number;
  perhatianMaks: number;
}

export interface AmbangKesimpulan {
  berangkatTelatMnt: AmbangTiga;
  tungguBerangkatMnt: AmbangTiga;
  lamaMuatMnt: AmbangTiga;
  tibaTelatMnt: AmbangTiga;
  ngebutKmj: number;
  ngebutMasalahKmj: number;
  ngebutMasalahMnt: number;
  berhentiTanpaCatatanMnt: AmbangTiga;
  berhentiMinMnt: number;
  keluarJalurKm: number;
  keluarJalurMnt: number;
  bongkarLamaMnt: number;
  returPersen: AmbangTiga;
  banKurangPersen: AmbangTiga;
  bbmDatangBar: number;
  bbmBerangkatBar: number;
  selisihKmPersen: number;
  koridorM: number;
  mitraTelatFaktor: number;
  mitraTidurHari: number;
  mitraMinPesanan: number;
  calonConfidenceMin: number;
  calonJarakMitraM: number;
}

export const AMBANG_BAWAAN: AmbangKesimpulan = {
  berangkatTelatMnt: { baikMaks: 15, perhatianMaks: 45 },
  tungguBerangkatMnt: { baikMaks: 15, perhatianMaks: 30 },
  lamaMuatMnt: { baikMaks: 45, perhatianMaks: 90 },
  tibaTelatMnt: { baikMaks: 30, perhatianMaks: 60 },
  ngebutKmj: 70,
  ngebutMasalahKmj: 90,
  ngebutMasalahMnt: 10,
  berhentiTanpaCatatanMnt: { baikMaks: 15, perhatianMaks: 45 },
  berhentiMinMnt: 5,
  keluarJalurKm: 5,
  keluarJalurMnt: 15,
  bongkarLamaMnt: 30,
  returPersen: { baikMaks: 10, perhatianMaks: 25 },
  banKurangPersen: { baikMaks: 10, perhatianMaks: 20 },
  bbmDatangBar: 1,
  // Data Nov–Des 2026: 43% Cek Berangkat di 0–1 bar; bawaan hanya tangki kosong.
  bbmBerangkatBar: 0,
  selisihKmPersen: 15,
  koridorM: 1000,
  mitraTelatFaktor: 1.5,
  mitraTidurHari: 30,
  mitraMinPesanan: 3,
  calonConfidenceMin: 0.5,
  calonJarakMitraM: 75,
};

const angkaValid = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;

function tigaValid(v: unknown): AmbangTiga | null {
  if (typeof v !== "object" || v === null) return null;
  const { baikMaks, perhatianMaks } = v as Record<string, unknown>;
  if (!angkaValid(baikMaks) || !angkaValid(perhatianMaks)) return null;
  if (baikMaks > perhatianMaks) return null;
  return { baikMaks, perhatianMaks };
}

/**
 * Gabungkan pengaturan tersimpan dengan bawaan; kunci tak valid memakai
 * bawaan. Hasil selalu salinan baru (AMBANG_BAWAAN tidak pernah ikut
 * terbagi). Pemeriksaan kewajaran: angka hingga ≥ 0, batas Perhatian ≥ batas
 * Baik, confidence ≤ 1, batas ngebut > 0, ngebut masalah ≥ batas ngebut.
 */
export function gabungAmbang(simpan: unknown): AmbangKesimpulan {
  const sumber: Record<string, unknown> =
    typeof simpan === "object" && simpan !== null && !Array.isArray(simpan)
      ? (simpan as Record<string, unknown>)
      : {};
  const hasil: Record<string, unknown> = {};
  for (const [kunci, bawaan] of Object.entries(AMBANG_BAWAAN)) {
    const v = sumber[kunci];
    if (typeof bawaan === "number") {
      hasil[kunci] = angkaValid(v) ? v : bawaan;
    } else {
      hasil[kunci] = tigaValid(v) ?? { ...(bawaan as AmbangTiga) };
    }
  }
  const a = hasil as unknown as AmbangKesimpulan;
  const b = AMBANG_BAWAAN;
  if (a.calonConfidenceMin > 1) a.calonConfidenceMin = b.calonConfidenceMin;
  if (!(a.ngebutKmj > 0)) a.ngebutKmj = b.ngebutKmj;
  if (a.ngebutMasalahKmj < a.ngebutKmj) {
    a.ngebutMasalahKmj = b.ngebutMasalahKmj;
    // Bawaan pun masih di bawah batas ngebut tersimpan → kembalikan keduanya.
    if (a.ngebutMasalahKmj < a.ngebutKmj) a.ngebutKmj = b.ngebutKmj;
  }
  return a;
}

export function tingkatTiga(
  nilai: number,
  a: AmbangTiga
): "baik" | "perhatian" | "masalah" {
  if (nilai <= a.baikMaks) return "baik";
  if (nilai <= a.perhatianMaks) return "perhatian";
  return "masalah";
}
