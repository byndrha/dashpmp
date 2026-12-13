import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

// Keadaan kosong beranimasi: muncul (pudar + naik sedikit) saat daftar
// berubah menjadi kosong, ikon dalam lingkaran melayang pelan. Pengganti
// paragraf "Belum ada …" polos. Komponen server-safe (tanpa state).
export function Kosong({
  ikon: Ikon,
  judul,
  keterangan,
  className,
  children,
}: {
  ikon: LucideIcon;
  judul: string;
  keterangan?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 px-4 py-8 text-center motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-300",
        className
      )}
    >
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground motion-safe:animate-[melayang-kosong_3.2s_ease-in-out_infinite]">
        <Ikon className="size-5" aria-hidden />
      </span>
      <p className="text-sm font-medium">{judul}</p>
      {keterangan && <p className="max-w-xs text-xs text-muted-foreground">{keterangan}</p>}
      {children}
    </div>
  );
}
