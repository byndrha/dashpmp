"use server";

// Pindah PT / Peran di sesi tanpa login ulang. Aksi ini hanya kemudahan:
// gerbang keamanannya ada di jwt callback (auth.ts), yang memverifikasi
// ulang pasangan ke DB sebelum menukar field sesi.
import { auth, unstable_update } from "@/lib/auth";
import { AppError, runAction, type ActionResult } from "@/lib/action-result";
import { findSesiPeran, listPasanganPeran, type PasanganPeran } from "@/lib/queries/akun";

export async function daftarPeranSayaAction(): Promise<{ aktifPeranId: number | null; daftar: PasanganPeran[] }> {
  const kosong = { aktifPeranId: null, daftar: [] };
  try {
    const session = await auth();
    const akunId = Number(session?.user?.id);
    if (!session?.user || !Number.isInteger(akunId)) return kosong;
    const daftar = await listPasanganPeran(akunId);
    const roleId = session.user.roleId;
    return { aktifPeranId: roleId ? roleId : null, daftar };
  } catch (err) {
    console.error("[ganti-peran] Gagal memuat daftar peran:", err);
    return kosong;
  }
}

export async function gantiPeranAction(peranId: number): Promise<ActionResult<void>> {
  return runAction(async () => {
    const session = await auth();
    const akunId = Number(session?.user?.id);
    if (!session?.user || !Number.isInteger(akunId)) throw new AppError("Sesi berakhir. Silakan masuk lagi.");
    if (!Number.isInteger(peranId)) throw new AppError("Peran tidak valid.");

    const sesi = await findSesiPeran(akunId, peranId);
    if (!sesi) throw new AppError("Peran ini tidak tersedia untuk akun Anda.");

    const hasil = await unstable_update({ user: { gantiPeranId: peranId } } as never);
    // jwt callback mengabaikan pasangan yang tidak sah tanpa galat; pastikan
    // sesi benar-benar sudah berganti.
    if (hasil?.user?.roleId !== peranId) throw new AppError("Gagal berpindah peran. Silakan coba lagi.");
  });
}
