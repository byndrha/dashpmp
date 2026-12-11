import type { Metadata } from "next";
import { requirePmpersada } from "@/lib/require-access";
import { muatGpsEsBalok } from "@/lib/gps-es-balok-handlers";
import { PengirimanEsBalokView } from "@/components/dashboard/pengiriman-es-balok-view";
import { muatGpsAction, muatJejakAction } from "./actions";

export const metadata: Metadata = { title: "Pengiriman" };

export default async function PmpersadaDeliveryPage() {
  await requirePmpersada();
  const awal = await muatGpsEsBalok("pmpersada", false);
  return <PengirimanEsBalokView awal={awal} actions={{ muatGps: muatGpsAction, muatJejak: muatJejakAction }} />;
}
