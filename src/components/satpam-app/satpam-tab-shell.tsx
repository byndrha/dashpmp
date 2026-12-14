"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { AppearanceMenu } from "@/components/dashboard/appearance-menu";
import { UserMenu } from "@/components/dashboard/user-menu";
import type { OwnProfile } from "@/components/dashboard/account-settings-dialog";
import { InspeksiPanel } from "@/components/satpam-app/inspeksi-panel";
import { PatroliPanel } from "@/components/satpam-app/patroli-panel";
import { TamuPanel } from "@/components/satpam-app/tamu-panel";
import { SatpamBottomNav } from "@/components/satpam-app/satpam-bottom-nav";
import type { SatpamInspectionCard, SatpamTimelineEntry } from "@/lib/queries/satpam-inspection";
import type { PatroliSesiDetail, PatroliSesiRingkas } from "@/lib/queries/satpam-patroli";
import type { TamuKunjunganRow } from "@/lib/queries/satpam-tamu";

const TOMBOL_MELAYANG =
  "size-9 rounded-full border border-border bg-card/90 shadow-md backdrop-blur hover:bg-muted";

export type SatpamTabKey = "inspeksi" | "patroli" | "tamu";

const TAB_PATHS: Record<SatpamTabKey, string> = {
  inspeksi: "/mkesindo/satpam-app",
  patroli: "/mkesindo/satpam-app/patroli",
  tamu: "/mkesindo/satpam-app/tamu",
};

// Keep-alive tab shell mirroring DriverTabShell/ProduksiTabShell -- every
// tab visited so far stays mounted (CSS `hidden` toggling, never actual
// unmount), so switching back to one already visited is instant. Tab
// switches deliberately never touch Next.js's router; the URL is kept
// cosmetically in sync via history.replaceState only.
export function SatpamTabShell({
  initialTab,
  userName,
  profile,
  initialCards,
  initialTimeline,
  galatAntrean,
  initialActivePatroliSesi,
  initialPatroliRiwayat,
  initialTamuDiDalam,
  initialTamuRiwayat,
}: {
  initialTab: SatpamTabKey;
  userName: string;
  profile: OwnProfile | null;
  initialCards: SatpamInspectionCard[];
  initialTimeline: SatpamTimelineEntry[];
  galatAntrean: string[];
  initialActivePatroliSesi: PatroliSesiDetail | null;
  initialPatroliRiwayat: PatroliSesiRingkas[];
  initialTamuDiDalam: TamuKunjunganRow[];
  initialTamuRiwayat: TamuKunjunganRow[];
}) {
  const [activeTab, setActiveTab] = useState<SatpamTabKey>(initialTab);
  const [visited, setVisited] = useState<Set<SatpamTabKey>>(() => new Set([initialTab]));

  function handleChangeTab(tab: SatpamTabKey) {
    setActiveTab(tab);
    setVisited((prev) => (prev.has(tab) ? prev : new Set(prev).add(tab)));
    window.history.replaceState(null, "", TAB_PATHS[tab]);
  }

  return (
    <div className="flex h-dvh flex-col bg-background">
      {/* Tanpa top bar: tombol Tampilan & Akun melayang di pojok kanan atas.
          Panel tiap tab menyisakan ruang kanan/atas untuk keduanya. */}
      <div className="pointer-events-none fixed top-3 right-3 z-30 flex items-center gap-1.5">
        <div className="pointer-events-auto">
          <AppearanceMenu triggerClassName={TOMBOL_MELAYANG} />
        </div>
        <div className="pointer-events-auto">
          <UserMenu name={userName} profile={profile} triggerClassName={TOMBOL_MELAYANG} />
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        {visited.has("inspeksi") && (
          <div className={cn("h-full overflow-y-auto", activeTab !== "inspeksi" && "hidden")}>
            <InspeksiPanel cards={initialCards} timeline={initialTimeline} galat={galatAntrean} active={activeTab === "inspeksi"} />
          </div>
        )}
        {visited.has("patroli") && (
          <div className={cn("h-full overflow-y-auto pt-12", activeTab !== "patroli" && "hidden")}>
            <PatroliPanel initialActiveSesi={initialActivePatroliSesi} initialRiwayat={initialPatroliRiwayat} />
          </div>
        )}
        {visited.has("tamu") && (
          <div className={cn("h-full overflow-y-auto pt-12", activeTab !== "tamu" && "hidden")}>
            <TamuPanel initialDiDalam={initialTamuDiDalam} initialRiwayat={initialTamuRiwayat} />
          </div>
        )}
      </div>
      <SatpamBottomNav activeTab={activeTab} onChange={handleChangeTab} />
    </div>
  );
}
