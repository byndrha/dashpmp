"use client";

// Riwayat Titik mitra (log DashboardMitraTitikLog) + chip status titik.
// Dipakai dashboard Mitra (MitraFormDialog) dan Aplikasi Marketing (detail
// mitra); masing-masing memberi aksi pemuat sendiri (`muat`) dengan aturan
// aksesnya sendiri. Riwayat dimuat saat bagian ini dibuka, bukan saat
// dialog/halaman dipasang.
import { useState } from "react";
import { ChevronDown, ChevronRight, History, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { LABEL_STATUS_TITIK, LABEL_SUMBER_TITIK, type StatusTitik } from "@/lib/titik-mitra";
import type { ActionResult } from "@/lib/action-result";
import type { RiwayatTitikRow } from "@/lib/queries/mitra-titik-log";

const WARNA_STATUS_TITIK: Record<StatusTitik, string> = {
  terverifikasi: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  baru_dipindah: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  belum_terverifikasi: "border-border bg-muted text-muted-foreground",
  belum_ada: "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400",
};

/** Chip status titik utama mitra. */
export function ChipStatusTitik({ status, className }: { status: StatusTitik; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-[18px] shrink-0 items-center rounded-4xl border px-1.5 text-[10px] font-medium whitespace-nowrap",
        WARNA_STATUS_TITIK[status],
        className
      )}
      title="Status titik lokasi utama"
    >
      {LABEL_STATUS_TITIK[status]}
    </span>
  );
}

// Pada = UTC sungguhan (GETDATE server UTC) → tampilkan dalam WIB.
const formatWaktu = new Intl.DateTimeFormat("id-ID", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Jakarta",
});

function TautanPeta({ lat, lng }: { lat: number | null; lng: number | null }) {
  if (lat == null || lng == null) return <span className="text-muted-foreground">kosong</span>;
  return (
    <a
      href={`https://www.google.com/maps?q=${lat},${lng}`}
      target="_blank"
      rel="noopener noreferrer"
      className="tabular-nums text-primary hover:underline"
    >
      {lat.toFixed(5)}, {lng.toFixed(5)}
    </a>
  );
}

function teksJarak(r: RiwayatTitikRow): string {
  if (r.latLama == null || r.lngLama == null) return "Titik baru";
  if (r.latBaru == null || r.lngBaru == null) return "Titik dihapus";
  return r.jarakM != null ? `Pindah ${r.jarakM.toLocaleString("id-ID")} m` : "Pindah";
}

export function RiwayatTitikMitra({
  businessPartnerId,
  muat,
  className,
}: {
  businessPartnerId: string;
  muat: (businessPartnerId: string) => Promise<ActionResult<RiwayatTitikRow[]>>;
  className?: string;
}) {
  const [buka, setBuka] = useState(false);
  const [rows, setRows] = useState<RiwayatTitikRow[] | null>(null);
  const [memuat, setMemuat] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);

  async function toggle() {
    const berikut = !buka;
    setBuka(berikut);
    if (!berikut || rows !== null || memuat) return;
    setMemuat(true);
    setGalat(null);
    try {
      const r = await muat(businessPartnerId);
      if (r.success) setRows(r.data);
      else setGalat(r.error);
    } catch {
      setGalat("Gagal memuat riwayat titik.");
    } finally {
      setMemuat(false);
    }
  }

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <button
        type="button"
        onClick={toggle}
        className="inline-flex items-center gap-1.5 self-start rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={buka}
      >
        {buka ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        <History className="size-3.5" />
        Riwayat Titik
        {rows !== null && <span className="tabular-nums">({rows.length})</span>}
      </button>

      {buka &&
        (memuat ? (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Memuat riwayat...
          </p>
        ) : galat ? (
          <p className="text-xs text-destructive">{galat}</p>
        ) : rows && rows.length === 0 ? (
          <p className="text-xs text-muted-foreground">Belum ada perubahan titik tercatat.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border text-xs">
            {(rows ?? []).map((r) => (
              <li key={r.titikLogId} className="flex flex-col gap-0.5 px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                  <span className="font-medium">{LABEL_SUMBER_TITIK[r.sumber] ?? r.sumber}</span>
                  <span className="tabular-nums text-muted-foreground">{formatWaktu.format(new Date(r.pada))}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground">
                  <span>Oleh {r.olehNama ?? `akun #${r.olehAkunId}`}</span>
                  <span>{teksJarak(r)}</span>
                  {r.akurasiM != null && <span>GPS ±{r.akurasiM} m</span>}
                  <span>{r.lokasiPengirimanId == null ? "Lokasi utama" : `Lokasi tambahan #${r.lokasiPengirimanId}`}</span>
                  {r.jadwalDetailId != null && <span>Pengiriman (stop #{r.jadwalDetailId})</span>}
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <TautanPeta lat={r.latLama} lng={r.lngLama} />
                  <span className="text-muted-foreground">→</span>
                  <TautanPeta lat={r.latBaru} lng={r.lngBaru} />
                </div>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
