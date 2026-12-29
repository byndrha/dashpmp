"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { PemasaranAppBottomNav } from "@/components/pemasaran-app/bottom-nav";
import { AppearanceMenu } from "@/components/dashboard/appearance-menu";
import { UserMenu } from "@/components/dashboard/user-menu";
import type { OwnProfile } from "@/components/dashboard/account-settings-dialog";
import { TambahKunjunganSheet } from "@/components/pemasaran-app/tambah-kunjungan-sheet";
import { TambahPesananSheet } from "@/components/pemasaran-app/tambah-pesanan-sheet";
import { FabMenu } from "@/components/pemasaran-app/fab-menu";
import { bukaKunjunganSheet, bukaPesananSheet } from "@/lib/pemasaran-sheet-bus";

export type PemasaranAppTabKey = "beranda" | "mitra" | "pemasaran";

const TAB_PATHS: Record<PemasaranAppTabKey, string> = {
  beranda: "/mkesindo/pemasaran-app",
  mitra: "/mkesindo/pemasaran-app/mitra",
  pemasaran: "/mkesindo/pemasaran-app/pemasaran",
};

export function PemasaranAppTabShell({
  initialTab,
  userName,
  profile,
  beranda,
  mitra,
  pemasaran,
}: {
  initialTab: PemasaranAppTabKey;
  userName: string;
  profile: OwnProfile | null;
  beranda: React.ReactNode;
  mitra: React.ReactNode;
  pemasaran: React.ReactNode;
}) {
  const [activeTab, setActiveTab] = useState<PemasaranAppTabKey>(initialTab);
  const [visited, setVisited] = useState<Set<PemasaranAppTabKey>>(() => new Set([initialTab]));

  function handleChangeTab(tab: PemasaranAppTabKey) {
    setActiveTab(tab);
    setVisited((prev) => (prev.has(tab) ? prev : new Set(prev).add(tab)));
    window.history.replaceState(null, "", TAB_PATHS[tab]);
  }

  return (
    <div className="relative flex h-dvh flex-col bg-background [&_*::-webkit-scrollbar]:hidden [&_*]:[scrollbar-width:none]">
      <h1 className="sr-only">Aplikasi Pemasaran</h1>
      <div className="pointer-events-none absolute right-3 top-[calc(env(safe-area-inset-top)+0.5rem)] z-30">
        <div className="pointer-events-auto flex items-center rounded-full border bg-card/90 shadow-md backdrop-blur [&_button]:rounded-full">
          <AppearanceMenu />
          <div className="h-5 w-px bg-border" />
          <UserMenu name={userName} profile={profile} />
        </div>
      </div>
      <div className="relative min-h-0 flex-1 [&>div.overflow-y-auto]:pb-40 [&>div.overflow-y-auto]:pt-[calc(env(safe-area-inset-top)+3.25rem)]">
        {visited.has("beranda") && (
          <div className={cn("h-full overflow-y-auto", activeTab !== "beranda" && "hidden")}>{beranda}</div>
        )}
        {visited.has("mitra") && (
          <div className={cn("h-full overflow-y-auto", activeTab !== "mitra" && "hidden")}>{mitra}</div>
        )}
        {visited.has("pemasaran") && (
          <div className={cn("h-full overflow-y-auto", activeTab !== "pemasaran" && "hidden")}>{pemasaran}</div>
        )}
        <TambahPesananSheet />
        <TambahKunjunganSheet />
        <FabMenu onKunjungan={bukaKunjunganSheet} onPesanan={() => bukaPesananSheet("pesanan")} onPenawaran={() => bukaPesananSheet("penawaran")} />
      </div>
      <PemasaranAppBottomNav activeTab={activeTab} onChange={handleChangeTab} />
    </div>
  );
}
