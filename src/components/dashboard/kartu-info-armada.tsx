"use client";

// Panel info melayang (bukan tooltip) di atas peta GPS Kendaraan — Es Kristal
// & Es Balok. Muncul saat satu kendaraan dipilih: siapa dia (plat, kode,
// driver), keadaan sekarang (bergerak/berhenti sejak kapan, kecepatan),
// lokasi, dan ringkasan jejak rentang yang dipilih.

import type { ReactNode } from "react";
import { Gauge, MapPin, PauseCircle, Route, Timer, User, X, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/lib/format";
import { DIAM_KMH, formatDurasi, ringkasGerak } from "@/lib/gps-providers/ringkasan-gerak";
import type { VehiclePositionRow, VehicleTrailPoint } from "@/lib/queries/armada-gps";

const LAMA_MS = 15 * 60_000;
const LABEL_PROVIDER: Record<string, string> = { solofleet: "SoloFleet", hino: "Hino Connect" };

const jamWib = (iso: string) =>
  new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
const ribuan = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 1 });

function Baris({ ikon: Ikon, label, children }: { ikon: typeof User; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <Ikon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <span className="w-16 shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 font-medium">{children}</span>
    </div>
  );
}

function Angka({ nilai, label }: { nilai: string; label: string }) {
  return (
    <div className="flex flex-col rounded-md bg-muted/60 px-2 py-1.5">
      <span className="text-sm font-semibold tabular-nums">{nilai}</span>
      <span className="text-[10px] text-muted-foreground">{label}</span>
    </div>
  );
}

