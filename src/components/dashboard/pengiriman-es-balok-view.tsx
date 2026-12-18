"use client";

// Modul Pengiriman PT Es Balok (PMPutra/PMPersada/PMPakis): tab Papan
// Pengiriman (jadwal/DO dari ERP + progres GPS), Pengiriman Terbuka (pesanan
// belum masuk DO) dan GPS Kendaraan (posisi armada dari akun SoloFleet PT).

import dynamic from "next/dynamic";
import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ActionResult } from "@/lib/action-result";
import type { GpsEsBalok } from "@/lib/gps-es-balok-handlers";
import type { VehicleTrailPoint } from "@/lib/queries/armada-gps";
import type { PapanEsBalok } from "@/lib/papan-pengiriman-es-balok-handlers";
import type { RuteAktifEsBalok } from "@/lib/rute-aktif-es-balok-handlers";
import { PapanPengirimanEsBalok } from "@/components/dashboard/papan-pengiriman-es-balok";
import type { ActionsValidasiEsBalok } from "@/components/dashboard/validasi-rute-es-balok/dialog";
import { PengirimanTerbukaEsBalok } from "@/components/dashboard/pengiriman-terbuka-es-balok";

// Leaflet menyentuh `window` saat impor — hanya boleh dimuat di klien.
const GpsEsBalokPanel = dynamic(() => import("@/components/dashboard/gps-es-balok-panel").then((m) => m.GpsEsBalokPanel), {
  ssr: false,
  loading: () => <Skeleton className="h-96 w-full rounded-lg" />,
});

export interface PengirimanEsBalokActions {
  muatGps: () => Promise<ActionResult<GpsEsBalok>>;
  muatJejak: (externalVehicleId: string, jam: number) => Promise<ActionResult<VehicleTrailPoint[]>>;
  muatPapan: (tanggal: string) => Promise<ActionResult<PapanEsBalok>>;
  muatRuteAktif: () => Promise<ActionResult<RuteAktifEsBalok[]>>;
}

export function PengirimanEsBalokView({
  awal,
  papan,
  actions,
  actionsValidasi,
}: {
  awal: GpsEsBalok;
  papan: PapanEsBalok;
  actions: PengirimanEsBalokActions;
  actionsValidasi: ActionsValidasiEsBalok;
}) {
  const [tab, setTab] = useState("papan");
  const [papanTerkini, setPapanTerkini] = useState(papan);
  return (
    <div className="flex flex-col gap-4">
      <div className="min-w-0">
        <h1 className="font-display text-xl font-semibold">Pengiriman</h1>
        <p className="text-sm text-muted-foreground">Pemantauan armada pengiriman es balok</p>
      </div>
      <Tabs value={tab} onValueChange={(v) => typeof v === "string" && setTab(v)}>
        <TabsList className="no-scrollbar w-full justify-start overflow-x-auto">
          <TabsTrigger value="papan" className="shrink-0">
            Papan Pengiriman
          </TabsTrigger>
          <TabsTrigger value="terbuka" className="shrink-0">
            Pengiriman Terbuka
            {papanTerkini.belumTerjadwal.length > 0 && (
              <span className="ml-1 rounded-full bg-amber-500/20 px-1.5 text-[10px] font-semibold text-amber-700 tabular-nums dark:text-amber-400">
                {papanTerkini.belumTerjadwal.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="gps" className="shrink-0">
            GPS Kendaraan
          </TabsTrigger>
        </TabsList>
        <TabsContent value="papan">
          <PapanPengirimanEsBalok
            awal={papanTerkini}
            muatPapan={actions.muatPapan}
            actionsValidasi={actionsValidasi}
            onData={setPapanTerkini}
            onBukaTerbuka={() => setTab("terbuka")}
          />
        </TabsContent>
        <TabsContent value="terbuka">
          <PengirimanTerbukaEsBalok data={papanTerkini} />
        </TabsContent>
        <TabsContent value="gps">
          <GpsEsBalokPanel awal={awal} actions={actions} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
