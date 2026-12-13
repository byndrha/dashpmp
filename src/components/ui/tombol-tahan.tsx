"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Tahan-untuk-konfirmasi: tindakan baru jalan setelah tombol ditekan terus
// selama `durasiMs` (mouse, sentuh, atau Spasi/Enter ditahan). Lepas lebih
// awal = batal, isian mundur. Dipakai konfirmasi({ tahan: true }) untuk
// tindakan permanen supaya tidak terkonfirmasi oleh klik/ketukan tak sengaja.
export function TombolTahan({
  children,
  onKonfirmasi,
  durasiMs = 900,
  variant = "destructive",
  className,
}: {
  children: React.ReactNode;
  onKonfirmasi: () => void;
  durasiMs?: number;
  variant?: "destructive" | "default";
  className?: string;
}) {
  const [menahan, setMenahan] = useState(false);
  const timer = useRef<number | null>(null);
  const selesai = useRef(false);

  function mulai() {
    if (timer.current != null || selesai.current) return;
    setMenahan(true);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      selesai.current = true;
      navigator.vibrate?.(30);
      onKonfirmasi();
    }, durasiMs);
  }
  function lepas() {
    if (timer.current != null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (!selesai.current) setMenahan(false);
  }
  useEffect(() => () => {
    if (timer.current != null) clearTimeout(timer.current);
  }, []);

  return (
    <Button
      type="button"
      variant={variant}
      className={cn("relative touch-none overflow-hidden select-none active:not-aria-[haspopup]:scale-100", className)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        // Tangkap pointer supaya pergeseran keluar tombol terdeteksi lewat
        // pointermove (pointerleave tidak andal saat ditangkap/diskalakan).
        e.currentTarget.setPointerCapture?.(e.pointerId);
        mulai();
      }}
      onPointerMove={(e) => {
        if (timer.current == null) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) lepas();
      }}
      onPointerUp={lepas}
      onPointerCancel={lepas}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          if (!e.repeat) mulai();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") lepas();
      }}
      onBlur={lepas}
      aria-description={`Tahan ${(durasiMs / 1000).toLocaleString("id-ID")} detik untuk konfirmasi`}
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0 left-0 w-full origin-left bg-current opacity-15",
          menahan ? "scale-x-100 ease-linear" : "scale-x-0 duration-200 ease-out"
        )}
        style={{ transitionProperty: "scale", transitionDuration: menahan ? `${durasiMs}ms` : undefined }}
      />
      <span className="relative inline-flex items-center gap-1.5">{children}</span>
    </Button>
  );
}
