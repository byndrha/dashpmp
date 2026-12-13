"use client";

import { useRef, useState } from "react";
import { animate, motion, useMotionValue, useTransform } from "motion/react";
import { cn } from "@/lib/utils";

// Geser-untuk-aksi (HP): geser kartu ke kiri untuk membuka tombol aksi di
// belakangnya; lepas melewati separuh lebar aksi = terbuka, kurang = kembali.
// Tidak menjalankan aksi apa pun sendiri — pengguna tetap mengetuk tombolnya
// (aksi merusak tetap lewat konfirmasi). Scroll vertikal tetap jalan
// (touch-action: pan-y). Tanpa `aksi` → anak dirender apa adanya.
export function GeserAksi({
  children,
  aksi,
  lebarAksi = 96,
  className,
}: {
  children: React.ReactNode;
  aksi?: React.ReactNode;
  lebarAksi?: number;
  className?: string;
}) {
  const x = useMotionValue(0);
  const [terbuka, setTerbuka] = useState(false);
  // Klik yang menyusul akhir seret (mouse) diabaikan agar tidak langsung menutup.
  const baruDiseret = useRef(false);
  const opasitasAksi = useTransform(x, [-lebarAksi, -16, 0], [1, 0.3, 0]);
  if (!aksi) return <>{children}</>;

  function ke(buka: boolean) {
    setTerbuka(buka);
    animate(x, buka ? -lebarAksi : 0, { type: "spring", stiffness: 500, damping: 40 });
  }

  return (
    <div className={cn("relative overflow-hidden rounded-xl", className)}>
      <motion.div
        style={{ opacity: opasitasAksi, width: lebarAksi }}
        className="absolute inset-y-0 right-0 flex items-stretch"
        inert={!terbuka}
        onClick={() => ke(false)}
      >
        {aksi}
      </motion.div>
      <motion.div
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: -lebarAksi, right: 0 }}
        dragElastic={{ left: 0.15, right: 0.05 }}
        dragMomentum={false}
        style={{ x, touchAction: "pan-y" }}
        onDragStart={() => {
          baruDiseret.current = true;
        }}
        onDragEnd={(_, info) => {
          ke(x.get() < -lebarAksi / 2 || info.velocity.x < -400);
          // Setel ulang setelah klik sintetis (bila ada) lewat; sentuh tidak memicu klik.
          setTimeout(() => {
            baruDiseret.current = false;
          }, 0);
        }}
        onClickCapture={(e) => {
          if (baruDiseret.current) {
            baruDiseret.current = false;
            e.stopPropagation();
            e.preventDefault();
            return;
          }
          // Ketuk kartu saat terbuka = tutup (jangan teruskan klik).
          if (terbuka) {
            e.stopPropagation();
            e.preventDefault();
            ke(false);
          }
        }}
        className="relative bg-background"
      >
        {children}
      </motion.div>
    </div>
  );
}
