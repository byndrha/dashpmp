"use client";

// Mouse spotlight: cahaya lembut mengikuti kursor di dalam kartu/panel. Posisi
// ditulis ke CSS var (--sx/--sy) tanpa render ulang; gaya di globals.css
// (.sorot). Tidak aktif di perangkat sentuh.
import type { HTMLAttributes, PointerEvent } from "react";
import { cn } from "@/lib/utils";

export function Sorot({ className, terang, onPointerMove, ...props }: HTMLAttributes<HTMLDivElement> & { terang?: boolean }) {
  function gerak(e: PointerEvent<HTMLDivElement>) {
    onPointerMove?.(e);
    if (e.pointerType !== "mouse") return;
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--sx", `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty("--sy", `${e.clientY - r.top}px`);
  }
  return <div className={cn("sorot", terang && "sorot-terang", className)} onPointerMove={gerak} {...props} />;
}
