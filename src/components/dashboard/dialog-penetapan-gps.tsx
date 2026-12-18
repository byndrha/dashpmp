"use client";

// Penetapan manual perangkat GPS (Hino Connect / SoloFleet) ke Armada
// dashpmp — dari halaman GPS Kendaraan. Dua arah:
// - "perangkat": dari kartu perangkat → pilih armada tujuannya.
// - "armada": dari kartu armada yang belum punya GPS → pilih perangkatnya.
// Penetapan mengalahkan pencocokan plat otomatis (armada_gps_penetapan).

import { useMemo, useState, useTransition } from "react";
import { Check, Link2Off, Search } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/lib/format";
import { tetapkanGpsArmadaAction, lepasGpsArmadaAction } from "@/app/mkesindo/(dashboard)/delivery/actions";
import type { VehiclePositionRow } from "@/lib/queries/armada-gps";

export interface ArmadaPilihanGps {
  armadaId: number;
  nama: string;
  plat: string | null;
}

export type TargetPenetapanGps =
  | { jenis: "perangkat"; perangkat: VehiclePositionRow }
  | { jenis: "armada"; armadaId: number };

const PROVIDER: Record<VehiclePositionRow["provider"], string> = { hino: "Hino", solofleet: "Solo" };

export function DialogPenetapanGps({
  target,
  onTutup,
  armadaList,
  positions,
  namaUntuk,
  onTersimpan,
}: {
  target: TargetPenetapanGps | null;
  onTutup: () => void;
  armadaList: ArmadaPilihanGps[];
  positions: VehiclePositionRow[];
  namaUntuk: (v: VehiclePositionRow) => string | null;
  onTersimpan: () => void;
}) {
  const [cari, setCari] = useState("");
  const [pending, startTransition] = useTransition();

  // Perangkat GPS yang sudah terhubung, per armada — penanda di daftar armada.
  const gpsPerArmada = useMemo(() => {
    const m = new Map<number, VehiclePositionRow["provider"][]>();
    for (const p of positions) {
      if (p.armadaId == null) continue;
      m.set(p.armadaId, [...(m.get(p.armadaId) ?? []), p.provider]);
    }
    return m;
  }, [positions]);
  const namaArmada = useMemo(() => new Map(armadaList.map((a) => [a.armadaId, a.nama])), [armadaList]);

  const q = cari.trim().toLowerCase();
  const cocok = (...teks: (string | null | undefined)[]) => !q || teks.some((t) => t?.toLowerCase().includes(q));

  function tutup() {
    setCari("");
    onTutup();
  }

  function tetapkan(perangkat: VehiclePositionRow, armadaId: number) {
    startTransition(async () => {
      const r = await tetapkanGpsArmadaAction({
        provider: perangkat.provider,
        externalVehicleId: perangkat.externalVehicleId,
        armadaId,
      });
      if (!r.success) {
        toast.error(r.error);
        return;
      }
      toast.success(`GPS ${PROVIDER[perangkat.provider]} ditetapkan ke ${namaArmada.get(armadaId) ?? "armada"}.`);
      onTersimpan();
      tutup();
    });
  }

  function lepas(perangkat: VehiclePositionRow) {
    startTransition(async () => {
      const r = await lepasGpsArmadaAction({ provider: perangkat.provider, externalVehicleId: perangkat.externalVehicleId });
      if (!r.success) {
        toast.error(r.error);
        return;
      }
      toast.success("Penetapan dilepas — kembali dicocokkan lewat plat nomor.");
      onTersimpan();
      tutup();
    });
  }

  let judul = "";
  let deskripsi = "";
  let isi: React.ReactNode = null;

  if (target?.jenis === "perangkat") {
    const v = target.perangkat;
    judul = `Tetapkan armada untuk GPS ${PROVIDER[v.provider]}`;
    deskripsi = `${namaUntuk(v) ? `${namaUntuk(v)} · ` : ""}${v.plateRaw}. Pilih armada dashpmp yang memakai perangkat ini.`;
    const daftar = armadaList.filter((a) => cocok(a.nama, a.plat));
    isi = (
      <>
        <div className="flex max-h-[50vh] flex-col gap-1 overflow-y-auto">
          {daftar.map((a) => {
            const terpilih = v.armadaId === a.armadaId;
            const gps = gpsPerArmada.get(a.armadaId) ?? [];
            return (
              <button
                key={a.armadaId}
                type="button"
                disabled={pending || terpilih}
                onClick={() => tetapkan(v, a.armadaId)}
                className={cn(
                  "flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-left hover:bg-accent disabled:cursor-default",
                  terpilih && "border-primary bg-primary/5"
                )}
              >
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{a.nama}</span>
                  {a.plat && <span className="ml-1.5 text-xs text-muted-foreground">{a.plat}</span>}
                </span>
                {gps.length > 0 && (
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    GPS: {gps.map((g) => PROVIDER[g]).join(" + ")}
                  </span>
                )}
                {terpilih && <Check className="size-4 shrink-0 text-primary" />}
              </button>
            );
          })}
          {daftar.length === 0 && <p className="py-4 text-center text-muted-foreground">Tidak ada armada cocok.</p>}
        </div>
        {v.ditetapkanManual && (
          <Button variant="outline" size="sm" className="gap-1.5" disabled={pending} onClick={() => lepas(v)}>
            <Link2Off className="size-3.5" />
            Lepas penetapan (kembali cocok plat)
          </Button>
        )}
      </>
    );
  } else if (target?.jenis === "armada") {
    const armada = armadaList.find((a) => a.armadaId === target.armadaId);
    judul = `Tetapkan GPS untuk ${armada?.nama ?? "armada"}`;
    deskripsi = "Pilih perangkat GPS yang terpasang di armada ini. Perangkat yang belum terhubung ditampilkan di atas.";
    const daftar = [...positions]
      .filter((p) => cocok(p.plateRaw, namaUntuk(p), p.externalVehicleId))
      .sort((a, b) => Number(a.armadaId != null) - Number(b.armadaId != null) || b.recordedAt.localeCompare(a.recordedAt));
    isi = (
      <div className="flex max-h-[50vh] flex-col gap-1 overflow-y-auto">
        {daftar.map((p) => (
          <button
            key={`${p.provider}:${p.externalVehicleId}`}
            type="button"
            disabled={pending}
            onClick={() => tetapkan(p, target.armadaId)}
            className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-left hover:bg-accent"
          >
            <span className="w-9 shrink-0 rounded bg-muted px-1 py-0.5 text-center text-[11px] font-medium">
              {PROVIDER[p.provider]}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium">
                {namaUntuk(p) ?? p.plateRaw}
                {namaUntuk(p) && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{p.plateRaw}</span>}
              </span>
              <span className="truncate text-[11px] text-muted-foreground">
                {p.armadaId != null
                  ? `Terhubung ke ${namaArmada.get(p.armadaId) ?? "armada lain"}`
                  : "Belum terhubung ke Armada"}{" "}
                · update {formatRelativeTime(p.recordedAt)}
              </span>
            </span>
          </button>
        ))}
        {daftar.length === 0 && <p className="py-4 text-center text-muted-foreground">Tidak ada perangkat cocok.</p>}
      </div>
    );
  }

  return (
    <Dialog open={target != null} onOpenChange={(o) => !o && tutup()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{judul}</DialogTitle>
          <DialogDescription>{deskripsi}</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={cari} onChange={(e) => setCari(e.target.value)} placeholder="Cari nama atau plat…" className="pl-8" />
        </div>
        {isi}
      </DialogContent>
    </Dialog>
  );
}
