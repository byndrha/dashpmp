"use client";

// Daftar tujuan rit Es Balok (urutan rit): nomor, agen, qty, jam tiba dari
// analisis GPS, kejanggalan per tujuan, dan chip "Beda realisasi".

import { CheckCircle2, MapPinOff } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { AnalisisJejak } from "@/lib/analisis-jejak";
import type { PesananValidasi } from "@/lib/queries/validasi-rute-es-balok";
import { bedaRealisasi } from "@/lib/validasi-rute-es-balok/aturan";
import { MasalahTujuanBaris, type FokusPeta } from "./log-pergerakan";

const ribuan = (n: number) => n.toLocaleString("id-ID");
const jamWib = (isoStr: string) =>
  new Date(isoStr).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

function Qty({ p }: { p: PesananValidasi }) {
  const k = p.kecilRealisasi ?? 0;
  const b = p.besarRealisasi ?? 0;
  return (
    <span className="flex shrink-0 gap-2.5 tabular-nums text-muted-foreground">
      <span>Kecil · {ribuan(k)}</span>
      <span>Besar · {ribuan(b)}</span>
    </span>
  );
}

export function DaftarTujuanEsBalok({
  pesanan,
  pin,
  analisis,
  onFokus,
  aksi,
}: {
  pesanan: PesananValidasi[];
  pin: Record<string, { lat: number; lng: number }>;
  analisis: AnalisisJejak | null;
  onFokus: (f: FokusPeta) => void;
  // Slot tindakan per tujuan (keluarkan/pindah/samakan qty — Task 8).
  aksi?: (p: PesananValidasi) => ReactNode;
}) {
  if (pesanan.length === 0) {
    return <p className="rounded-lg border border-dashed px-2.5 py-2 text-xs text-muted-foreground">Rit ini belum berisi pesanan.</p>;
  }
  return (
    <ol className="flex flex-col gap-1.5">
      {pesanan.map((p, i) => {
        const titik = p.agenId ? pin[p.agenId] : undefined;
        const kunci = Number(p.id);
        const tiba = analisis?.kunjungan.get(kunci) ?? null;
        const masalah = analisis?.masalahPerTujuan.get(kunci) ?? [];
        const beda = bedaRealisasi(p);
        return (
          <li key={p.id} className="rounded-lg border bg-card/60 px-2.5 py-2">
            <div className="flex items-start gap-2">
              <button
                type="button"
                disabled={!titik}
                onClick={() => titik && onFokus(titik)}
                title={titik ? "Tampilkan di peta" : undefined}
                className={cn(
                  "mt-px flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white",
                  tiba ? "bg-emerald-600" : "bg-slate-500"
                )}
              >
                {i + 1}
              </button>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="truncate text-sm font-medium">{p.agen}</span>
                  {p.wilayah && <span className="text-[11px] text-muted-foreground">{p.wilayah}</span>}
                  {beda && !p.alasan && (
                    <span
                      className="rounded-full bg-amber-500/15 px-1.5 py-px text-[10px] font-semibold text-amber-700 dark:text-amber-400"
                      title={`Pesanan Kecil ${ribuan(p.kecilPesanan ?? 0)} · Besar ${ribuan(p.besarPesanan ?? 0)}`}
                    >
                      Beda realisasi
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 text-xs">
                  <Qty p={p} />
                  {!titik ? (
                    <span className="flex items-center gap-1 text-muted-foreground">
                      <MapPinOff className="size-3" />
                      pin lokasi belum dipasang
                    </span>
                  ) : tiba ? (
                    <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="size-3" />
                      Tiba {jamWib(tiba)}
                    </span>
                  ) : analisis ? (
                    <span className="text-muted-foreground">belum terdeteksi tiba</span>
                  ) : null}
                </div>
                {masalah.length > 0 && (
                  <div className="mt-1 flex flex-col gap-1">
                    {masalah.map((m, j) => (
                      <MasalahTujuanBaris key={`${m.jenis}-${j}`} m={m} onFokus={onFokus} />
                    ))}
                  </div>
                )}
                {aksi?.(p)}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
