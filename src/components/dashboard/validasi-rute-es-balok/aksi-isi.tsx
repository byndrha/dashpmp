"use client";

// Ubah isi rit: Keluarkan / Pindah (menu per tujuan) dan Tambah pesanan.
// Hanya dipakai selama isi belum dikunci Selesai Muat (bolehUbahIsi).

import { useEffect, useMemo, useState } from "react";
import { MoreHorizontal, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { konfirmasi } from "@/components/konfirmasi";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { ActionResult } from "@/lib/action-result";
import type { PesananValidasi, RitValidasi } from "@/lib/queries/validasi-rute-es-balok";
import type { Tulis } from "./tulis";

const ribuan = (n: number) => n.toLocaleString("id-ID");

export function MenuAksiPesanan({
  p,
  rit,
  sibuk,
  tulis,
  keluarkan,
  pindah,
}: {
  p: PesananValidasi;
  rit: RitValidasi;
  sibuk: boolean;
  tulis: Tulis;
  keluarkan: (ritId: string, versi: string, pemesananId: string) => Promise<ActionResult<unknown>>;
  pindah: (ritAsal: string, versiAsal: string, ritTujuan: string, pemesananId: string) => Promise<ActionResult<unknown>>;
}) {
  // Tujuan Pindah: rit lain hari ini yang belum Selesai Muat (isinya masih terbuka).
  const tujuan = rit.ritLainHariIni.filter((r) => r.id !== rit.id && !r.selesaiMuat);

  async function onKeluarkan() {
    const ok = await konfirmasi(`Keluarkan ${p.agen} dari rit ini? Pesanan kembali ke daftar belum terjadwal.`, { bahaya: true });
    if (ok) await tulis(() => keluarkan(rit.id, rit.versi, p.id), { sukses: `${p.agen} dikeluarkan dari rit`, uangJalan: true });
  }

  async function onPindah(ritTujuan: RitValidasi["ritLainHariIni"][number]) {
    const ok = await konfirmasi(`Pindahkan ${p.agen} ke Rit ${ritTujuan.nomor} (${ritTujuan.kendaraanNama})?`, { tombol: "Pindahkan" });
    if (ok) {
      await tulis(() => pindah(rit.id, rit.versi, ritTujuan.id, p.id), {
        sukses: `${p.agen} dipindah ke Rit ${ritTujuan.nomor}`,
        uangJalan: true,
      });
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-xs" disabled={sibuk} aria-label={`Aksi untuk ${p.agen}`} />}
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={tujuan.length === 0}>Pindah ke rit lain</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {tujuan.map((r) => (
              <DropdownMenuItem key={r.id} onClick={() => void onPindah(r)}>
                {`Rit ${r.nomor} · ${r.kendaraanNama}`}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem variant="destructive" onClick={() => void onKeluarkan()}>
          Keluarkan dari rit
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TambahPesanan({
  rit,
  sibuk,
  tulis,
  muat,
  tambah,
}: {
  rit: RitValidasi;
  sibuk: boolean;
  tulis: Tulis;
  muat: (ritId: string) => Promise<ActionResult<PesananValidasi[]>>;
  tambah: (ritId: string, versi: string, pemesananId: string) => Promise<ActionResult<unknown>>;
}) {
  const [buka, setBuka] = useState(false);
  const [cari, setCari] = useState("");
  const [daftar, setDaftar] = useState<{ ritId: string; r: ActionResult<PesananValidasi[]> } | null>(null);

  useEffect(() => {
    if (!buka) return;
    let batal = false;
    muat(rit.id)
      .catch((): ActionResult<PesananValidasi[]> => ({ success: false, error: "Gagal memuat pesanan — periksa koneksi." }))
      .then((r) => {
        if (!batal) setDaftar({ ritId: rit.id, r });
      });
    return () => {
      batal = true;
    };
  }, [buka, rit.id, muat]);

  const hasil = buka && daftar?.ritId === rit.id ? daftar.r : null;
  const tersaring = useMemo(() => {
    if (!hasil?.success) return [];
    const k = cari.trim().toLowerCase();
    return k ? hasil.data.filter((p) => p.agen.toLowerCase().includes(k)) : hasil.data;
  }, [hasil, cari]);

  function ubahBuka(o: boolean) {
    if (sibuk) return;
    setBuka(o);
    if (!o) {
      setCari("");
      setDaftar(null);
    }
  }

  return (
    <>
      <Button variant="outline" size="xs" disabled={sibuk} onClick={() => ubahBuka(true)}>
        <Plus />
        Tambah pesanan
      </Button>
      <Dialog open={buka} onOpenChange={ubahBuka}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Tambah pesanan ke rit</DialogTitle>
            <DialogDescription>Pesanan belum terjadwal pada tanggal rit ini.</DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={cari} onChange={(e) => setCari(e.target.value)} placeholder="Cari nama agen…" className="pl-7" aria-label="Cari agen" />
          </div>
          <div className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
            {!hasil ? (
              <>
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </>
            ) : !hasil.success ? (
              <p className="text-sm text-destructive">{hasil.error}</p>
            ) : tersaring.length === 0 ? (
              <p className="rounded-lg border border-dashed px-2.5 py-2 text-xs text-muted-foreground">
                {hasil.data.length === 0 ? "Tidak ada pesanan belum terjadwal." : "Tidak ada agen yang cocok."}
              </p>
            ) : (
              tersaring.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={sibuk}
                  onClick={async () => {
                    const ok = await tulis(() => tambah(rit.id, rit.versi, p.id), {
                      sukses: `${p.agen} ditambahkan ke rit`,
                      uangJalan: true,
                    });
                    if (ok) ubahBuka(false);
                  }}
                  className="flex flex-col gap-0.5 rounded-lg border bg-card/60 px-2.5 py-2 text-left hover:bg-muted disabled:opacity-50"
                >
                  <span className="text-sm font-medium">{p.agen}</span>
                  <span className="flex flex-wrap gap-x-3 text-xs tabular-nums text-muted-foreground">
                    <span className="font-mono">{p.noDokumen}</span>
                    {p.wilayah && <span>{p.wilayah}</span>}
                    <span>Kecil · {ribuan(p.kecilPesanan ?? 0)}</span>
                    <span>Besar · {ribuan(p.besarPesanan ?? 0)}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
