"use client";

import { useEffect, useRef } from "react";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LangkahTerhubung } from "@/components/ui/langkah-terhubung";
import { LANGKAH_STOP } from "@/components/driver-app/langkah-stop";
import { ledakanPartikel } from "@/components/ui/ledakan-partikel";
import { formatDate, formatTime } from "@/lib/format";

export function BerhasilStep({ salesInvoiceId, onSelesai }: { salesInvoiceId: string | null; onSelesai: () => void }) {
  const now = new Date();
  const ikon = useRef<HTMLSpanElement>(null);
  // Satu ledakan partikel saat layar Berhasil muncul (setelah ikon meletup masuk).
  useEffect(() => {
    const t = window.setTimeout(() => ledakanPartikel(ikon.current), 180);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <LangkahTerhubung langkah={LANGKAH_STOP} aktif={LANGKAH_STOP.length} className="mb-4" />
      <span ref={ikon} className="motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:duration-300">
        <CheckCircle2 className="size-16 text-green-600" />
      </span>
      <h1 className="font-display text-xl font-semibold">Pengiriman Berhasil</h1>
      <p className="text-sm text-muted-foreground">
        {salesInvoiceId ? "Transaksi untuk lokasi ini telah selesai." : "Pengiriman telah dikonfirmasi tanpa penagihan."}
      </p>
      <div className="w-full rounded-lg border border-border p-3 text-left text-sm">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Waktu</span>
          <span>
            {formatDate(now)}, {formatTime(now)}
          </span>
        </div>
      </div>
      <Button className="w-full" onClick={onSelesai}>
        Selesai &amp; Kembali ke Tugas
      </Button>
    </div>
  );
}
