import { NextResponse } from "next/server";
import { cabutToken } from "@/lib/queries/driver-app-token";
import { denganDriver } from "@/lib/driver-api/handler";

export async function POST(req: Request) {
  return denganDriver(req, async (d) => {
    await cabutToken(d.tokenId);
    return NextResponse.json({});
  });
}
