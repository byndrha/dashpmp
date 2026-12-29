"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Check, X, RotateCcw, Clock, ChevronDown, ChevronUp, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { konfirmasi } from "@/components/konfirmasi";
import { LABEL_SUMBER_TITIK, jarakMeter } from "@/lib/titik-mitra";
import { formatJarakM } from "@/lib/klasifikasi-berhenti";
import type { PengajuanTitikRow } from "@/lib/queries/mitra-titik-pengajuan";
import {
  getPengajuanMitraAction,
  setujuiPengajuanAction,
  tolakPengajuanAction,
  kembalikanPengajuanAction,
} from "@/app/mkesindo/(dashboard)/mitra/actions";

function formatWaktuWib(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function formatKoordinat(lat: number, lng: number): string {
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

const BADGE_STATUS = {
  MENUNGGU: { label: "Menunggu", variant: "outline" as const, className: "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400" },
  DISETUJUI: { label: "Disetujui", variant: "outline" as const, className: "border-green-500/50 bg-green-500/10 text-green-700 dark:text-green-400" },
  DITOLAK: { label: "Ditolak", variant: "outline" as const, className: "border-red-500/50 bg-red-500/10 text-red-700 dark:text-red-400" },
} as const;

function BarisKoordinat({ label, lat, lng }: { label: string; lat: number | null; lng: number | null }) {
  if (lat == null || lng == null) return <span className="text-muted-foreground">{label}: —</span>;
  return (
    <span>
      {label}: <span className="font-mono tabular-nums">{formatKoordinat(lat, lng)}</span>
    </span>
  );
}

function JarakDanPeta({ row }: { row: PengajuanTitikRow }) {
  const lama = row.latLama != null && row.lngLama != null ? { lat: row.latLama, lng: row.lngLama } : null;
  const url = lama
    ? `https://www.google.com/maps/dir/${lama.lat},${lama.lng}/${row.latBaru},${row.lngBaru}`
    : `https://www.google.com/maps/search/?api=1&query=${row.latBaru},${row.lngBaru}`;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
      <span className="text-muted-foreground">
        {lama ? (
          <>
            Jarak: <span className="font-medium tabular-nums text-foreground">{formatJarakM(jarakMeter(lama, { lat: row.latBaru, lng: row.lngBaru }))}</span>
          </>
        ) : (
          "Belum ada titik sebelumnya"
        )}
      </span>
      <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline underline-offset-2">
        <ExternalLink className="size-3" aria-hidden />
        Lihat di Google Maps
      </a>
    </div>
  );
}

function PengajuanRow({
  row,
  canApprove,
  onSelesai,
}: {
  row: PengajuanTitikRow;
  canApprove: boolean;
  onSelesai: (titikBerubah: boolean) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [showTolak, setShowTolak] = useState(false);
  const [catatan, setCatatan] = useState("");

  const bs = BADGE_STATUS[row.status];
  const bisaKembalikan = row.status === "DISETUJUI" && row.latLama != null;

  function handleSetujui() {
    startTransition(async () => {
      const r = await setujuiPengajuanAction(row.pengajuanId);
      if (!r.success) { toast.error(r.error); return; }
      toast.success("Pengajuan disetujui.");
      onSelesai(true);
    });
  }

  function handleTolak() {
    startTransition(async () => {
      const r = await tolakPengajuanAction(row.pengajuanId, catatan.trim() || undefined);
      if (!r.success) { toast.error(r.error); return; }
      toast.success("Pengajuan ditolak.");
      setShowTolak(false);
      onSelesai(false);
    });
  }

  async function handleKembalikan() {
    if (!(await konfirmasi("Kembalikan titik ke posisi sebelum pengajuan ini disetujui?"))) return;
    startTransition(async () => {
      const r = await kembalikanPengajuanAction(row.pengajuanId);
      if (!r.success) { toast.error(r.error); return; }
      toast.success("Titik dikembalikan.");
      onSelesai(true);
    });
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={bs.variant} className={`h-5 px-1.5 text-[10px] ${bs.className}`}>
          {bs.label}
        </Badge>
        <span className="text-muted-foreground">{formatWaktuWib(row.dibuatPada)}</span>
        <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
          {LABEL_SUMBER_TITIK[row.sumber] ?? row.sumber}
        </Badge>
      </div>

      <div className="flex flex-col gap-0.5">
        <span className="font-medium">{row.olehNama ?? `Akun #${row.olehAkunId}`}</span>
        <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-muted-foreground">
          <BarisKoordinat label="Lama" lat={row.latLama} lng={row.lngLama} />
          <span>→</span>
          <BarisKoordinat label="Baru" lat={row.latBaru} lng={row.lngBaru} />
        </div>
        {row.status === "MENUNGGU" && <JarakDanPeta row={row} />}
        {row.akurasiM != null && (
          <span className="text-muted-foreground">Akurasi GPS: {row.akurasiM} m</span>
        )}
      </div>

      {row.status !== "MENUNGGU" && row.diputuskanNama && (
        <span className="text-muted-foreground">
          Oleh {row.diputuskanNama}{row.diputuskanPada ? ` — ${formatWaktuWib(row.diputuskanPada)}` : ""}
        </span>
      )}

      {row.catatan && (
        <p className="rounded bg-muted/50 px-2 py-1 text-muted-foreground italic">{row.catatan}</p>
      )}

      {canApprove && row.status === "MENUNGGU" && (
        <div className="flex flex-col gap-2 pt-1">
          <div className="flex gap-2">
            <Button size="sm" className="h-7 bg-green-600 text-white hover:bg-green-700" disabled={pending} onClick={handleSetujui}>
              <Check className="size-3.5" />
              Setujui
            </Button>
            <Button size="sm" variant="destructive" className="h-7" disabled={pending} onClick={() => setShowTolak((v) => !v)}>
              <X className="size-3.5" />
              Tolak
            </Button>
          </div>
          {showTolak && (
            <div className="flex flex-col gap-1.5">
              <Textarea
                placeholder="Catatan penolakan (opsional)"
                value={catatan}
                onChange={(e) => setCatatan(e.target.value)}
                rows={2}
                className="text-xs"
              />
              <Button size="sm" variant="destructive" className="h-7 self-start" disabled={pending} onClick={handleTolak}>
                Konfirmasi Tolak
              </Button>
            </div>
          )}
        </div>
      )}

      {canApprove && bisaKembalikan && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 self-start border-amber-500/50 text-amber-700 hover:bg-amber-500/10 dark:text-amber-400"
          disabled={pending}
          onClick={handleKembalikan}
        >
          <RotateCcw className="size-3.5" />
          Kembalikan
        </Button>
      )}
    </div>
  );
}

export function MitraPengajuanTitik({
  businessPartnerId,
  canApprove,
  onBerubah,
}: {
  businessPartnerId: string;
  canApprove: boolean;
  onBerubah?: () => void;
}) {
  const [rows, setRows] = useState<PengajuanTitikRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [terbuka, setTerbuka] = useState(false);

  function muat() {
    getPengajuanMitraAction(businessPartnerId).then((r) => {
      if (!r.success) { setError(r.error); return; }
      setError(null);
      setRows(r.data);
    });
  }

  useEffect(() => { muat(); }, [businessPartnerId]); // eslint-disable-line react-hooks/exhaustive-deps

  const jumlahMenunggu = rows?.filter((r) => r.status === "MENUNGGU").length ?? 0;

  if (error) return <p className="text-xs text-destructive">{error}</p>;
  if (rows === null) return <Skeleton className="h-10 w-full" />;
  if (rows.length === 0) return <p className="text-xs text-muted-foreground">Belum ada pengajuan perubahan titik.</p>;

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className="flex items-center gap-2 text-left text-xs font-medium"
        onClick={() => setTerbuka((v) => !v)}
      >
        <Clock className="size-3.5 text-muted-foreground" />
        Pengajuan Titik
        {jumlahMenunggu > 0 && (
          <Badge variant="outline" className="h-5 px-1.5 text-[10px] border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400">
            {jumlahMenunggu} menunggu
          </Badge>
        )}
        <span className="text-muted-foreground">({rows.length})</span>
        {terbuka ? <ChevronUp className="size-3.5 text-muted-foreground" /> : <ChevronDown className="size-3.5 text-muted-foreground" />}
      </button>
      {terbuka && (
        <div className="flex flex-col gap-2">
          {rows.map((r) => (
            <PengajuanRow key={r.pengajuanId} row={r} canApprove={canApprove} onSelesai={(titikBerubah) => { muat(); if (titikBerubah) onBerubah?.(); }} />
          ))}
        </div>
      )}
    </div>
  );
}
