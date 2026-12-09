"use client";

// Tombol "Optimasi Rute" di Validasi Rute (Draft, sebelum Mulai Muat), di
// kanan waktu keberangkatan:
// langsung menyusun ulang urutan tujuan dengan waktu tempuh total tercepat
// (/api/mkesindo/routing/optimasi) — tanpa popup. Tujuan yang dikunci lewat
// gembok di lingkaran nomor urut tetap di posisinya. Hasil (hemat berapa)
// tampil sebagai toast; kartu menampilkan chip #urutan-sebelumnya, dan
// tombolnya berganti menjadi "Reset Rute" yang memulihkan urutan sebelum
// optimasi (sengaja bukan kata "Batalkan" supaya tidak tertukar dengan
// "Batalkan Draft").
import { useState } from "react";
import { toast } from "sonner";
import { Route as IkonRute, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface TujuanOptimasi {
  id: number; // JadwalDetailID
  lat: number | null;
  lng: number | null;
}

interface HasilOptimasi {
  urutan: number[]; // indeks tujuan (urutan saat ini), urutan usulan
  sekarang: { menit: number; km: number };
  usulan: { menit: number; km: number };
}

const fmtKm = (v: number) => v.toLocaleString("id-ID", { maximumFractionDigits: 1 });

export function TombolOptimasiRute({
  tujuan,
  pabrik,
  kunci,
  onTerapkan,
  onKembalikan,
}: {
  tujuan: TujuanOptimasi[];
  pabrik: { latitude: number; longitude: number } | null;
  kunci: ReadonlySet<number>; // JadwalDetailID terkunci
  onTerapkan: (idUrut: number[]) => void;
  // Ada = urutan sebelum optimasi masih bisa dipulihkan.
  onKembalikan?: () => void;
}) {
  const [menghitung, setMenghitung] = useState(false);
  const tanpaTitik = tujuan.filter((t) => t.lat == null || t.lng == null).length;
  const bisa = pabrik != null && tujuan.length >= 2 && tanpaTitik === 0;

  async function optimalkan() {
    if (!pabrik || menghitung) return;
    setMenghitung(true);
    try {
      const res = await fetch("/api/mkesindo/routing/optimasi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pabrik: { lat: pabrik.latitude, lng: pabrik.longitude },
          tujuan: tujuan.map((t) => ({ lat: t.lat, lng: t.lng })),
          kunci: tujuan.flatMap((t, i) => (kunci.has(t.id) ? [i] : [])),
        }),
      });
      const d = (await res.json().catch(() => null)) as HasilOptimasi | { error: string } | null;
      if (!res.ok || !d || "error" in d) throw new Error(d && "error" in d ? d.error : `HTTP ${res.status}`);
      const hematMenit = d.sekarang.menit - d.usulan.menit;
      const berubah = d.urutan.some((idx, pos) => idx !== pos);
      if (!berubah || hematMenit <= 0) {
        toast.info("Urutan sekarang sudah yang tercepat.");
        return;
      }
      onTerapkan(d.urutan.map((idx) => tujuan[idx].id));
      const hematKm = Math.round((d.sekarang.km - d.usulan.km) * 10) / 10;
      toast.success(`Rute dioptimalkan — hemat ${hematMenit} menit`, {
        description: `${d.sekarang.menit} → ${d.usulan.menit} mnt · ${fmtKm(d.sekarang.km)} → ${fmtKm(d.usulan.km)} km${
          hematKm < 0 ? " (lewat jalan lebih cepat)" : ""
        }`,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menghitung rute optimal");
    } finally {
      setMenghitung(false);
    }
  }

  // Setelah dioptimasi, tombol ini berganti menjadi "Reset Rute" (pulihkan
  // urutan sebelum optimasi) — Optimasi Rute tidak tampil lagi sampai urutan
  // di-reset atau diubah manual.
  if (onKembalikan) {
    return (
      <Button
        size="sm"
        variant="outline"
        className="shrink-0 gap-1.5"
        title="Kembalikan urutan tujuan seperti sebelum Optimasi Rute"
        onClick={() => {
          onKembalikan();
          toast.info("Rute dikembalikan seperti sebelum optimasi.");
        }}
      >
        <Undo2 className="size-3.5" />
        Reset Rute
      </Button>
    );
  }
  return (
    <Button
      size="sm"
      variant="outline"
      className="shrink-0 gap-1.5"
      disabled={!bisa || menghitung}
      title={
        tanpaTitik > 0
          ? `${tanpaTitik} tujuan belum punya lokasi tersimpan`
          : "Susun urutan tujuan dengan waktu tempuh tercepat. Kunci tujuan lewat gembok di nomor urutnya."
      }
      onClick={optimalkan}
    >
      <IkonRute className="size-3.5" />
      {menghitung ? "Menghitung…" : "Optimasi Rute"}
    </Button>
  );
}
