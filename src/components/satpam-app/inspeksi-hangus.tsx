import Link from "next/link";
import { Ban } from "lucide-react";

// Ditampilkan sebagai ganti form bila armada sudah berangkat tanpa Cek
// Berangkat — inspeksi dianggap hangus (keputusan user 2026-12-14).
export function InspeksiHangus({ plat }: { plat: string }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-6 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <Ban className="size-6" />
      </span>
      <div className="space-y-1">
        <h1 className="text-lg font-semibold">Inspeksi hangus</h1>
        <p className="text-sm text-muted-foreground">
          Armada {plat} sudah berangkat tanpa Cek Berangkat, jadi inspeksi keberangkatan ini tidak bisa diisi lagi.
        </p>
      </div>
      <Link href="/mkesindo/satpam-app" className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
        Kembali ke antrean
      </Link>
    </div>
  );
}
