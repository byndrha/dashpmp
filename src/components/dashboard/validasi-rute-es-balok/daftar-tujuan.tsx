"use client";

// Daftar tujuan rit Es Balok (urutan rit): nomor, agen, qty, jam tiba dari
// analisis GPS, kejanggalan per tujuan, dan chip "Beda realisasi".

import { CheckCircle2, GripVertical, MapPinOff } from "lucide-react";
import type { ReactNode } from "react";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "@/lib/utils";
import type { AnalisisJejak } from "@/lib/analisis-jejak";
import type { PesananValidasi } from "@/lib/queries/validasi-rute-es-balok";
import { bedaRealisasi } from "@/lib/validasi-rute-es-balok/aturan";
import { MasalahTujuanBaris, type FokusPeta } from "./log-pergerakan";
import { NomorUrutan, type KeadaanUrutan } from "./urutan";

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

export interface UrutanDaftar {
  keadaan: KeadaanUrutan;
  // Geser & gembok hanya selama isi rit belum dikunci Selesai Muat.
  aktif: boolean;
  onGeser: (ids: string[]) => void;
  onKunci: (id: string) => void;
}

function BarisTujuan({
  p,
  i,
  pin,
  analisis,
  onFokus,
  aksi,
  urutan,
}: {
  p: PesananValidasi;
  i: number;
  pin: Record<string, { lat: number; lng: number }>;
  analisis: AnalisisJejak | null;
  onFokus: (f: FokusPeta) => void;
  aksi?: (p: PesananValidasi) => ReactNode;
  urutan?: UrutanDaftar;
}) {
  const geser = !!urutan?.aktif;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: p.id, disabled: !geser });
  const titik = p.agenId ? pin[p.agenId] : undefined;
  const kunci = Number(p.id);
  const tiba = analisis?.kunjungan.get(kunci) ?? null;
  const masalah = analisis?.masalahPerTujuan.get(kunci) ?? [];
  const beda = bedaRealisasi(p);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("rounded-lg border bg-card/60 px-2.5 py-2", isDragging && "relative z-10 opacity-70 shadow-lg")}
    >
      <div className="flex items-start gap-2">
        {geser && (
          <button
            type="button"
            {...attributes}
            {...listeners}
            aria-label={`Geser ${p.agen}`}
            className="mt-px shrink-0 cursor-grab touch-none text-muted-foreground active:cursor-grabbing"
          >
            <GripVertical className="size-4" />
          </button>
        )}
        <NomorUrutan
          nomor={i + 1}
          sebelum={urutan?.keadaan.sebelum.get(p.id) ?? null}
          terkunci={!!urutan?.keadaan.kunci.has(p.id)}
          tanpaUbah={!geser}
          onKunci={() => urutan?.onKunci(p.id)}
          tiba={!!tiba}
          fokus={() => titik && onFokus(titik)}
          disabledFokus={!titik}
        />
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
        </div>
        {aksi?.(p)}
      </div>
    </li>
  );
}

export function DaftarTujuanEsBalok({
  pesanan,
  pin,
  analisis,
  onFokus,
  aksi,
  urutan,
}: {
  pesanan: PesananValidasi[];
  pin: Record<string, { lat: number; lng: number }>;
  analisis: AnalisisJejak | null;
  onFokus: (f: FokusPeta) => void;
  // Slot tindakan per tujuan (menu keluarkan/pindah, samakan qty).
  aksi?: (p: PesananValidasi) => ReactNode;
  // Geser + gembok urutan; tanpa ini daftar baca-saja.
  urutan?: UrutanDaftar;
}) {
  const sensor = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  if (pesanan.length === 0) {
    return <p className="rounded-lg border border-dashed px-2.5 py-2 text-xs text-muted-foreground">Rit ini belum berisi pesanan.</p>;
  }
  const ids = pesanan.map((p) => p.id);

  function selesaiGeser(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return;
    const dari = ids.indexOf(String(e.active.id));
    const ke = ids.indexOf(String(e.over.id));
    if (dari < 0 || ke < 0) return;
    urutan?.onGeser(arrayMove(ids, dari, ke));
  }

  return (
    <DndContext sensors={sensor} collisionDetection={closestCenter} onDragEnd={selesaiGeser}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ol className="flex flex-col gap-1.5">
          {pesanan.map((p, i) => (
            <BarisTujuan key={p.id} p={p} i={i} pin={pin} analisis={analisis} onFokus={onFokus} aksi={aksi} urutan={urutan} />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}