export function KartuInfoArmada({
  v,
  jejak,
  jam,
  jejakSiap,
  sekarang,
  nama,
  tambahan,
  onTutup,
  className,
}: {
  v: VehiclePositionRow;
  jejak: VehicleTrailPoint[];
  jam: number;
  /** false = jejak rentang ini masih dimuat (ringkasan belum bisa dihitung). */
  jejakSiap: boolean;
  sekarang: number;
  /** Nama armada di dashboard (mis. "TRUK 52"), bila beda dari plat. */
  nama?: string | null;
  /** Baris tambahan di bawah identitas (mis. status operasional Es Kristal). */
  tambahan?: ReactNode;
  onTutup: () => void;
  className?: string;
}) {
  const r = v.rincian;
  const aktif = sekarang - Date.parse(v.recordedAt) <= LAMA_MS;
  const g = ringkasGerak(jejakSiap ? jejak : [], {
    latitude: v.latitude,
    longitude: v.longitude,
    recordedAt: v.recordedAt,
    speedKmh: v.speedKmh,
  });
  // Sebagian alat tidak menyambungkan sensor kunci kontak (lapor "mati"
  // padahal truk berjalan) — jangan tampilkan nilai yang jelas bertentangan.
  const mesin = r.mesin === false && (v.speedKmh ?? 0) > DIAM_KMH ? null : r.mesin;
  const lamaKeadaan = jejakSiap && g.sejak ? formatDurasi(sekarang - Date.parse(g.sejak)) : null;

  let judulKeadaan: string;
  let detailKeadaan: string | null;
  let warna: string;
  if (!aktif) {
    judulKeadaan = "Tidak mengirim posisi";
    detailKeadaan = `Ping terakhir ${formatRelativeTime(v.recordedAt, new Date(sekarang))} (${jamWib(v.recordedAt)})`;
    warna = "bg-muted text-muted-foreground";
  } else if (g.keadaan === "berhenti") {
    judulKeadaan = lamaKeadaan ? `Berhenti ${g.sejakLebihAwal ? "≥ " : ""}${lamaKeadaan}` : "Berhenti";
    detailKeadaan = !jejakSiap ? "Menghitung lama berhenti…" : g.sejak ? `sejak ${jamWib(g.sejak)}${mesin != null ? ` · mesin ${mesin ? "menyala" : "mati"}` : ""}` : null;
    warna = "bg-amber-500/15 text-amber-700 dark:text-amber-300";
  } else {
    judulKeadaan = `Bergerak ${Math.round(v.speedKmh ?? 0)} km/j`;
    detailKeadaan = !jejakSiap ? "Menghitung lama perjalanan…" : lamaKeadaan ? `${g.sejakLebihAwal ? "≥ " : ""}${lamaKeadaan} tanpa berhenti, sejak ${jamWib(g.sejak!)}` : null;
    warna = "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  }

  return (
    <div
      className={cn(
        "pointer-events-auto absolute z-[1000] w-72 overflow-hidden rounded-lg border bg-background/95 text-xs shadow-lg backdrop-blur",
        className
      )}
      // Klik/scroll di panel tidak menggeser peta di bawahnya.
      onWheel={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-start justify-between gap-2 border-b px-3 py-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{nama ?? v.plateRaw}</div>
          <div className="truncate text-[11px] text-muted-foreground">
            {[nama ? v.plateRaw : null, r.kode, LABEL_PROVIDER[v.provider] ?? v.provider].filter(Boolean).join(" · ")}
          </div>
        </div>
        <button
          type="button"
          onClick={onTutup}
          className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label="Tutup info kendaraan"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="flex flex-col gap-2.5 px-3 py-2.5">
        <div className={cn("flex items-start gap-2 rounded-md px-2.5 py-2", warna)}>
          {aktif && g.keadaan === "bergerak" ? (
            <Gauge className="mt-0.5 size-4 shrink-0" />
          ) : (
            <PauseCircle className="mt-0.5 size-4 shrink-0" />
          )}
          <div className="min-w-0">
            <div className="text-sm font-semibold">{judulKeadaan}</div>
            {detailKeadaan && <div className="opacity-80">{detailKeadaan}</div>}
          </div>
        </div>

        {tambahan}

        <div className="flex flex-col gap-1.5">
          <Baris ikon={User} label="Driver">
            {r.driver ?? <span className="font-normal text-muted-foreground">Tidak tercatat di GPS</span>}
          </Baris>
          {r.lokasi && (
            <Baris ikon={MapPin} label="Lokasi">
              {r.lokasi}
            </Baris>
          )}
          <Baris ikon={Timer} label="Update">
            {formatRelativeTime(v.recordedAt, new Date(sekarang))} ({jamWib(v.recordedAt)})
          </Baris>
          {(mesin != null || r.teganganV != null) && (
            <Baris ikon={Zap} label="Mesin">
              {mesin == null ? "—" : mesin ? "Menyala" : "Mati"}
              {r.teganganV != null && <span className="font-normal text-muted-foreground"> · aki {ribuan(r.teganganV)} V</span>}
            </Baris>
          )}
        </div>

        <div>
          <div className="mb-1 flex items-center gap-1 text-[11px] text-muted-foreground">
            <Route className="size-3" />
            {jam} jam terakhir
            {!jejakSiap ? <span>· memuat jejak…</span> : jejak.length < 2 && <span>· tidak ada jejak</span>}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <Angka nilai={jejakSiap ? `${ribuan(g.jarakKm)} km` : "…"} label="Jarak" />
            <Angka nilai={jejakSiap && g.kecepatanMaksKmh != null ? `${Math.round(g.kecepatanMaksKmh)} km/j` : "…"} label="Maks" />
            <Angka nilai={jejakSiap ? `${g.jumlahBerhenti}×` : "…"} label="Berhenti ≥5 mnt" />
            <Angka nilai={jejakSiap ? formatDurasi(g.menitBergerak * 60_000) : "…"} label="Waktu jalan" />
            <Angka nilai={r.kmHariIni != null ? `${ribuan(r.kmHariIni)} km` : "—"} label="Km hari ini" />
            <Angka nilai={r.odometerKm != null ? ribuan(r.odometerKm) : "—"} label="Odometer" />
          </div>
        </div>
      </div>
    </div>
  );
}
