import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { canView } from "@/lib/permissions";
import { canAccessAllPT } from "@/lib/require-access";
import { getMatriksPenuh, type Coordinate } from "@/lib/osrm";
import { biayaUrutan, optimasiUrutan } from "@/lib/optimasi-rute";

// Validasi Rute (Draft) — usulan urutan tujuan dengan waktu tempuh total
// tercepat (pabrik → semua tujuan → pabrik), memakai matriks OSRM.
// Hanya menghitung; urutan baru disimpan klien lewat updateJadwalUrutanAction
// setelah staf menekan "Terapkan".
//
// POST { pabrik: {lat,lng}, tujuan: {lat,lng}[] (urutan saat ini),
//        kunci: number[] (indeks tujuan 0-based yang tetap di posisinya) }
// → { urutan: number[] (indeks tujuan 0-based, urutan usulan),
//     sekarang: { menit, km }, usulan: { menit, km } }

const MAKS_TUJUAN = 40;

const titikValid = (p: unknown): p is Coordinate =>
  typeof p === "object" &&
  p != null &&
  Number.isFinite((p as Coordinate).lat) &&
  Number.isFinite((p as Coordinate).lng) &&
  Math.abs((p as Coordinate).lat) <= 90 &&
  Math.abs((p as Coordinate).lng) <= 180;

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Belum masuk" }, { status: 401 });
  if (!canAccessAllPT(session.user) && !canView(session.user.permissions, "delivery")) {
    return NextResponse.json({ error: "Tidak diizinkan" }, { status: 403 });
  }

  const body = (await req.json().catch(() => null)) as { pabrik?: unknown; tujuan?: unknown; kunci?: unknown } | null;
  const tujuan = body?.tujuan;
  const kunciMentah = body?.kunci ?? [];
  if (!titikValid(body?.pabrik) || !Array.isArray(tujuan) || !tujuan.every(titikValid) || !Array.isArray(kunciMentah)) {
    return NextResponse.json({ error: "Data rute tidak valid" }, { status: 400 });
  }
  if (tujuan.length < 2) return NextResponse.json({ error: "Minimal 2 tujuan untuk diurutkan" }, { status: 400 });
  if (tujuan.length > MAKS_TUJUAN) {
    return NextResponse.json({ error: `Maksimal ${MAKS_TUJUAN} tujuan per optimasi` }, { status: 400 });
  }
  if (!kunciMentah.every((k) => Number.isInteger(k) && k >= 0 && k < tujuan.length)) {
    return NextResponse.json({ error: "Tujuan terkunci tidak valid" }, { status: 400 });
  }

  try {
    const { durasi, jarak } = await getMatriksPenuh([body!.pabrik as Coordinate, ...tujuan]);
    // Node solver: 0 = pabrik, k = tujuan indeks k-1.
    const kunci = new Set((kunciMentah as number[]).map((k) => k + 1));
    const usulan = optimasiUrutan(durasi, kunci);
    const sekarang = tujuan.map((_, i) => i + 1);
    const ringkas = (u: number[]) => ({
      menit: Math.round(biayaUrutan(durasi, u) / 60),
      km: Math.round(biayaUrutan(jarak, u) / 100) / 10,
    });
    return NextResponse.json({ urutan: usulan.map((k) => k - 1), sekarang: ringkas(sekarang), usulan: ringkas(usulan) });
  } catch (err) {
    console.error("[routing/optimasi] gagal:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Gagal menghitung rute optimal" }, { status: 502 });
  }
}
