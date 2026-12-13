"use client";

// Icon morphing: ganti ikon dengan putar + skala + pudar silang, bukan lompat.
// `kunci` menentukan kapan ikon dianggap berganti. Bisa diinterupsi: ganti
// cepat berulang melanjutkan gerak dari keadaan saat itu.
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/utils";

export function IkonMorf({ kunci, children, className }: { kunci: string; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("relative inline-grid place-items-center [&>*]:col-start-1 [&>*]:row-start-1", className)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={kunci}
          className="inline-flex"
          initial={{ opacity: 0, scale: 0.4, rotate: -90 }}
          animate={{ opacity: 1, scale: 1, rotate: 0 }}
          exit={{ opacity: 0, scale: 0.4, rotate: 90 }}
          transition={{ type: "spring", stiffness: 520, damping: 32, mass: 0.6 }}
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
