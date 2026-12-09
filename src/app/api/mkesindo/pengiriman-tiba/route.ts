import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { canView } from "@/lib/permissions";
import { canAccessAllPT } from "@/lib/require-access";
import { AppError } from "@/lib/action-result";
import { catatTibaManual, getPengirimanTiba } from "@/lib/queries/pengiriman-tiba";

// Validasi Rute — kedatangan armada tanpa inspeksi Cek Datang. Route
// handler, BUKAN server action (server action satu halaman berjalan
// berurutan; lihat /api/mkesindo/health-check).
//
// GET  ?jadwalId     → PengirimanTiba | null
// POST { jadwalId }  → PengirimanTiba   (tombol "Tiba": siapa pun yang boleh
//                      membuka Pengiriman, tanpa kode; pencatat & waktu disimpan)

async function sesiPengiriman() {
  const session = await auth();
  if (!session?.user) return { galat: NextResponse.json({ error: "Belum masuk" }, { status: 401 }) };
  if (!canAccessAllPT(session.user) && !canView(session.user.permissions, "delivery")) {
    return { galat: NextResponse.json({ error: "Tidak diizinkan" }, { status: 403 }) };
  }
  return { session };
}

function jadwalIdValid(v: unknown): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function GET(req: NextRequest) {
  const { galat } = await sesiPengiriman();
  if (galat) return galat;
  const jadwalId = jadwalIdValid(req.nextUrl.searchParams.get("jadwalId"));
  if (jadwalId == null) return NextResponse.json({ error: "Parameter tidak valid" }, { status: 400 });
  try {
    return NextResponse.json(await getPengirimanTiba(jadwalId));
  } catch (err) {
    console.error("[pengiriman-tiba] gagal memuat:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Gagal memuat kedatangan" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const { session, galat } = await sesiPengiriman();
  if (galat) return galat;
  const body = (await req.json().catch(() => null)) as { jadwalId?: unknown } | null;
  const jadwalId = jadwalIdValid(body?.jadwalId);
  if (jadwalId == null) return NextResponse.json({ error: "Data tidak valid" }, { status: 400 });
  try {
    const hasil = await catatTibaManual({ jadwalId, akunId: String(session.user.id), nama: session.user.name ?? null });
    revalidatePath("/mkesindo/delivery");
    revalidatePath("/mkesindo/satpam-app");
    revalidatePath("/mkesindo/driver-app");
    return NextResponse.json(hasil);
  } catch (err) {
    if (err instanceof AppError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("[pengiriman-tiba] gagal mencatat:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Gagal mencatat kedatangan" }, { status: 500 });
  }
}
