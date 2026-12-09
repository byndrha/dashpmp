"use client";

// Catatan singkat opsional untuk satu Jadwal, di ujung kanan baris header
// Validasi Rute (setelah jarak tempuh; saat sudah Terbit setelah status
// Health Check). Murni informasi: tidak memengaruhi alur pengiriman.
// - Ada catatan → teks terpotong (lengkap di tooltip, dengan siapa & kapan)
//   + tombol ubah.
// - Belum ada → tombol "Catatan" saja.
// - Ekspor gambar (capturing) → hanya teks catatan, tanpa tombol; tidak
//   tampil apa pun bila kosong.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { NotebookPen, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { formatDate, formatTime } from "@/lib/format";
import type { JadwalCatatan } from "@/lib/queries/jadwal-catatan";

const MAKS = 300; // sama dengan CATATAN_JADWAL_MAKS (server memvalidasi ulang)

// Lewat route handler (/api/mkesindo/jadwal-catatan), BUKAN server action:
// server action satu halaman berjalan berurutan, sehingga catatan sempat
// mengantre >40 detik di belakang aksi lain dialog Validasi Rute.
async function panggil(init?: RequestInit, jadwalId?: number): Promise<JadwalCatatan | null> {
  const url = init ? "/api/mkesindo/jadwal-catatan" : `/api/mkesindo/jadwal-catatan?jadwalId=${jadwalId}`;
  const res = await fetch(url, init);
  const data = (await res.json().catch(() => null)) as JadwalCatatan | null | { error: string };
  if (!res.ok) throw new Error(data && "error" in data ? data.error : `HTTP ${res.status}`);
  return data as JadwalCatatan | null;
}

const kirimCatatan = (jadwalId: number, catatan: string) =>
  panggil({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jadwalId, catatan }) });

export function CatatanJadwal({ jadwalId, capturing }: { jadwalId: number; capturing: boolean }) {
  // Disimpan bersama kuncinya supaya catatan Jadwal lain tidak sempat tampil
  // saat dialog berpindah Jadwal.
  const [data, setData] = useState<{ jadwalId: number; catatan: JadwalCatatan | null } | null>(null);
  const [buka, setBuka] = useState(false);
  const [draf, setDraf] = useState("");
  const [menyimpan, setMenyimpan] = useState(false);

  useEffect(() => {
    let basi = false;
    // Satu kali coba ulang (koneksi DB kadang putus sesaat). Tetap gagal =
    // diperlakukan kosong: fitur opsional, jangan ganggu dialog.
    const muat = (sisaCoba: number): void => {
      panggil(undefined, jadwalId)
        .then((catatan) => {
          if (!basi) setData({ jadwalId, catatan });
        })
        .catch(() => {
          if (basi) return;
          if (sisaCoba > 0) setTimeout(() => !basi && muat(sisaCoba - 1), 1500);
          else setData({ jadwalId, catatan: null });
        });
    };
    muat(1);
    return () => {
      basi = true;
    };
  }, [jadwalId]);

  const catatan = data?.jadwalId === jadwalId ? data.catatan : null;
  const dimuat = data?.jadwalId === jadwalId;

  if (capturing) {
    return catatan ? (
      <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
        <NotebookPen className="size-4 shrink-0" />
        <span className="max-w-[28ch] truncate italic">{catatan.catatan}</span>
      </span>
    ) : null;
  }
  if (!dimuat) return null;

  // State biasa, bukan useTransition: status pending transisi ikut menunggu
  // render ulang dialog Validasi Rute yang berat, sehingga "Menyimpan…"
  // bertahan beberapa detik setelah catatan sebenarnya sudah tersimpan.
  async function simpan(teks: string) {
    if (menyimpan) return;
    setMenyimpan(true);
    try {
      const hasil = await kirimCatatan(jadwalId, teks);
      setData({ jadwalId, catatan: hasil });
      setBuka(false);
      toast.success(hasil ? "Catatan disimpan" : "Catatan dihapus");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan catatan");
    } finally {
      setMenyimpan(false);
    }
  }

  return (
    <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
      {catatan && (
        <Tooltip>
          <TooltipTrigger render={<span />} className="flex min-w-0 cursor-default items-center gap-1">
            <NotebookPen className="size-4 shrink-0" />
            <span className="max-w-[24ch] truncate text-foreground italic">{catatan.catatan}</span>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-xs">
            <p className="whitespace-pre-wrap">{catatan.catatan}</p>
            <p className="mt-1 opacity-70">
              {catatan.olehNama ?? "—"} · {formatTime(catatan.pada)} {formatDate(catatan.pada)}
            </p>
          </TooltipContent>
        </Tooltip>
      )}
      <Popover
        open={buka}
        onOpenChange={(o) => {
          if (o) setDraf(catatan?.catatan ?? "");
          setBuka(o);
        }}
      >
        <PopoverTrigger
          render={
            <Button
              size="sm"
              variant="ghost"
              className={cn("h-6 gap-1 px-1.5 text-xs font-normal", !catatan && "border border-dashed")}
              aria-label={catatan ? "Ubah catatan" : "Tambah catatan"}
            />
          }
        >
          {catatan ? (
            <Pencil className="size-3.5" />
          ) : (
            <>
              <NotebookPen className="size-3.5" />
              Catatan
            </>
          )}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80">
          <div className="flex flex-col gap-2">
            <div>
              <p className="text-sm font-medium">Catatan singkat</p>
              <p className="text-xs text-muted-foreground">Opsional — hanya informasi, tidak memengaruhi pengiriman.</p>
            </div>
            <Textarea
              value={draf}
              onChange={(e) => setDraf(e.target.value.slice(0, MAKS))}
              rows={3}
              placeholder="Mis. titip galon kosong ke pabrik, ban serep dibawa…"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) simpan(draf);
              }}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {draf.length}/{MAKS}
              </span>
              <div className="flex gap-1.5">
                {catatan && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={menyimpan}
                    onClick={() => simpan("")}
                  >
                    Hapus
                  </Button>
                )}
                <Button size="sm" disabled={menyimpan || draf.trim() === (catatan?.catatan ?? "")} onClick={() => simpan(draf)}>
                  {menyimpan ? "Menyimpan…" : "Simpan"}
                </Button>
              </div>
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </span>
  );
}
