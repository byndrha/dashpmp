import type { AkunAuthRow } from "@/lib/queries/akun";

export type KodeTolakMasuk = "KREDENSIAL_SALAH" | "AKUN_TERKUNCI" | "BUKAN_DRIVER" | "BELUM_DITAUTKAN";
export type HasilPeriksa = { ok: true } | { ok: false; kode: KodeTolakMasuk; pesan: string };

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
  holdingDiizinkan: string[]
): HasilPeriksa {
  if (!row || !row.isActive) return KREDENSIAL_SALAH;
  if (row.lockedUntil && new Date(row.lockedUntil) > sekarang) {
    return { ok: false, kode: "AKUN_TERKUNCI", pesan: "Akun terkunci sementara. Coba lagi nanti." };
  }
  if (!passwordOk) return KREDENSIAL_SALAH;
  if (!holdingDiizinkan.includes(row.holdingKode ?? "pmp")) return KREDENSIAL_SALAH;
  if (!row.isDriver) return { ok: false, kode: "BUKAN_DRIVER", pesan: "Akun ini bukan akun driver." };
  if (!row.salesmanId) {
    return { ok: false, kode: "BELUM_DITAUTKAN", pesan: "Akun ini belum ditautkan ke data Driver, hubungi Admin." };
  }
  return { ok: true };
}
