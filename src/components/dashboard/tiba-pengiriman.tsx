"use client";

// Kotak "Cek Datang" di Validasi Rute bila armada TIDAK melakukan inspeksi
// kedatangan: tombol "Tiba" (siapa pun, tanpa kode — pencatat & waktunya
// disimpan) dan ringkasan kedatangan yang tercatat manual/otomatis.
import { useState } from "react";
import { toast } from "sonner";
import { ArrowDownLeft, Flag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { konfirmasi } from "@/components/konfirmasi";
import { cn } from "@/lib/utils";
import { formatDate, formatTime } from "@/lib/format";
import type { PengirimanTiba } from "@/lib/queries/pengiriman-tiba";

export async function muatPengirimanTiba(jadwalId: number): Promise<PengirimanTiba | null> {
  const res = await fetch(`/api/mkesindo/pengiriman-tiba?jadwalId=${jadwalId}`);
  const data = (await res.json().catch(() => null)) as PengirimanTiba | null | { error: string };
  if (!res.ok) throw new Error(data && "error" in data ? data.error : `HTTP ${res.status}`);
  return data as PengirimanTiba | null;
}

export function TombolTiba({
  jadwalId,
  armada,
  onTercatat,
  kecil = false,
}: {
  jadwalId: number;
  armada: string;
  onTercatat: (tiba: PengirimanTiba) => void;
  kecil?: boolean;
}) {
  const [mengirim, setMengirim] = useState(false);

  async function tiba() {
    const ok = await konfirmasi(`Catat ${armada} sudah tiba tanpa inspeksi kedatangan?`, {
      keterangan:
        "Armada ini tidak melakukan inspeksi Cek Datang oleh satpam. Kedatangan dicatat sekarang atas nama Anda dan tidak bisa dibatalkan.",
      tombol: "Ya, sudah tiba",
    });
    if (!ok) return;
    setMengirim(true);
    try {
      const res = await fetch("/api/mkesindo/pengiriman-tiba", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jadwalId }),
      });
      const data = (await res.json().catch(() => null)) as PengirimanTiba | { error: string } | null;
      if (!res.ok || !data || "error" in data) throw new Error(data && "error" in data ? data.error : `HTTP ${res.status}`);
      onTercatat(data);
      toast.success(`Kedatangan dicatat ${formatTime(data.jamTiba)}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal mencatat kedatangan");
    } finally {
      setMengirim(false);
    }
  }

  return (
    <Button size="sm" variant="outline" className={cn("shrink-0", kecil ? "h-6 px-2 text-[11px]" : "h-7")} disabled={mengirim} onClick={tiba}>
      <Flag className={kecil ? "size-3" : "size-3.5"} />
      {mengirim ? "Mencatat…" : "Tiba"}
    </Button>
  );
}

export function RingkasTiba({ tiba, ringkas }: { tiba: PengirimanTiba; ringkas: boolean }) {
  const otomatis = tiba.sumber === "OTOMATIS";
  const keterangan = otomatis
    ? "Otomatis — armada sudah Cek Berangkat untuk pengiriman berikutnya"
    : `Manual oleh ${tiba.olehNama ?? "pengguna"}`;
  const isiTooltip = (
    <div className="space-y-0.5">
      <p className="font-medium">Tiba tanpa inspeksi kedatangan</p>
      <p>{keterangan}</p>
      <p className="opacity-80">
        Dicatat {formatDate(tiba.dicatatPada)} {formatTime(tiba.dicatatPada)}
      </p>
    </div>
  );

  if (ringkas) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={<div />}
          className="flex min-w-0 items-center gap-1.5 self-start whitespace-nowrap rounded-lg border bg-muted/30 p-2 text-xs"
        >
          <span
            aria-label="Tiba"
            className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"
          >
            <ArrowDownLeft className="size-3.5" />
          </span>
          <span className="inline-flex shrink-0 items-center rounded border border-foreground/15 bg-background px-1.5 py-0.5 text-[11px] font-semibold tabular-nums">
            {formatTime(tiba.jamTiba)}
          </span>
          <span className="truncate text-muted-foreground">
            Tiba · {otomatis ? "otomatis" : `manual · ${tiba.olehNama ?? "pengguna"}`}
          </span>
        </TooltipTrigger>
        <TooltipContent>{isiTooltip}</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <div className="flex flex-col gap-1 rounded-lg border bg-muted/30 p-3 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-medium">Tiba (tanpa Cek Datang)</span>
        <span className="font-semibold tabular-nums">{formatTime(tiba.jamTiba)}</span>
      </div>
      <p className="text-muted-foreground">
        {keterangan} · dicatat {formatDate(tiba.dicatatPada)} {formatTime(tiba.dicatatPada)}
      </p>
    </div>
  );
}
