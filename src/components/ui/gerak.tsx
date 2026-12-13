"use client";

// Penyedia Motion bersama: semua animasi motion/react mengikuti setelan
// "kurangi gerakan" perangkat (transform & layout dimatikan, opacity tetap).
import { MotionConfig } from "motion/react";

export function PenyediaGerak({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
