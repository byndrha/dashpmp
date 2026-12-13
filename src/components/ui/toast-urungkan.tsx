"use client";

// Animated undo: toast dengan tombol "Urungkan" dan bilah hitung mundur yang
// menyusut (berhenti saat disorot). Setelah diurungkan, ikon berubah jadi
// centang lalu toast menutup sendiri.
import { useState } from "react";
import { Check, Loader2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { IkonMorf } from "@/components/ui/ikon-morf";

type Keadaan = "siap" | "proses" | "selesai";

function KartuUrungkan({
  id,
  pesan,
  durasiMs,
  onUrungkan,
}: {
  id: string | number;
  pesan: string;
  durasiMs: number;
  onUrungkan: () => Promise<boolean> | boolean | void;
}) {
  const [keadaan, setKeadaan] = useState<Keadaan>("siap");
  async function urungkan() {
    if (keadaan !== "siap") return;
    setKeadaan("proses");
    const ok = (await onUrungkan()) !== false;
    if (!ok) {
      toast.dismiss(id);
      return;
    }
    setKeadaan("selesai");
    setTimeout(() => toast.dismiss(id), 1100);
  }
  return (
    <div className="group/urung relative flex w-[356px] max-w-[calc(100vw-2rem)] items-center gap-3 overflow-hidden rounded-xl border bg-popover px-4 py-3 text-sm text-popover-foreground shadow-lg">
      <span className="min-w-0 flex-1">{keadaan === "selesai" ? "Dikembalikan" : pesan}</span>
      <button
        type="button"
        onClick={() => void urungkan()}
        disabled={keadaan !== "siap"}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold text-primary transition-[background-color,scale] duration-150 hover:bg-primary/10 active:scale-95 disabled:opacity-80"
      >
        <IkonMorf kunci={keadaan}>
          {keadaan === "selesai" ? (
            <Check className="size-3.5" />
          ) : keadaan === "proses" ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Undo2 className="size-3.5 transition-transform duration-200 group-hover/urung:-rotate-45" />
          )}
        </IkonMorf>
        Urungkan
      </button>
      {/* Animasi pakai longhand terpisah supaya animation-play-state dari kelas hover tetap berlaku. */}
      {keadaan === "siap" && (
        <span
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-primary/70 group-hover/urung:[animation-play-state:paused] motion-reduce:hidden"
          style={{
            animationName: "susut-urungkan",
            animationDuration: `${durasiMs}ms`,
            animationTimingFunction: "linear",
            animationFillMode: "forwards",
          }}
        />
      )}
    </div>
  );
}

/** Tampilkan toast dengan tombol Urungkan. onUrungkan mengembalikan false bila gagal. */
export function toastUrungkan(pesan: string, onUrungkan: () => Promise<boolean> | boolean | void, durasiMs = 6000) {
  return toast.custom((id) => <KartuUrungkan id={id} pesan={pesan} durasiMs={durasiMs} onUrungkan={onUrungkan} />, {
    duration: durasiMs,
  });
}
