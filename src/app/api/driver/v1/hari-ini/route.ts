import { NextResponse } from "next/server";
import { bangunSnapshot } from "@/lib/driver-api/snapshot";
import { denganDriver } from "@/lib/driver-api/handler";

// Snapshot hari ini untuk driver pemilik token. salesmanId selalu dari token,
// tidak pernah dari permintaan, jadi driver hanya melihat Jadwal miliknya.
export async function GET(req: Request) {
  return denganDriver(req, async (d) => NextResponse.json(await bangunSnapshot(d.salesmanId)));
}
