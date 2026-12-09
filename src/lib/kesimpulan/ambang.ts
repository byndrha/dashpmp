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

/** Gabungkan pengaturan tersimpan dengan bawaan; kunci tak valid memakai bawaan. */
export function gabungAmbang(simpan: unknown): AmbangKesimpulan {
  const sumber: Record<string, unknown> =
    typeof simpan === "object" && simpan !== null
      ? (simpan as Record<string, unknown>)
      : {};
  const hasil: Record<string, unknown> = {};
  for (const [kunci, bawaan] of Object.entries(AMBANG_BAWAAN)) {
    const v = sumber[kunci];
    if (typeof bawaan === "number") {
      hasil[kunci] = angkaValid(v) ? v : bawaan;
    } else {
      hasil[kunci] = tigaValid(v) ?? bawaan;
    }
  }
  return hasil as unknown as AmbangKesimpulan;
}

export function tingkatTiga(
  nilai: number,
  a: AmbangTiga
): "baik" | "perhatian" | "masalah" {
  if (nilai <= a.baikMaks) return "baik";
  if (nilai <= a.perhatianMaks) return "perhatian";
  return "masalah";
}
