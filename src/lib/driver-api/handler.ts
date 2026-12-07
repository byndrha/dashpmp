import { NextResponse } from "next/server";
import { AppError } from "@/lib/action-result";
import { cariTokenAktif, perpanjangToken, type TokenDriver } from "@/lib/queries/driver-app-token";
import { hashToken } from "@/lib/driver-api/token";
import { jalankanSebagaiDriver } from "@/lib/driver-api/konteks";

// Pembungkus rute /api/driver/v1/** yang butuh login: token Bearer DrivePMP
// (bukan sesi NextAuth; middleware.ts membiarkan /api lewat). Galat selalu
// berbentuk { kode, pesan } agar aplikasi bisa membedakan sesi berakhir,
// penolakan bisnis, dan server bermasalah.

export function ambilBearer(header: string | null): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? "");
  return m ? m[1] : null;
}

export function galat(status: number, kode: string, pesan: string): NextResponse {
  return NextResponse.json({ kode, pesan }, { status });
}

export function tidakSah(): NextResponse {
  return galat(401, "TIDAK_SAH", "Sesi berakhir, silakan masuk lagi.");
}

export async function tanganiGalat(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AppError) return galat(400, "GAGAL", err.message);
    console.error("[driver-api]", err);
    return galat(500, "GALAT_SERVER", "Server sedang bermasalah.");
  }
}

export async function denganDriver(req: Request, fn: (d: TokenDriver) => Promise<Response>): Promise<Response> {
  return tanganiGalat(async () => {
    const token = ambilBearer(req.headers.get("authorization"));
    if (!token) return tidakSah();
    const driver = await cariTokenAktif(hashToken(token));
    if (!driver) return tidakSah();
    await perpanjangToken(driver.tokenId);
    return jalankanSebagaiDriver(driver.accountScope, () => fn(driver));
  });
}
