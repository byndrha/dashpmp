"use client";

// Daftar tujuan rit Es Balok (urutan rit): nomor, agen, qty, jam tiba dari
// analisis GPS, kejanggalan per tujuan, dan chip "Beda realisasi".

import { CheckCircle2, ChevronDown, GripVertical, MapPinOff } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Melebar } from "@/components/ui/melebar";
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
  animasiUrut,
}: {
  p: PesananValidasi;
  i: number;
  // false selama/sesaat setelah geser manual: dnd-kit sudah memindahkan baris.
  animasiUrut: boolean;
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
  const [buka, setBuka] = useState(false);
  return (
    // layout="position": baris lain meluncur ke tempat barunya saat urutan
    // berubah (Optimalkan, urungkan) atau saat baris di atasnya melebar.
    <motion.li
      ref={setNodeRef}
      layout={animasiUrut ? "position" : false}
      transition={{ type: "spring", stiffness: 500, damping: 40, mass: 0.8 }}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "rounded-lg border bg-card/60 px-2.5 py-2 transition-[box-shadow,scale,background-color] duration-150",
        // Diangkat: sedikit membesar, bayangan, cincin warna utama.
        isDragging && "relative z-10 scale-[1.02] bg-card shadow-xl ring-2 ring-primary/40"
      )}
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
            <button
              type="button"
              onClick={() => setBuka((b) => !b)}
              aria-expanded={buka}
              className="group/buka flex min-w-0 items-center gap-1 text-left"
            >
              <span className="truncate text-sm font-medium group-hover/buka:underline">{p.agen}</span>
              <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-200", buka && "rotate-180")} />
            </button>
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
          <Melebar buka={buka} className="mt-1.5 grid grid-cols-[auto_1fr_1fr] gap-x-3 gap-y-0.5 rounded-md bg-muted/50 px-2 py-1.5 text-[11px] tabular-nums">
            <span />
            <span className="font-medium text-muted-foreground">Kecil</span>
            <span className="font-medium text-muted-foreground">Besar</span>
            <span className="text-muted-foreground">Pesanan</span>
            <span>{ribuan(p.kecilPesanan ?? 0)}</span>
            <span>{ribuan(p.besarPesanan ?? 0)}</span>
            <span className="text-muted-foreground">Realisasi</span>
            <span>{ribuan(p.kecilRealisasi ?? 0)}</span>
            <span>{ribuan(p.besarRealisasi ?? 0)}</span>
            {(p.kecilRetur > 0 || p.besarRetur > 0) && (
              <>
                <span className="text-muted-foreground">Retur</span>
                <span>{ribuan(p.kecilRetur)}</span>
                <span>{ribuan(p.besarRetur)}</span>
              </>
            )}
            <span className="col-span-3 mt-0.5 text-muted-foreground">
              {p.noDokumen}
              {p.catatan ? ` · ${p.catatan}` : ""}
              {p.alasan ? ` · Alasan: ${p.alasan.kategori}${p.alasan.teks ? ` — ${p.alasan.teks}` : ""}` : ""}
            </span>
          </Melebar>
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
    </motion.li>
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
  const sensor = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const kunciUrut = pesanan.map((p) => p.id).join(",");
  const [geserManual, setGeserManual] = useState(false);
  // Setelah geser manual diterapkan (urutan berubah dan sudah dirender tanpa
  // animasi), animasi urut aktif lagi di frame berikutnya.
  useEffect(() => {
    const id = requestAnimationFrame(() => setGeserManual(false));
    return () => cancelAnimationFrame(id);
  }, [kunciUrut]);
  if (pesanan.length === 0) {
    return <p className="rounded-lg border border-dashed px-2.5 py-2 text-xs text-muted-foreground">Rit ini belum berisi pesanan.</p>;
  }
  const ids = pesanan.map((p) => p.id);

  function selesaiGeser(e: DragEndEvent) {
    const dari = ids.indexOf(String(e.active.id));
    const ke = e.over ? ids.indexOf(String(e.over.id)) : -1;
    if (dari < 0 || ke < 0 || dari === ke) {
      setGeserManual(false);
      return;
    }
    urutan?.onGeser(arrayMove(ids, dari, ke));
  }

  return (
    <DndContext
      sensors={sensor}
      collisionDetection={closestCenter}
      onDragStart={() => setGeserManual(true)}
      onDragEnd={selesaiGeser}
      onDragCancel={() => setGeserManual(false)}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ol className="flex flex-col gap-1.5">
          {pesanan.map((p, i) => (
            <BarisTujuan key={p.id} p={p} i={i} pin={pin} analisis={analisis} onFokus={onFokus} aksi={aksi} urutan={urutan} animasiUrut={!geserManual} />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}
