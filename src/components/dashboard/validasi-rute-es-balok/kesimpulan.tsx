"use client";

// Laci Kesimpulan Validasi Rute Es Balok: penilaian berbasis aturan
// (lib/kesimpulan) tanpa inspeksi satpam. Klik temuan → fokus peta.

import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronRight, ClipboardCheck, Info, MinusCircle, Settings, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { nilaiKesimpulan } from "@/lib/kesimpulan/aturan";
import type { AmbangKesimpulan } from "@/lib/kesimpulan/ambang";
import type { Bahasan, Kesimpulan, MasukanKesimpulan, Pihak, Temuan, Tingkat } from "@/lib/kesimpulan/tipe";
import { saringTemuanEsBalok } from "@/lib/validasi-rute-es-balok/kesimpulan";
import { AturAmbang } from "./atur-ambang";
import type { FokusPeta } from "./log-pergerakan";

const LABEL_PIHAK: Record<Pihak, string> = {
  driver: "Driver",
  muat: "Muat",
  satpam: "Satpam",
  data_mitra: "Data mitra",
  info: "Info",
};

const LABEL_BAHASAN: Partial<Record<Bahasan, string>> = {
  waktu: "Ketepatan waktu",
  perilaku: "Perilaku di jalan",
  pengiriman: "Proses pengiriman",
  kendaraan: "Driver & muatan",
  kelengkapan: "Kelengkapan pencatatan",
};
// Tanpa "inspeksi": Es Balok tidak punya pemeriksaan satpam.
const URUTAN_BAHASAN: Bahasan[] = ["waktu", "perilaku", "pengiriman", "kendaraan", "kelengkapan"];

const STATUS: Record<Kesimpulan["status"], { label: string; kelas: string }> = {
  baik: { label: "Baik", kelas: "border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
  perlu_perhatian: { label: "Perlu Perhatian", kelas: "border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  bermasalah: { label: "Bermasalah", kelas: "border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-400" },
  belum_berangkat: { label: "Belum berangkat", kelas: "border-foreground/20 bg-muted text-muted-foreground" },
};

const IKON_TINGKAT: Record<Tingkat, { Ikon: typeof CheckCircle2; kelas: string; label: string }> = {
  baik: { Ikon: CheckCircle2, kelas: "text-emerald-600 dark:text-emerald-400", label: "Baik" },
  perhatian: { Ikon: AlertTriangle, kelas: "text-amber-600 dark:text-amber-400", label: "Perhatian" },
  masalah: { Ikon: XCircle, kelas: "text-red-600 dark:text-red-400", label: "Masalah" },
  info: { Ikon: Info, kelas: "text-sky-600 dark:text-sky-400", label: "Info" },
  tidak_dinilai: { Ikon: MinusCircle, kelas: "text-muted-foreground", label: "Tidak dinilai" },
};

const CHIP = "inline-flex shrink-0 items-center rounded border px-1.5 py-px text-[10px] leading-4";

export function KesimpulanEsBalok({
  masukan,
  ambang,
  sibuk,
  simpanAmbang,
  onFokus,
}: {
  masukan: MasukanKesimpulan;
  ambang: AmbangKesimpulan;
  sibuk: boolean;
  simpanAmbang: (a: AmbangKesimpulan) => Promise<boolean>;
  onFokus: (f: FokusPeta) => void;
}) {
  const [aturBuka, setAturBuka] = useState(false);
  const kesimpulan = useMemo(() => {
    const k = nilaiKesimpulan(masukan, ambang);
    return { ...k, temuan: saringTemuanEsBalok(k.temuan) };
  }, [masukan, ambang]);
  const adaTemuan = kesimpulan.temuan.some((t) => t.tingkat === "masalah" || t.tingkat === "perhatian");

  return (
    <div className="flex flex-col gap-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <ClipboardCheck className="size-4 text-primary" />
          Kesimpulan
        </span>
        <span className={cn(CHIP, "px-2 py-0.5 text-[11px] font-semibold", STATUS[kesimpulan.status].kelas)}>
          {STATUS[kesimpulan.status].label}
        </span>
        {kesimpulan.sementara && kesimpulan.status !== "belum_berangkat" && (
          <span
            className={cn(CHIP, "border-dashed border-foreground/25 text-muted-foreground")}
            title="Armada belum tiba — kesimpulan masih bisa berubah"
          >
            sementara
          </span>
        )}
        <Button size="xs" variant="ghost" className="ml-auto" disabled={sibuk} onClick={() => setAturBuka(true)}>
          <Settings /> Atur ambang
        </Button>
      </div>

      {!adaTemuan && (
        <p className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="size-3.5" /> Tidak ada temuan masalah atau perhatian.
        </p>
      )}

      <div className="flex flex-col gap-1">
        {URUTAN_BAHASAN.map((b) => {
          const daftar = kesimpulan.temuan.filter((t) => t.bahasan === b);
          if (daftar.length === 0) return null;
          const hitung = (tk: Tingkat) => daftar.filter((t) => t.tingkat === tk).length;
          const buka = hitung("masalah") + hitung("perhatian") > 0;
          return (
            <details key={b} open={buka} className="group rounded-md border border-foreground/10 bg-background/40">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1 [&::-webkit-details-marker]:hidden">
                <ChevronRight className="size-3 text-muted-foreground transition-transform group-open:rotate-90" />
                <span className="font-medium">{LABEL_BAHASAN[b]}</span>
                <span className="ml-auto flex items-center gap-1.5 tabular-nums">
                  {(["masalah", "perhatian", "baik"] as const).map((tk) => {
                    const n = hitung(tk);
                    if (n === 0) return null;
                    const { Ikon, kelas, label } = IKON_TINGKAT[tk];
                    return (
                      <span key={tk} className={cn("flex items-center gap-0.5", kelas)} title={label}>
                        <Ikon className="size-3" />
                        {n}
                      </span>
                    );
                  })}
                </span>
              </summary>
              <ul className="flex flex-col gap-1 border-t border-foreground/10 px-2 py-1.5">
                {daftar.map((t, i) => (
                  <BarisTemuan key={`${t.kode}-${i}`} t={t} onFokus={onFokus} />
                ))}
              </ul>
            </details>
          );
        })}
      </div>

      {aturBuka && <AturAmbang ambang={ambang} sibuk={sibuk} simpan={simpanAmbang} onTutup={() => setAturBuka(false)} />}
    </div>
  );
}

function BarisTemuan({ t, onFokus }: { t: Temuan; onFokus: (f: FokusPeta) => void }) {
  const { Ikon, kelas, label } = IKON_TINGKAT[t.tingkat];
  const fokus = t.fokus;
  const isi = (
    <>
      <Ikon className={cn("mt-px size-3.5 shrink-0", kelas)} aria-label={label} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn(fokus && "underline decoration-dotted underline-offset-2")}>{t.judul}</span>
        {t.rincian && <span className="text-[11px] text-muted-foreground">{t.rincian}</span>}
      </span>
      {t.pihak !== "info" && <span className={cn(CHIP, "border-foreground/15 bg-background text-muted-foreground")}>{LABEL_PIHAK[t.pihak]}</span>}
    </>
  );
  return (
    <li>
      {fokus ? (
        <button
          type="button"
          title="Tampilkan di peta"
          onClick={() => onFokus(fokus)}
          className="flex w-full items-start gap-1.5 rounded px-1 py-0.5 text-left hover:bg-muted/60"
        >
          {isi}
        </button>
      ) : (
        <div className="flex items-start gap-1.5 px-1 py-0.5">{isi}</div>
      )}
    </li>
  );
}
