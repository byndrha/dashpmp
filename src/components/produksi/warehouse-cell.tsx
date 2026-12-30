"use client";

import { cn } from "@/lib/utils";
import { KAPASITAS_PALLET } from "@/lib/produksi-warehouse-constants";
import type { PalletPosisiRow } from "@/lib/queries/produksi-warehouse";

// Age is measured from TanggalLabel + JamPanen (when the ice actually
// entered cold storage), not TanggalProduksi (when the form was submitted
// — could be minutes or hours after the real harvest moment). Falls back to
// 00:00 if JamPanen is somehow null on an old row, so age is never NaN.
export function ageClass(tanggalLabel: Date | string | null, jamPanen: string | null): string {
  if (!tanggalLabel) return "bg-muted text-muted-foreground";
  const dateOnly = new Date(tanggalLabel).toISOString().slice(0, 10);
  const harvestedAt = new Date(`${dateOnly}T${jamPanen || "00:00"}:00`);
  // Threshold diubah ke jam (bukan hari) 2026-09-19 atas permintaan user:
  // merah >24 jam, kuning >12 jam, hijau <12 jam.
  const ageHours = (Date.now() - harvestedAt.getTime()) / 3600000;
  if (ageHours > 24) return "bg-red-600 text-white";
  if (ageHours > 12) return "bg-amber-500 text-white";
  return "bg-emerald-600 text-white";
}

export function WarehouseCell({
  kode,
  row,
  onClick,
  disabled = false,
  highlighted = false,
  varian = "10kg",
}: {
  kode: string;
  row: PalletPosisiRow | undefined;
  onClick?: (row: PalletPosisiRow | undefined) => void;
  // Mode ambil stok: kotak kosong dinonaktifkan sepenuhnya (mode ini murni
  // untuk mengambil, bukan menambah stok) -- lihat pallet-ambil-panel.tsx.
  disabled?: boolean;
  // Mode ambil stok: menandai pallet FIFO-terdepan hasil
  // getBatchAktifForAlokasiAction ("ambil di sini dulu").
  highlighted?: boolean;
  // "10kg" atau "5kg" (WarehouseGrup.varian) -- menentukan kapasitas sel.
  varian?: string;
}) {
  const terisi = (row?.JumlahBatchAktif ?? 0) > 0;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onClick?.(row)}
      className={cn(
        "relative flex size-[55px] shrink-0 flex-col items-center justify-center rounded-md text-xs font-semibold leading-tight",
        terisi ? ageClass(row!.TanggalLabelTertua, row!.JamPanenTertua) : "bg-muted text-muted-foreground",
        disabled && "opacity-40",
        highlighted && "ring-2 ring-offset-1 ring-sky-500"
      )}
    >
      {varian === "5kg" && <span className="absolute left-0.5 top-0.5 text-[8px] leading-none opacity-70">5K</span>}
      <span>{kode}</span>
      {terisi && (
        <span className="text-[9px] font-normal opacity-90">
          {row!.TotalSisaQty10KG}/{KAPASITAS_PALLET[varian]}
        </span>
      )}
      {(row?.JumlahBatchAktif ?? 0) > 1 && (
        <span className="absolute -right-1 -top-1 rounded-full bg-foreground px-1 text-[8px] font-bold text-background">
          ×{row!.JumlahBatchAktif}
        </span>
      )}
    </button>
  );
}
