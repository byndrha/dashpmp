import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { canView } from "@/lib/permissions";
import { canAccessAllPT } from "@/lib/require-access";
import { currentEskristalKode } from "@/lib/tenant-request";
import { getDataKesimpulan } from "@/lib/queries/kesimpulan-pengiriman";
import { getMitraPiutangSummary } from "@/lib/queries/mitra-piutang";
import { simpanAmbangKesimpulan } from "@/lib/queries/kesimpulan-pengaturan";
import { gabungAmbang } from "@/lib/kesimpulan/ambang";

// Kesimpulan Pengiriman — data mentah + pengaturan ambang. Route handler,
// BUKAN server action (lihat /api/mkesindo/pengiriman-tiba).
//
// GET ?jadwalId&tanggal=YYYY-MM-DD → DataKesimpulan (404 bila jadwal tidak ada)
// GET ?piutang=<BusinessPartnerID>  → ringkasan piutang satu mitra (tooltip pin
//                                     Penjualan; dimuat saat pin dibuka saja)
// PUT AmbangKesimpulan             → ambang tersimpan (hanya izin ubah Pengiriman)

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Belum masuk" }, { status: 401 });
  if (!canAccessAllPT(session.user) && !canView(session.user.permissions, "delivery")) {
    return NextResponse.json({ error: "Tidak diizinkan" }, { status: 403 });
  }
  const bpPiutang = req.nextUrl.searchParams.get("piutang");
  if (bpPiutang != null) {
    if (!/^[A-Za-z0-9._-]{1,16}$/.test(bpPiutang)) {
      return NextResponse.json({ error: "Parameter tidak valid" }, { status: 400 });
    }
    try {
      return NextResponse.json(await getMitraPiutangSummary(bpPiutang));
    } catch (err) {
      console.error("[kesimpulan-pengiriman] gagal memuat piutang:", err instanceof Error ? err.message : err);
      return NextResponse.json({ error: "Gagal memuat piutang" }, { status: 500 });
    }
  }
  const jadwalId = Number(req.nextUrl.searchParams.get("jadwalId"));
  const tanggal = req.nextUrl.searchParams.get("tanggal") ?? "";
  const tanggalValid = /^\d{4}-\d{2}-\d{2}$/.test(tanggal) && !Number.isNaN(Date.parse(`${tanggal}T00:00:00Z`));
  if (!Number.isInteger(jadwalId) || jadwalId <= 0 || !tanggalValid) {
    return NextResponse.json({ error: "Parameter tidak valid" }, { status: 400 });
  }
  try {
    const data = await getDataKesimpulan(jadwalId, await currentEskristalKode(), tanggal);
    if (!data) return NextResponse.json({ error: "Jadwal tidak ditemukan" }, { status: 404 });
    return NextResponse.json(data);
  } catch (err) {
    console.error("[kesimpulan-pengiriman] gagal memuat:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Gagal memuat kesimpulan" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Belum masuk" }, { status: 401 });
  if (!canAccessAllPT(session.user) && session.user.permissions?.delivery?.canEdit !== true) {
    return NextResponse.json({ error: "Tidak diizinkan" }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  // Hanya objek biasa — array / objek lain ditolak, bukan diam-diam jadi bawaan.
  if (body == null || typeof body !== "object" || Array.isArray(body) || Object.getPrototypeOf(body) !== Object.prototype) {
    return NextResponse.json({ error: "Data tidak valid" }, { status: 400 });
  }
  try {
    const ambang = gabungAmbang(body);
    await simpanAmbangKesimpulan(await currentEskristalKode(), ambang, session.user.name ?? String(session.user.id));
    return NextResponse.json(ambang);
  } catch (err) {
    console.error("[kesimpulan-pengiriman] gagal menyimpan:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Gagal menyimpan ambang" }, { status: 500 });
  }
}
