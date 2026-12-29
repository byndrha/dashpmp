"use client";

import { LayoutDashboard, Users, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PemasaranAppTabKey } from "./pemasaran-app-tab-shell";

const TABS: { key: PemasaranAppTabKey; label: string; icon: typeof LayoutDashboard }[] = [
  { key: "beranda", label: "Beranda", icon: LayoutDashboard },
  { key: "mitra", label: "Mitra", icon: Users },
  { key: "pemasaran", label: "Pemasaran", icon: TrendingUp },
];

export function PemasaranAppBottomNav({
  activeTab,
  onChange,
}: {
  activeTab: PemasaranAppTabKey;
  onChange: (tab: PemasaranAppTabKey) => void;
}) {
  return (
    <nav
      className="pointer-events-none absolute inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] z-30 [filter:drop-shadow(0_10px_24px_rgb(0_0_0/0.18))_drop-shadow(0_2px_5px_rgb(0_0_0/0.10))]"
      aria-label="Navigasi"
    >
      <div className="pointer-events-auto flex h-[72px] rounded-[1.75rem] bg-card">
        {TABS.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onChange(tab.key)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex flex-1 flex-col items-center justify-end gap-[7px] pb-[10px] text-[10.5px] leading-[15px] transition-colors",
                active ? "font-semibold text-primary" : "text-muted-foreground"
              )}
            >
              <div className="relative">
                <tab.icon className="size-[22px]" strokeWidth={active ? 2.4 : 1.8} />
                {active && <span className="absolute -bottom-1 left-1/2 h-[3px] w-3 -translate-x-1/2 rounded-full bg-primary" />}
              </div>
              {tab.label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
