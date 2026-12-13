"use client";

// Magnetic button: anak tertarik sedikit ke arah kursor saat kursor di atasnya,
// lalu kembali dengan pegas. Hanya untuk penunjuk presisi (mouse); sentuh dan
// "kurangi gerakan" tidak terpengaruh. Pakai hemat — tombol utama saja.
import { motion, useMotionValue, useReducedMotion, useSpring } from "motion/react";
import type { PointerEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";

const PEGAS = { stiffness: 260, damping: 18, mass: 0.4 };

export function Magnet({ children, kuat = 0.25, maks = 8, className }: { children: ReactNode; kuat?: number; maks?: number; className?: string }) {
  const kurangi = useReducedMotion();
  const x = useSpring(useMotionValue(0), PEGAS);
  const y = useSpring(useMotionValue(0), PEGAS);
  const batas = (v: number) => Math.max(-maks, Math.min(maks, v));

  function gerak(e: PointerEvent<HTMLSpanElement>) {
    if (kurangi || e.pointerType !== "mouse") return;
    const r = e.currentTarget.getBoundingClientRect();
    x.set(batas((e.clientX - (r.left + r.width / 2)) * kuat));
    y.set(batas((e.clientY - (r.top + r.height / 2)) * kuat));
  }
  function lepas() {
    x.set(0);
    y.set(0);
  }

  return (
    <motion.span className={cn("inline-flex", className)} style={{ x, y }} onPointerMove={gerak} onPointerLeave={lepas}>
      {children}
    </motion.span>
  );
}
