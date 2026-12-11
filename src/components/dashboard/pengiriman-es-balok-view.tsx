"use client";

// Modul Pengiriman PT Es Balok (PMPutra/PMPersada/PMPakis). Tahap awal: tab
// "GPS Kendaraan" saja — posisi armada dari akun SoloFleet milik PT itu
// sendiri. Tab lain (papan pengiriman, dsb.) menyusul.

import dynamic from "next/dynamic";
import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ActionResult } from "@/lib/action-result";
import type { GpsEsBalok } from "@/lib/gps-es-balok-handlers";
import type { VehicleTrailPoint } from "@/lib/queries/armada-gps";

// Leaflet menyentuh `window` saat impor — hanya boleh dimuat di klien.
const GpsEsBalokPanel = dynamic(() => import("@/components/dashboard/gps-es-balok-panel").then((m) => m.GpsEsBalokPanel), {
  ssr: false,
  loading: () => <Skeleton className="h-96 w-full rounded-lg" />,
});

export interface PengirimanEsBalokActions {
  muatGps: () => Promise<ActionResult<GpsEsBalok>>;
  muatJejak: (externalVehicleId: string, jam: number) => Promise<ActionResult<VehicleTrailPoint[]>>;
}

export function PengirimanEsBalokView({ awal, actions }: { awal: GpsEsBalok; actions: PengirimanEsBalokActions }) {
  const [tab, setTab] = useState("gps");
  return (
    <div className="flex flex-col gap-4">
      <div className="min-w-0">
        <h1 className="font-display text-xl font-semibold">Pengiriman</h1>
        <p className="text-sm text-muted-foreground">Pemantauan armada pengiriman es balok</p>
      </div>
      <Tabs value={tab} onValueChange={(v) => typeof v === "string" && setTab(v)}>
        <TabsList className="no-scrollbar w-full justify-start overflow-x-auto">
          <TabsTrigger value="gps" className="shrink-0">
            GPS Kendaraan
          </TabsTrigger>
        </TabsList>
        <TabsContent value="gps">
          <GpsEsBalokPanel awal={awal} actions={actions} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
