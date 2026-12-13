import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { findAkunByUsername, recordFailedLogin, recordSuccessfulLogin } from "@/lib/queries/akun";
import { daftarDriverTambahan, simpanTokenBaru } from "@/lib/queries/driver-app-token";
import { periksaAkunDriver } from "@/lib/driver-api/periksa-akun";
import { buatTokenAcak, hashToken } from "@/lib/driver-api/token";
import { galat, tanganiGalat } from "@/lib/driver-api/handler";
import { allowedHoldingKodes } from "@/lib/tenant";

// Masuk DrivePMP: akun dan kata sandi yang sama dengan dashpmp, khusus akun
// driver yang sudah ditautkan ke data Driver. Mengembalikan token Bearer;
// token lama akun ini (HP lain) dicabut.
export async function POST(req: Request) {
  return tanganiGalat(async () => {
    const body = (await req.json().catch(() => null)) as { username?: unknown; password?: unknown; perangkat?: unknown } | null;
    const username = typeof body?.username === "string" ? body.username.trim() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const perangkat = typeof body?.perangkat === "string" ? body.perangkat.slice(0, 120) : null;
    if (!username || !password) return galat(401, "KREDENSIAL_SALAH", "Nama pengguna atau kata sandi salah.");

    const row = await findAkunByUsername(username);
    const sekarang = new Date();
    const terkunci = !!row?.lockedUntil && new Date(row.lockedUntil) > sekarang;
    const passwordOk = !!row && row.isActive && !terkunci && (await bcrypt.compare(password, row.passwordHash));
    if (row && row.isActive && !terkunci && !passwordOk) await recordFailedLogin(row.id, row.failedLoginCount);

    const tambahan = row && row.isActive && passwordOk ? await daftarDriverTambahan(row.id) : [];
    const hasil = periksaAkunDriver(row, passwordOk, sekarang, allowedHoldingKodes(), tambahan);
    if (!hasil.ok) return galat(401, hasil.kode, hasil.pesan);

    const akun = row!;
    await recordSuccessfulLogin(akun.id, req.headers.get("x-forwarded-for"));
    const token = buatTokenAcak();
    await simpanTokenBaru(akun.id, hashToken(token), perangkat);
    return NextResponse.json({ token, nama: akun.nama, salesmanId: hasil.salesmanId });
  });
}
