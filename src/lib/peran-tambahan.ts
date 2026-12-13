// Validasi murni untuk peran tambahan akun (pasangan PT + Peran).
// Tanpa akses DB: semua data dikirim sebagai argumen supaya mudah diuji.

export interface PeranTambahanInput {
  perusahaanId: number;
  peranId: number;
  salesmanId: string | null;
}

export interface PeranRingkas {
  id: number;
  perusahaanId: number;
  isDriver: boolean;
  isSuperAdmin: boolean;
}

/** Mengembalikan pesan galat pertama (Bahasa Indonesia), atau null bila sah. */
export function validasiPeranTambahan(
  utama: { perusahaanId: number | null; peranId: number | null },
  daftar: PeranTambahanInput[],
  peranList: PeranRingkas[],
  ptSatuHolding: Set<number>,
): string | null {
  if (daftar.length === 0) return null;
  if (utama.perusahaanId == null || utama.peranId == null) {
    return "Akun harus punya perusahaan dan peran utama sebelum menambah peran tambahan.";
  }

  const sudah = new Set<number>();
  for (const item of daftar) {
    if (item.peranId === utama.peranId) {
      return "Peran tambahan tidak boleh sama dengan peran utama.";
    }
    if (sudah.has(item.peranId)) {
      return "Peran tambahan tidak boleh duplikat.";
    }
    sudah.add(item.peranId);

    const peran = peranList.find((p) => p.id === item.peranId);
    if (!peran) return "Peran tidak ditemukan.";
    if (peran.perusahaanId !== item.perusahaanId) {
      return "Peran bukan milik perusahaan yang dipilih.";
    }
    if (!ptSatuHolding.has(item.perusahaanId)) {
      return "Perusahaan harus satu holding dengan perusahaan utama.";
    }
    if (peran.isSuperAdmin) {
      return "Peran Super Administrator tidak boleh dijadikan peran tambahan.";
    }
    const punyaSalesman = item.salesmanId != null && item.salesmanId !== "";
    if (peran.isDriver && !punyaSalesman) {
      return "Peran driver wajib memilih salesman.";
    }
    if (!peran.isDriver && punyaSalesman) {
      return "Salesman hanya untuk peran driver.";
    }
  }
  return null;
}
