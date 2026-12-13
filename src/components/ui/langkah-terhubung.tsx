import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

// Indikator langkah terhubung: lingkaran per langkah, garis penghubung yang
// terisi (beranimasi) sampai langkah aktif. Langkah selesai menampilkan
// centang yang "meletup" masuk. Tiap langkah alur driver me-mount ulang
// komponen ini, jadi garis menuju langkah aktif diisi dari nol saat mount
// (animasi isi-langkah) agar perpindahan terasa tersambung.
export function LangkahTerhubung({
  langkah,
  aktif,
  className,
}: {
  langkah: readonly string[];
  aktif: number; // indeks langkah aktif (0-based); ≥ langkah.length = semua selesai
  className?: string;
}) {
  return (
    <ol className={cn("flex w-full items-start", className)} aria-label="Tahapan">
      {langkah.map((nama, i) => {
        const selesai = i < aktif;
        const sekarang = i === aktif;
        return (
          <li key={nama} className="relative flex flex-1 flex-col items-center gap-1" aria-current={sekarang ? "step" : undefined}>
            {i > 0 && (
              <span aria-hidden className="absolute top-3 right-1/2 left-[-50%] h-0.5 -translate-y-1/2 overflow-hidden rounded-full bg-border">
                <span
                  className={cn(
                    "block h-full origin-left bg-primary",
                    i <= aktif ? "scale-x-100" : "scale-x-0",
                    i === aktif && "motion-safe:animate-[isi-langkah_450ms_ease-out_both]"
                  )}
                />
              </span>
            )}
            <span
              className={cn(
                "relative z-10 flex size-6 items-center justify-center rounded-full border-2 text-[11px] font-semibold transition-colors duration-300",
                selesai && "border-primary bg-primary text-primary-foreground",
                sekarang && "border-primary bg-background text-primary ring-4 ring-primary/15 motion-safe:animate-in motion-safe:zoom-in-75 motion-safe:delay-300 motion-safe:fill-mode-backwards",
                !selesai && !sekarang && "border-border bg-background text-muted-foreground"
              )}
            >
              {selesai ? <Check className="size-3.5 motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:duration-300" strokeWidth={3} /> : i + 1}
            </span>
            <span className={cn("text-[11px] leading-tight", sekarang ? "font-medium text-foreground" : "text-muted-foreground")}>{nama}</span>
          </li>
        );
      })}
    </ol>
  );
}
