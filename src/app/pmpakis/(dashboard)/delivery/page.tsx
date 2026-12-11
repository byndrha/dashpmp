import type { Metadata } from "next";
import { requirePmpakis } from "@/lib/require-access";
import { muatGpsEsBalok } from "@/lib/gps-es-balok-handlers";
import { PengirimanEsBalokView } from "@/components/dashboard/pengiriman-es-balok-view";
import { muatGpsAction, muatJejakAction } from "./actions";

export const metadata: Metadata = { title: "Pengiriman" };

export default async function PmpakisDeliveryPage() {
  await requirePmpakis();
  const awal = await muatGpsEsBalok("pmpakis", false);
  return <PengirimanEsBalokView awal={awal} actions={{ muatGps: muatGpsAction, muatJejak: muatJejakAction }} />;
}
