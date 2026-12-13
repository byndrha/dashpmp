"use client";

// Expanding card: isi tambahan membuka/menutup dengan tinggi beranimasi
// (height: auto). Bisa diinterupsi — klik lagi di tengah gerak langsung berbalik.
import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";

export function Melebar({ buka, children, className }: { buka: boolean; children: ReactNode; className?: string }) {
  return (
    <AnimatePresence initial={false}>
      {buka && (
        <motion.div
          key="isi"
          className="overflow-hidden"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
        >
          <div className={className}>{children}</div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
