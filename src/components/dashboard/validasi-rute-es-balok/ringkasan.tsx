"use client";

// Ringkasan rit Validasi Rute Es Balok: muatan vs kapasitas (bilah), keluar,
// kembali, lama di jalan, dan jarak rencana vs aktual (GPS).

import { ArrowDownLeft, ArrowUpRight, Clock, Route } from "lucide-react";
import type { ComponentType } from "react";
import { cn } from "@/lib/utils";
import type { Perjalanan } from "@/lib/pengiriman-es-balok/deteksi-perjalanan";
import type { RitValidasi } from "@/lib/queries/validasi-rute-es-balok";
import { jamWibTitik } from "@/lib/validasi-rute-es-balok/susun";

const ribuan = (n: number) => n.toLocaleString("id-ID");
const km = (n: number) => `${n.toLocaleString("id-ID", { maximumFractionDigits: 1 })} km`;

export function lamaMs(ms: number): string {
  const menit = Math.max(0, Math.round(ms / 60_000));
  if (menit < 60) return `${menit} mnt`;
  const j = Math.floor(menit / 60);
  const m = menit % 60;
  return m ? `${j} j ${m} mnt` : `${j} j`;
}

function Statistik({
  ikon: Ikon,
  label,
  nilai,
  kecil,
}: {
  ikon: ComponentType<{ className?: string }>;
  label: string;
  nilai: string;
  kecil?: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-muted/30 px-2 py-1.5">
      <Ikon className="size-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <div className="truncate text-[10px] leading-3 text-muted-foreground">{label}</div>
        <div className="truncate text-xs font-semibold tabular-nums">
          {nilai}
          {kecil && <span className="font-normal text-muted-foreground"> {kecil}</span>}
        </div>
      </div>
    </div>
  );
}

export function RingkasanRit({
  rit,
  perjalanan,
  rencanaKm,
  sekarang,
}: {
  rit: RitValidasi;
  perjalanan: Perjalanan | null;
  rencanaKm: number | null;
  // Saat data dimuat — dasar "lama di jalan" untuk rit yang belum kembali.
  sekarang: number;
}) {
  const setara = rit.pesanan.reduce((n, p) => n + p.setara, 0);
  const persen = rit.kapasitas ? Math.round((setara / rit.kapasitas) * 100) : null;
  const lewat = persen != null && persen > 100;
  const p = perjalanan;

  return (
    <div className="flex flex-col gap-2">
      <div>
        <div className="flex items-baseline justify-between text-xs">
          <span className="text-muted-foreground">Muatan</span>
          <span className="tabular-nums">
            <span className="font-semibold">{ribuan(setara)}</span>
            <span className="text-muted-foreground">
              {" "}
              / {rit.kapasitas != null ? ribuan(rit.kapasitas) : "-"} balok setara
              {persen != null && ` · ${persen}%`}
            </span>
          </span>
        </div>
        {persen != null && (
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className={cn("h-full rounded-full", lewat ? "bg-destructive" : "bg-primary")}
              style={{ width: `${Math.min(100, persen)}%` }}
            />
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <Statistik ikon={ArrowUpRight} label="Keluar pabrik" nilai={p ? jamWibTitik(p.keluar) : "—"} />
        <Statistik
          ikon={ArrowDownLeft}
          label="Kembali"
          nilai={p?.kembali != null ? jamWibTitik(p.kembali) : "—"}
          kecil={p && p.kembali == null ? "masih di jalan" : undefined}
        />
        <Statistik
          ikon={Clock}
          label="Lama di jalan"
          nilai={p ? lamaMs((p.kembali ?? sekarang) - p.keluar) : "—"}
          kecil={p && p.kembali == null ? "sejauh ini" : undefined}
        />
        <Statistik
          ikon={Route}
          label="Jarak rencana / aktual"
          nilai={`${rencanaKm != null ? km(rencanaKm) : "—"} / ${p ? km(p.jarakKm) : "—"}`}
        />
      </div>
    </div>
  );
}
