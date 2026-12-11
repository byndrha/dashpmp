"use client";

// Panel info melayang (bukan tooltip) di atas peta GPS Kendaraan — Es Kristal
// & Es Balok. Muncul saat satu kendaraan dipilih: siapa dia (plat, kode,
// driver), keadaan sekarang (bergerak/berhenti sejak kapan, kecepatan),
// lokasi, dan ringkasan jejak rentang yang dipilih.

import type { ReactNode } from "react";
import { MapPin, Route, Timer, User, X, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/lib/format";
import { DIAM_KMH, formatDurasi, ringkasGerak } from "@/lib/gps-providers/ringkasan-gerak";
import type { VehiclePositionRow, VehicleTrailPoint } from "@/lib/queries/armada-gps";

const LAMA_MS = 15 * 60_000;
const LABEL_PROVIDER: Record<string, string> = { solofleet: "SoloFleet", hino: "Hino Connect" };

const jamWib = (iso: string) =>
  new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
const ribuan = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 1 });

// Skala tulisan panel: 14 px judul, 12 px isi, 11 px keterangan.
function Baris({ ikon: Ikon, label, children }: { ikon: typeof User; label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 leading-5">
      <Ikon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="w-14 shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 truncate font-medium">{children}</span>
    </div>
  );
}

function Angka({ nilai, label, judul }: { nilai: string; label: string; judul?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 bg-background px-2.5 py-1.5" title={judul}>
      <span className="truncate text-xs font-semibold leading-4 tabular-nums">{nilai}</span>
      <span className="truncate text-[11px] leading-4 text-muted-foreground">{label}</span>
    </div>
  );
}

