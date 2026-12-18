// app/api/wilayah/jawa/route.ts
// Daftar Kabupaten/Kota + Kecamatan baku (Jatim, Jateng, DIY — Kemendagri,
// berkas lokal) untuk dropdown Wilayah Mitra Es Balok. Satu respons kecil
// (±80 kabupaten, ±1.300 kecamatan) yang di-cache browser.
import { NextResponse } from "next/server";
import { dataWilayahStandar } from "@/lib/wilayah-standar-server";

export async function GET() {
  return NextResponse.json(dataWilayahStandar(), {
    headers: { "Cache-Control": "private, max-age=86400" },
  });
}
