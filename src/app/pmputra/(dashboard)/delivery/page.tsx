import type { Metadata } from "next";
import { requirePmputra } from "@/lib/require-access";
import { muatGpsEsBalok } from "@/lib/gps-es-balok-handlers";
import { PengirimanEsBalokView } from "@/components/dashboard/pengiriman-es-balok-view";
import { muatGpsAction, muatJejakAction } from "./actions";

export const metadata: Metadata = { title: "Pengiriman" };

export default async function PmputraDeliveryPage() {
  await requirePmputra();
  const awal = await muatGpsEsBalok("pmputra", false);
  return <PengirimanEsBalokView awal={awal} actions={{ muatGps: muatGpsAction, muatJejak: muatJejakAction }} />;
}