// "2j 40m" — versi ringkas formatDurasi untuk kotak angka yang sempit.
function durasiRingkas(menit: number): string {
  if (menit < 60) return `${menit}m`;
  const j = Math.floor(menit / 60);
  return j < 24 ? `${j}j ${String(menit % 60).padStart(2, "0")}m` : `${Math.floor(j / 24)}h ${j % 24}j`;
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

  // Angka utama kiri: lama keadaan sekarang; kanan: kecepatan.
  let pil: { label: string; kelas: string; titik: string };
  let lama: string;
  let keteranganLama: string;
  if (!aktif) {
    pil = { label: "Tidak mengirim", kelas: "bg-muted text-muted-foreground", titik: "bg-muted-foreground" };
    lama = formatDurasi(sekarang - Date.parse(v.recordedAt));
    keteranganLama = `tanpa sinyal sejak ${jamWib(v.recordedAt)}`;
  } else if (g.keadaan === "berhenti") {
    pil = { label: "Berhenti", kelas: "bg-amber-500/15 text-amber-700 dark:text-amber-300", titik: "bg-amber-500" };
    lama = !jejakSiap ? "…" : lamaKeadaan ? `${g.sejakLebihAwal ? "≥ " : ""}${lamaKeadaan}` : "—";
    keteranganLama = !jejakSiap ? "menghitung lama berhenti" : g.sejak ? `berhenti sejak ${jamWib(g.sejak)}` : "lama berhenti";
  } else {
    pil = { label: "Bergerak", kelas: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", titik: "bg-emerald-500" };
    lama = !jejakSiap ? "…" : lamaKeadaan ? `${g.sejakLebihAwal ? "≥ " : ""}${lamaKeadaan}` : "—";
    keteranganLama = !jejakSiap ? "menghitung lama jalan" : g.sejak ? `jalan tanpa henti sejak ${jamWib(g.sejak)}` : "lama jalan";
  }

  return (
    <div
      className={cn(
        "pointer-events-auto absolute z-[1000] w-[19rem] overflow-hidden rounded-xl border bg-background/95 text-xs shadow-xl backdrop-blur",
        className
      )}
      // Klik/scroll di panel tidak menggeser peta di bawahnya.
      onWheel={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Kepala: identitas + status */}
      <div className="flex items-start gap-2 px-3.5 pt-3 pb-2.5">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold leading-5">{nama ?? v.plateRaw}</div>
          <div className="truncate text-[11px] leading-4 text-muted-foreground">
            {[nama ? v.plateRaw : null, r.kode, LABEL_PROVIDER[v.provider] ?? v.provider].filter(Boolean).join(" · ")}
          </div>
        </div>
        <span className={cn("mt-0.5 inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium leading-4", pil.kelas)}>
          <span className={cn("size-1.5 rounded-full", pil.titik)} />
          {pil.label}
        </span>
        <button
          type="button"
          onClick={onTutup}
          className="-mr-1 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label="Tutup info kendaraan"
        >
          <X className="size-4" />
        </button>
      </div>

      {/* Angka utama */}
      <div className="grid grid-cols-[1fr_auto] items-end gap-3 border-y bg-muted/40 px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="truncate text-lg font-semibold leading-6 tabular-nums">{lama}</div>
          <div className="truncate text-[11px] leading-4 text-muted-foreground">{keteranganLama}</div>
        </div>
        <div className="text-right">
          <div className="text-lg font-semibold leading-6 tabular-nums">
            {v.speedKmh != null ? Math.round(v.speedKmh) : "—"}
            <span className="ml-0.5 text-xs font-normal text-muted-foreground">km/j</span>
          </div>
          <div className="text-[11px] leading-4 text-muted-foreground">kecepatan</div>
        </div>
      </div>

      <div className="flex flex-col gap-3 px-3.5 py-3">
        {tambahan}

        <div className="flex flex-col gap-1">
          <Baris ikon={User} label="Driver">
            {r.driver ?? <span className="font-normal text-muted-foreground">Tidak tercatat di GPS</span>}
          </Baris>
          {r.lokasi && (
            <Baris ikon={MapPin} label="Lokasi">
              {r.lokasi}
            </Baris>
          )}
          <Baris ikon={Timer} label="Update">
            {formatRelativeTime(v.recordedAt, new Date(sekarang))}
            <span className="font-normal text-muted-foreground"> · {jamWib(v.recordedAt)}</span>
          </Baris>
          {(mesin != null || r.teganganV != null) && (
            <Baris ikon={Zap} label="Mesin">
              {mesin == null ? "—" : mesin ? "Menyala" : "Mati"}
              {r.teganganV != null && <span className="font-normal text-muted-foreground"> · aki {ribuan(r.teganganV)} V</span>}
            </Baris>
          )}
        </div>

        <div>
          <div className="mb-1.5 flex items-center gap-1 text-[11px] font-medium leading-4 text-muted-foreground">
            <Route className="size-3.5" />
            {jam} jam terakhir
            {!jejakSiap ? <span className="font-normal">· memuat jejak…</span> : jejak.length < 2 && <span className="font-normal">· tidak ada jejak</span>}
          </div>
          <div className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border bg-border">
            <Angka nilai={jejakSiap ? `${ribuan(g.jarakKm)} km` : "…"} label="Jarak" />
            <Angka nilai={jejakSiap && g.kecepatanMaksKmh != null ? `${Math.round(g.kecepatanMaksKmh)} km/j` : "…"} label="Maks" />
            <Angka nilai={jejakSiap ? `${g.jumlahBerhenti}×` : "…"} label="Berhenti" judul="Jumlah berhenti minimal 5 menit" />
            <Angka nilai={jejakSiap ? durasiRingkas(g.menitBergerak) : "…"} label="Waktu jalan" />
            <Angka nilai={r.kmHariIni != null ? `${ribuan(r.kmHariIni)} km` : "—"} label="Hari ini" judul="Km tempuh hari ini (dari GPS)" />
            <Angka nilai={r.odometerKm != null ? Math.round(r.odometerKm).toLocaleString("id-ID") : "—"} label="Odometer" judul="Odometer (km)" />
          </div>
        </div>
      </div>
    </div>
  );
}
