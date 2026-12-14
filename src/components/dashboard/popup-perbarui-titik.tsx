"use client";

import { useMemo, useState } from "react";
import { Check, Loader2, MapPinned } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatJarakM } from "@/lib/klasifikasi-berhenti";
import { jarakMeter } from "@/lib/titik-mitra";

export interface PilihanTujuanTitik {
  id: number; // JadwalDetailID
  nomor: number;
  nama: string;
  lat: number | null;
  lng: number | null;
}

export interface PerbaruiTitikMitra {
  tujuan: PilihanTujuanTitik[];
  // true = tersimpan (pemanggil yang menampilkan toast & memuat ulang data).
  simpan: (jadwalDetailId: number, lat: number, lng: number) => Promise<boolean>;
}

// Isi popup "Dugaan lokasi drop": pilih tujuan mana yang sebenarnya dilayani
// di titik singgah ini, lalu jadikan titik tersebut titik mitranya. Urutan
// pilihan = jarak pin tujuan ke titik singgah (terdekat dulu); tujuan tanpa
// pin di akhir. Pilihan awal = tujuan dugaan analisis.
export function PilihMitraTitik({
  lat,
  lng,
  bawaanId,
  warna,
  perbarui,
}: {
  lat: number;
  lng: number;
  bawaanId: number;
  warna: string;
  perbarui: PerbaruiTitikMitra;
}) {
  const [pilih, setPilih] = useState(bawaanId);
  const [menyimpan, setMenyimpan] = useState(false);
  const [tersimpan, setTersimpan] = useState<number | null>(null);

  const daftar = useMemo(
    () =>
      perbarui.tujuan
        .map((t) => ({
          ...t,
          jarak: t.lat != null && t.lng != null ? jarakMeter({ lat, lng }, { lat: t.lat, lng: t.lng }) : null,
        }))
        .sort((a, b) => (a.jarak ?? Infinity) - (b.jarak ?? Infinity) || a.nomor - b.nomor),
    [perbarui.tujuan, lat, lng]
  );
  const terpilih = daftar.find((t) => t.id === pilih);

  if (tersimpan != null) {
    const t = daftar.find((d) => d.id === tersimpan);
    return (
      <div className="mt-2 flex items-start gap-1.5 rounded-md bg-emerald-500/10 px-2 py-1.5 text-[12px] text-emerald-700 dark:text-emerald-400">
        <Check className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>
          Titik mitra <strong>#{t?.nomor} {t?.nama}</strong> dipindah ke sini. Berlaku untuk pengiriman berikutnya.
        </span>
      </div>
    );
  }

  return (
    <div className="mt-2 border-t pt-2">
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Ini lokasi mitra</p>
      <div role="radiogroup" aria-label="Pilih mitra untuk titik ini" className="-mx-1 max-h-40 overflow-y-auto">
        {daftar.map((t) => {
          const aktif = t.id === pilih;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={aktif}
              disabled={menyimpan}
              onClick={() => setPilih(t.id)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                aktif && "bg-muted"
              )}
            >
              <span
                aria-hidden
                className="flex size-3.5 shrink-0 items-center justify-center rounded-full border-2"
                style={{ borderColor: aktif ? warna : "var(--border)" }}
              >
                {aktif && <span className="size-1.5 rounded-full" style={{ background: warna }} />}
              </span>
              <span className="w-6 shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">#{t.nomor}</span>
              <span className={cn("min-w-0 flex-1 truncate", aktif && "font-semibold")}>{t.nama}</span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                {t.jarak != null ? formatJarakM(t.jarak) : "tanpa pin"}
              </span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        disabled={menyimpan || !terpilih}
        onClick={async () => {
          if (!terpilih) return;
          setMenyimpan(true);
          const ok = await perbarui.simpan(terpilih.id, lat, lng);
          setMenyimpan(false);
          if (ok) setTersimpan(terpilih.id);
        }}
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[12px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        style={{ background: warna }}
      >
        {menyimpan ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <MapPinned className="size-3.5" aria-hidden />}
        <span className="truncate">
          {menyimpan ? "Menyimpan…" : `Jadikan titik #${terpilih?.nomor} ${terpilih?.nama ?? ""}`}
        </span>
      </button>
    </div>
  );
}
