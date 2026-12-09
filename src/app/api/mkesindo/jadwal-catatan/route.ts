import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { canView } from "@/lib/permissions";
import { canAccessAllPT } from "@/lib/require-access";
import { AppError } from "@/lib/action-result";
import { CATATAN_JADWAL_MAKS, getJadwalCatatan, simpanJadwalCatatan } from "@/lib/queries/jadwal-catatan";

// Validasi Rute — catatan singkat opsional per Jadwal. Sengaja route
// handler, BUKAN server action: server action satu halaman berjalan
// berurutan, sehingga catatan sempat mengantre >40 detik di belakang aksi
// lain dialog (pola yang sama dengan /api/mkesindo/health-check).
//
// GET  ?jadwalId              → JadwalCatatan | null
// POST { jadwalId, catatan }  → JadwalCatatan | null   (catatan kosong = hapus)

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
    return NextResponse.json(await getJadwalCatatan(jadwalId));
  } catch (err) {
    console.error("[jadwal-catatan] gagal memuat:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Gagal memuat catatan" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const { session, galat } = await sesiPengiriman();
  if (galat) return galat;
  const body = (await req.json().catch(() => null)) as { jadwalId?: unknown; catatan?: unknown } | null;
  const jadwalId = jadwalIdValid(body?.jadwalId);
  if (jadwalId == null || typeof body?.catatan !== "string") {
    return NextResponse.json({ error: "Data catatan tidak valid" }, { status: 400 });
  }
  const bersih = body.catatan.trim();
  if (bersih.length > CATATAN_JADWAL_MAKS) {
    return NextResponse.json({ error: `Catatan maksimal ${CATATAN_JADWAL_MAKS} karakter.` }, { status: 400 });
  }
  try {
    const hasil = await simpanJadwalCatatan({
      jadwalId,
      catatan: bersih === "" ? null : bersih,
      akunId: String(session.user.id),
      nama: session.user.name ?? null,
    });
    return NextResponse.json(hasil);
  } catch (err) {
    if (err instanceof AppError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("[jadwal-catatan] gagal menyimpan:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Gagal menyimpan catatan" }, { status: 500 });
  }
}
