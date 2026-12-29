"use client";

import { useEffect, useState } from "react";
import {
  Snowflake,
  PackageCheck,
  Loader2,
} from "lucide-react";
import { getStokEsAction } from "@/app/mkesindo/pemasaran-app/actions";
import type { StokEsRingkasan } from "@/lib/queries/stok-es-ringkasan";

function fmt(n: number): string {
  return n.toLocaleString("id-ID");
}

function MiniBarChart({
  data,
}: {
  data: { produksi: number; terkirim: number; label: string }[];
}) {
  const maxVal = Math.max(...data.flatMap((d) => [d.produksi, d.terkirim]), 1);

  return (
    <div>
      <div className="flex items-end gap-[3px]" style={{ height: 48 }}>
        {data.map((d, i) => (
          <div key={i} className="flex flex-1 items-end gap-px" style={{ height: "100%" }}>
            <div
              className="flex-1 rounded-t-sm bg-primary/60"
              style={{ height: `${(d.produksi / maxVal) * 100}%`, minHeight: d.produksi > 0 ? 2 : 0 }}
            />
            <div
              className="flex-1 rounded-t-sm bg-emerald-500/70"
              style={{ height: `${(d.terkirim / maxVal) * 100}%`, minHeight: d.terkirim > 0 ? 2 : 0 }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-[3px]">
        {data.map((d, i) => (
          <span key={i} className="flex-1 text-center text-[9px] text-muted-foreground">
            {d.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function StokSparkline({ data }: { data: { tanggal: string; stok: number }[] }) {
  const vals = data.map((d) => d.stok);
  const max = Math.max(...vals, 1);
  const min = Math.min(...vals, 0);
  const range = max - min || 1;
  const h = 32;
  const w = 72;
  const step = w / Math.max(vals.length - 1, 1);
  const points = vals.map((v, i) => `${i * step},${h - ((v - min) / range) * h}`).join(" ");

  return (
    <div className="flex flex-col items-end">
      <svg width={w} height={h} className="overflow-visible">
        <polyline
          points={points}
          fill="none"
          stroke="currentColor"
          className="text-primary"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {vals.map((v, i) => (
          <circle
            key={i}
            cx={i * step}
            cy={h - ((v - min) / range) * h}
            r={2.5}
            className={i === vals.length - 1 ? "fill-primary" : "fill-muted-foreground/40"}
          />
        ))}
      </svg>
      <div className="mt-0.5 flex w-full justify-between">
        {data.map((d, i) => (
          <span key={i} className="text-[8px] tabular-nums text-muted-foreground">
            {d.tanggal.slice(8)}
          </span>
        ))}
      </div>
    </div>
  );
}

export function StokEsPanel({
  todayDOQty,
  todayNetSales,
}: {
  todayDOQty?: number;
  todayNetSales?: number;
}) {
  const [data, setData] = useState<StokEsRingkasan | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    getStokEsAction()
      .then(setData)
      .catch(() => setError(true));
  }, []);

  if (error) return null;
  if (!data) {
    return (
      <div className="flex justify-center py-3">
        <Loader2 className="size-4 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const isDeficit = data.alokasiSO > data.stokTotal;
  const gaugeWidth = data.alokasiSO > 0
    ? Math.min(Math.round((data.stokTotal / data.alokasiSO) * 100), 100)
    : 100;

  const trendData = data.tren7Hari.map((t) => ({
    produksi: t.produksi,
    terkirim: t.terkirim,
    label: t.tanggal.slice(8),
  }));

  const is5KG = (id: string) => id === "0111" || id === "0113";

  return (
    <section className="flex flex-col gap-2">
      {/* Stok Coldstorage */}
      <div className="rounded-xl border bg-card p-3">
        <div className="flex items-center gap-1.5 text-xs font-medium">
          <Snowflake className="size-3.5" />
          Stok Coldstorage
        </div>
        <div className="mt-1 flex items-end justify-between">
          <div>
            <span className="text-xl font-semibold tabular-nums">{fmt(data.stokTotal)}</span>
            <span className="ml-1.5 text-[11px] text-muted-foreground">kantong 10KG</span>
          </div>
          {data.trenStok3Hari.length > 0 && <StokSparkline data={data.trenStok3Hari} />}
        </div>
      </div>

      {/* Alokasi SO */}
      <div className="rounded-xl border bg-card p-3">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-medium">
            <PackageCheck className="size-3.5" />
            Alokasi SO
          </span>
          <span className="text-sm font-semibold tabular-nums text-destructive">{fmt(data.alokasiSO)}</span>
        </div>
        <p className="mt-0.5 text-[11px] text-muted-foreground">Belum terkirim dari SO 30 hari terakhir</p>

        <div className="mt-2 flex items-center gap-2">
          <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-muted">
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-destructive/60"
              style={{ width: "100%" }}
            />
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-primary"
              style={{ width: `${gaugeWidth}%` }}
            />
          </div>
          <span className={`text-xs font-medium tabular-nums ${isDeficit ? "text-destructive" : "text-primary"}`}>
            {data.pctAlokasi}%
          </span>
        </div>

        <div className="mt-1.5 flex gap-3">
          <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
            <span className="inline-block size-2 rounded-full bg-primary" />
            Stok
          </span>
          <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
            <span className="inline-block size-2 rounded-full bg-destructive/60" />
            Alokasi SO
          </span>
        </div>

        {data.alokasiPerItem.length > 0 && (
          <>
            <div className="my-2 h-px bg-border" />
            <div className="grid grid-cols-2 gap-x-4 gap-y-1">
              {data.alokasiPerItem.map((item) => (
                <div key={item.itemId} className="flex items-baseline justify-between">
                  <span className="text-[11px] text-muted-foreground">
                    {is5KG(item.itemId) ? "5KG" : "10KG"}{" "}
                    {item.nama.toLowerCase().includes("bonus") ? "Bonus" : "Jual"}
                  </span>
                  <span className="text-xs font-medium tabular-nums">
                    {fmt(item.sisa)}
                    {is5KG(item.itemId) && (
                      <span className="ml-1 text-[10px] text-muted-foreground">
                        ={fmt(Math.round(item.sisa * 0.5))}
                      </span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Produksi vs Pengiriman trend */}
      {trendData.length > 0 && (
        <div className="rounded-xl border bg-card p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium">Produksi vs Pengiriman</span>
            <span className="text-[10px] text-muted-foreground">7 hari terakhir</span>
          </div>
          <div className="mt-2">
            <MiniBarChart data={trendData} />
          </div>
          <div className="mt-2 flex gap-3">
            <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
              <span className="inline-block size-2 rounded-full bg-primary/60" />
              Produksi
            </span>
            <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
              <span className="inline-block size-2 rounded-full bg-emerald-500/70" />
              Terkirim
            </span>
          </div>
        </div>
      )}

      {/* Kantong Terkirim & Penjualan hari ini */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl border bg-card p-2.5 text-center">
          <p className="text-[11px] text-muted-foreground">Kantong terkirim</p>
          <p className="text-lg font-semibold tabular-nums text-primary">
            {fmt(todayDOQty ?? 0)}
          </p>
          <p className="text-[10px] text-muted-foreground">hari ini</p>
        </div>
        <div className="rounded-xl border bg-card p-2.5 text-center">
          <p className="text-[11px] text-muted-foreground">Penjualan</p>
          <p className="text-lg font-semibold tabular-nums">
            {formatRp(todayNetSales ?? 0)}
          </p>
          <p className="text-[10px] text-muted-foreground">hari ini</p>
        </div>
      </div>
    </section>
  );
}

function formatRp(n: number): string {
  if (n >= 1_000_000_000) return `Rp ${(n / 1_000_000_000).toFixed(1).replace(".", ",")}M`;
  if (n >= 1_000_000) return `Rp ${(n / 1_000_000).toFixed(1).replace(".", ",")}jt`;
  if (n >= 1_000) return `Rp ${(n / 1_000).toFixed(0).replace(".", ",")}rb`;
  return `Rp ${n.toLocaleString("id-ID")}`;
}
