"use client";

// Urutan tujuan rit: keadaan (urutan, gembok, urutan sebelum optimasi),
// nomor berpegang gembok, dan tombol "Optimalkan rute".

import { useState } from "react";
import { Lock, LockOpen, Route as RouteIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { IkonMorf } from "@/components/ui/ikon-morf";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/lib/action-result";
import type { PesananValidasi } from "@/lib/queries/validasi-rute-es-balok";
import type { UrutanSimpan } from "@/lib/validasi-rute-es-balok/aturan";
import type { Tulis } from "./tulis";

export interface KeadaanUrutan {
  ids: string[];
  kunci: Set<string>;
  // pemesananId → nomor urut (1-based) sebelum "Optimalkan rute".
  sebelum: Map<string, number>;
}

/** Keadaan awal dari pesanan rit (sudah terurut menurut urutan tersimpan). */
export function keadaanDariPesanan(pesanan: PesananValidasi[]): KeadaanUrutan {
  return {
    ids: pesanan.map((p) => p.id),
    kunci: new Set(pesanan.filter((p) => p.urutan?.terkunci).map((p) => p.id)),
    sebelum: new Map(pesanan.flatMap((p) => (p.urutan?.urutanSebelum != null ? [[p.id, p.urutan.urutanSebelum] as const] : []))),
  };
}

/** Urutan & gembok sama persis (dipakai memastikan Urungkan masih berlaku). */
export function samaUrutanKunci(a: KeadaanUrutan, b: KeadaanUrutan): boolean {
  return (
    a.ids.length === b.ids.length &&
    a.ids.every((id, i) => id === b.ids[i]) &&
    a.kunci.size === b.kunci.size &&
    [...a.kunci].every((id) => b.kunci.has(id))
  );
}

/** Isi simpanUrutan: semua pesanan rit menurut urutan sekarang. */
export function susunSimpan(k: KeadaanUrutan): UrutanSimpan[] {
  return k.ids.map((id, i) => ({
    pemesananId: id,
    urutan: i,
    terkunci: k.kunci.has(id),
    urutanSebelum: k.sebelum.get(id) ?? null,
  }));
}

export function NomorUrutan({
  nomor,
  sebelum,
  terkunci,
  tanpaUbah,
  onKunci,
  tiba,
  fokus,
  disabledFokus,
}: {
  nomor: number;
  sebelum: number | null;
  terkunci: boolean;
  // true = nomor biasa (urutan terkunci oleh Selesai Muat).
  tanpaUbah: boolean;
  onKunci: () => void;
  tiba: boolean;
  fokus: () => void;
  disabledFokus: boolean;
}) {
  return (
    <span className="flex shrink-0 flex-col items-center gap-0.5">
      {tanpaUbah ? (
        <button
          type="button"
          disabled={disabledFokus}
          onClick={fokus}
          title={disabledFokus ? undefined : "Tampilkan di peta"}
          className={cn(
            "flex size-5 items-center justify-center rounded-full text-[10px] font-bold text-white",
            tiba ? "bg-emerald-600" : "bg-slate-500"
          )}
        >
          {nomor}
        </button>
      ) : (
        <button
          type="button"
          onClick={onKunci}
          aria-label={terkunci ? `Lepas kunci posisi #${nomor}` : `Kunci di posisi #${nomor}`}
          title={terkunci ? "Terkunci di posisi ini saat Optimalkan rute — klik untuk melepas" : "Kunci di posisi ini saat Optimalkan rute"}
          className={cn(
            "group/nomor flex size-5 items-center justify-center rounded-full text-[10px] font-bold text-white transition-colors",
            terkunci ? "bg-amber-600" : tiba ? "bg-emerald-600" : "bg-slate-500"
          )}
        >
          {terkunci ? (
            <IkonMorf kunci="kunci">
              <Lock className="size-3" />
            </IkonMorf>
          ) : (
            <>
              <IkonMorf kunci={`n${nomor}`} className="group-hover/nomor:hidden">
                {nomor}
              </IkonMorf>
              <LockOpen className="hidden size-3 group-hover/nomor:block" />
            </>
          )}
        </button>
      )}
      {sebelum != null && sebelum !== nomor && (
        <span
          title={`Sebelum dioptimalkan: urutan #${sebelum}`}
          className="rounded bg-muted px-1 text-[9px] leading-tight font-medium text-muted-foreground tabular-nums"
        >
          #{sebelum}
        </span>
      )}
    </span>
  );
}

export function TombolOptimalkan({
  keadaan,
  jumlahBerpin,
  terkunciOlehMuat,
  sibuk,
  tulis,
  usulan,
  simpan,
  terapkan,
  tawarkanUrungkan,
}: {
  keadaan: KeadaanUrutan;
  jumlahBerpin: number;
  terkunciOlehMuat: boolean;
  sibuk: boolean;
  tulis: Tulis;
  usulan: (kunciIds: string[]) => Promise<ActionResult<{ urutan: string[]; sekarang: { menit: number; km: number }; usulan: { menit: number; km: number } }>>;
  simpan: (urutan: UrutanSimpan[]) => Promise<ActionResult<unknown>>;
  // Tampilkan urutan baru langsung (sebelum data dimuat ulang); null = batalkan (simpan gagal).
  terapkan: (k: KeadaanUrutan | null) => void;
  // Tampilkan toast Urungkan: lama = keadaan sebelum optimasi, setelah = hasil optimasi.
  tawarkanUrungkan?: (pesan: string, lama: KeadaanUrutan, setelah: KeadaanUrutan) => void;
}) {
  const [menghitung, setMenghitung] = useState(false);
  const alasan = terkunciOlehMuat ? "Selesai Muat mengunci urutan" : jumlahBerpin < 2 ? "Butuh ≥ 2 tujuan berpin" : null;

  // Hitung + simpan satu kesatuan di bawah kunci tulis (semua kontrol tulis nonaktif).
  async function jalankan() {
    setMenghitung(true);
    let diterapkan = false;
    try {
      const ok = await tulis(async (): Promise<ActionResult<unknown>> => {
        const r = await usulan([...keadaan.kunci]).catch(
          (): ActionResult<never> => ({ success: false, error: "Gagal menghitung rute optimal — periksa koneksi." })
        );
        if (!r.success) return r;
        const { urutan, sekarang, usulan: baru } = r.data;
        // Pengaman: id usulan harus tepat himpunan id rit sekarang.
        const sama = urutan.length === keadaan.ids.length && urutan.every((id) => keadaan.ids.includes(id));
        if (!sama) return { success: false, error: "Rit berubah — muat ulang lalu coba lagi" };
        if (urutan.every((id, i) => id === keadaan.ids[i])) {
          toast.info("Urutan sekarang sudah yang tercepat");
          return { success: true, data: null };
        }
        const hemat = { menit: sekarang.menit - baru.menit, km: Math.round((sekarang.km - baru.km) * 10) / 10 };
        const posisiLama = new Map(keadaan.ids.map((id, i) => [id, i + 1] as const));
        const k: KeadaanUrutan = {
          ids: urutan,
          kunci: keadaan.kunci,
          sebelum: new Map(urutan.map((id) => [id, posisiLama.get(id) as number] as const)),
        };
        terapkan(k);
        diterapkan = true;
        const s = await simpan(susunSimpan(k));
        if (s.success) {
          const pesan =
            hemat.menit > 0 || hemat.km > 0 ? `Hemat ${Math.max(0, hemat.menit)} mnt / ${Math.max(0, hemat.km)} km` : "Urutan dioptimalkan";
          if (tawarkanUrungkan) tawarkanUrungkan(pesan, keadaan, k);
          else toast.success(pesan);
        }
        return s;
      });
      if (!ok && diterapkan) terapkan(null);
    } finally {
      setMenghitung(false);
    }
  }

  return (
    <span title={alasan ?? undefined}>
      <Button variant="outline" size="xs" disabled={sibuk || menghitung || alasan != null} onClick={() => void jalankan()}>
        <RouteIcon />
        {menghitung ? "Menghitung…" : "Optimalkan rute"}
      </Button>
    </span>
  );
}
