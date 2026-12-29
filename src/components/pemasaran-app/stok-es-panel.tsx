"use client";

import { useEffect, useState } from "react";
import { Snowflake, PackageCheck, PackageMinus, Loader2 } from "lucide-react";
import { getStokEsAction } from "@/app/mkesindo/pemasaran-app/actions";
import type { StokEsRingkasan } from "@/lib/queries/stok-es-ringkasan";

function formatQty(n: number): string {
  return n.toLocaleString("id-ID");
}

export function StokEsPanel() {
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

  const pct = data.stokTotal > 0 ? Math.round((data.sisaNonAlokasi / data.stokTotal) * 100) : 0;

  return (
    <section className="px-4 pb-3">
      <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
        <Snowflake className="size-4" />
        Stok Es
      </h2>
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl border bg-card p-2.5">
          <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
            <Snowflake className="size-3" />
            Coldstorage
          </div>
          <p className="mt-0.5 text-base font-semibold tabular-nums">{formatQty(data.stokTotal)}</p>
          <p className="text-[10px] text-muted-foreground">kantong 10KG</p>
        </div>
        <div className="rounded-xl border bg-card p-2.5">
          <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
            <PackageCheck className="size-3" />
            Alokasi SO
          </div>
          <p className="mt-0.5 text-base font-semibold tabular-nums text-warning">{formatQty(data.alokasiSO)}</p>
          <p className="text-[10px] text-muted-foreground">belum terkirim</p>
        </div>
        <div className="rounded-xl border bg-card p-2.5">
          <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
            <PackageMinus className="size-3" />
            Tersedia
          </div>
          <p className="mt-0.5 text-base font-semibold tabular-nums text-primary">{formatQty(data.sisaNonAlokasi)}</p>
          <p className="text-[10px] text-muted-foreground">{pct}% dari stok</p>
        </div>
      </div>
    </section>
  );
}
