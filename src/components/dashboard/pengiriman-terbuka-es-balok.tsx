"use client";

// Tab Pengiriman Terbuka Es Balok: pesanan pada tanggal Papan yang belum
// masuk DO (PMP_Penjadwalan) mana pun — dikelompokkan per wilayah, dengan
// pencarian. Tanggal mengikuti pilihan di tab Papan Pengiriman.

import { useMemo, useState } from "react";
import { CheckCircle2, MapPin, MapPinOff, Search } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { PapanEsBalok } from "@/lib/papan-pengiriman-es-balok-handlers";
import { balokSetara } from "@/lib/balok-setara";
import type { PesananBalok } from "@/lib/queries/pemesanan-es-balok";

const ribuan = (n: number) => n.toLocaleString("id-ID");

function labelTanggal(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function Qty({ p }: { p: PesananBalok }) {
  const k = p.realKecil - p.returKecil || p.pesanKecil;
  const b = p.realBesar - p.returBesar || p.pesanBesar;
  return (
    <span className="flex shrink-0 gap-2.5 tabular-nums text-muted-foreground">
      {k > 0 && <span>Kecil · {ribuan(k)}</span>}
      {b > 0 && <span>Besar · {ribuan(b)}</span>}
      {k <= 0 && b <= 0 && "—"}
    </span>
  );
}

export function PengirimanTerbukaEsBalok({ data }: { data: PapanEsBalok }) {
  const [cari, setCari] = useState("");
  const tersaring = useMemo(() => {
    const q = cari.trim().toLowerCase();
    return q
      ? data.belumTerjadwal.filter((p) => `${p.agen} ${p.wilayah ?? ""} ${p.noDokumen}`.toLowerCase().includes(q))
      : data.belumTerjadwal;
  }, [data, cari]);
  const perWilayah = useMemo(() => {
    const m = new Map<string, PesananBalok[]>();
    for (const p of tersaring) {
      const w = p.wilayah ?? "Wilayah tidak diketahui";
      m.set(w, [...(m.get(w) ?? []), p]);
    }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], "id"));
  }, [tersaring]);
  const adaPesanan = data.kendaraan.some((k) => k.rit.some((r) => r.pesanan.length > 0));
  // Belum dikirim → realisasi biasanya 0; pakai jumlah pesan.
  const totalSetara = data.belumTerjadwal.reduce(
    (n, p) => n + (balokSetara(p.realKecil - p.returKecil, p.realBesar - p.returBesar) || balokSetara(p.pesanKecil, p.pesanBesar)),
    0
  );

  return (
    <Card className="gap-0 overflow-visible pt-0">
      <div className="sticky top-(--tinggi-kepala-halaman,0px) z-30 rounded-t-xl border-b bg-card pt-4 pb-3">
        <CardHeader className="flex flex-col gap-2">
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <CardTitle className="font-display">Pengiriman Terbuka</CardTitle>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={cari} onChange={(e) => setCari(e.target.value)} placeholder="Cari mitra, wilayah, atau nomor" className="h-8 pl-8 text-xs" />
            </div>
          </div>
          <CardDescription className="tabular-nums">
            {labelTanggal(data.tanggal)} &middot; {ribuan(data.belumTerjadwal.length)} pesanan belum masuk DO &middot;{" "}
            {ribuan(totalSetara)} balok setara
          </CardDescription>
        </CardHeader>
      </div>
      <CardContent className="pt-3">
        {data.belumTerjadwal.length === 0 ? (
          adaPesanan ? (
            <p className="flex items-center justify-center gap-1.5 py-10 text-sm text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="size-4" /> Semua pesanan tanggal ini sudah dijadwalkan.
            </p>
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">Belum ada pesanan untuk tanggal ini.</p>
          )
        ) : tersaring.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">Tidak ada pesanan yang cocok.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {perWilayah.map(([wilayah, daftar]) => (
              <div key={wilayah} className="flex flex-col rounded-lg border">
                <div className="flex items-center gap-1.5 border-b px-3 py-2">
                  <MapPin className="size-3.5 text-muted-foreground" />
                  <span className="truncate text-xs font-semibold">{wilayah}</span>
                  <span className="ml-auto rounded-full bg-muted px-1.5 text-[10px] font-semibold tabular-nums">{daftar.length}</span>
                </div>
                <ul className="divide-y px-3">
                  {daftar.map((p) => (
                    <li key={p.id} className="flex items-start gap-2 py-1.5">
                      {p.agenId && data.pin[p.agenId] ? (
                        <MapPin className="mt-0.5 size-3.5 shrink-0 text-emerald-500" aria-label="Pin lokasi ada" />
                      ) : (
                        <MapPinOff className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60" aria-label="Pin lokasi belum dipasang" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2 text-xs">
                          <span className="truncate font-medium">{p.agen}</span>
                          <Qty p={p} />
                        </div>
                        <div className="truncate text-[11px] text-muted-foreground">
                          {p.noDokumen}
                          {p.catatan && ` · ${p.catatan}`}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
