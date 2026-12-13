import type { AkunAuthRow } from "@/lib/queries/akun";

export type KodeTolakMasuk = "KREDENSIAL_SALAH" | "AKUN_TERKUNCI" | "BUKAN_DRIVER" | "BELUM_DITAUTKAN";
export interface PasanganDriver {
  salesmanId: string;
  accountScope: string;
}
export type HasilPeriksa = { ok: true; salesmanId: string; accountScope: string } | { ok: false; kode: KodeTolakMasuk; pesan: string };

const KREDENSIAL_SALAH: HasilPeriksa = {
  ok: false,
  kode: "KREDENSIAL_SALAH",
  pesan: "Nama pengguna atau kata sandi salah.",
};

// Aturan masuk DrivePMP: urutan cek sama dengan authorize() di src/lib/auth.ts
// (akun aktif, kunci, kata sandi, batas holding), ditambah syarat akun driver
// yang sudah ditautkan ke data Driver. Holding di luar deployment dijawab sama
// dengan kredensial salah, seperti web (tidak membocorkan keberadaan akun).
export function periksaAkunDriver(
  row: AkunAuthRow | null,
  passwordOk: boolean,
  sekarang: Date,
  holdingDiizinkan: string[],
  // Pasangan Driver dari peran tambahan (sudah berurut: PT lebih dulu menurut nama).
  tambahanDriver: PasanganDriver[] = []
): HasilPeriksa {
  if (!row || !row.isActive) return KREDENSIAL_SALAH;
  if (row.lockedUntil && new Date(row.lockedUntil) > sekarang) {
    return { ok: false, kode: "AKUN_TERKUNCI", pesan: "Akun terkunci sementara. Coba lagi nanti." };
  }
  if (!passwordOk) return KREDENSIAL_SALAH;
  if (!holdingDiizinkan.includes(row.holdingKode ?? "pmp")) return KREDENSIAL_SALAH;
  // Peran utama didahulukan (bila Driver dan sudah ditautkan), lalu tambahan.
  const adaDriver = row.isDriver || tambahanDriver.length > 0;
  if (!adaDriver) return { ok: false, kode: "BUKAN_DRIVER", pesan: "Akun ini bukan akun driver." };
  const kandidat: PasanganDriver[] = [];
  if (row.isDriver && row.salesmanId) {
    kandidat.push({ salesmanId: row.salesmanId, accountScope: row.perusahaanKode ?? "direktur" });
  }
  kandidat.push(...tambahanDriver);
  const pasangan = kandidat[0];
  if (!pasangan) {
    return { ok: false, kode: "BELUM_DITAUTKAN", pesan: "Akun ini belum ditautkan ke data Driver, hubungi Admin." };
  }
  return { ok: true, ...pasangan };
}
