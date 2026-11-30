"use client";

// Pilihan tampilan /mkesindo/pemesanan (Papan | Daftar | Kendaraan), dipakai bersama oleh
// tombol di toolbar atas dan isi daftar — keduanya komponen terpisah, jadi
// state-nya disimpan di localStorage + event, dibaca lewat
// useSyncExternalStore (render server = Papan, bawaan; tanpa setState di
// effect). Ini kenyamanan per peramban, bukan data bersama. Semua akses
// localStorage dibungkus try karena bisa tidak tersedia (mode privat).
import { useSyncExternalStore, type ReactNode } from "react";
import { KanbanSquare, List, Truck } from "lucide-react";
import { cn } from "@/lib/utils";

export type TampilanPemesanan = "papan" | "daftar" | "kendaraan";

const KEY = "pemesanan:tampilan";
const EVENT = "pemesanan:tampilan-berubah";
const BAWAAN: TampilanPemesanan = "papan";

function baca(): TampilanPemesanan {
  try {
    const v = localStorage.getItem(KEY);
    return v === "daftar" || v === "kendaraan" ? v : BAWAAN;
  } catch {
    return BAWAAN;
  }
}

function langganan(cb: () => void): () => void {
  window.addEventListener("storage", cb);
  window.addEventListener(EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(EVENT, cb);
  };
}

function ganti(v: TampilanPemesanan) {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    // abaikan — event di bawah tetap mengganti tampilan untuk sesi ini
  }
  window.dispatchEvent(new Event(EVENT));
}

export function useTampilanPemesanan(): TampilanPemesanan {
  return useSyncExternalStore(langganan, baca, () => BAWAAN);
}

export function TombolTampilanPemesanan() {
  const value = useTampilanPemesanan();
  const opsi: { v: TampilanPemesanan; label: string; lengkap: string; icon: typeof List }[] = [
    { v: "papan", label: "Papan", lengkap: "Papan Pemesanan", icon: KanbanSquare },
    { v: "daftar", label: "Daftar", lengkap: "Daftar Pemesanan", icon: List },
    { v: "kendaraan", label: "Kendaraan", lengkap: "Papan Kendaraan", icon: Truck },
  ];
  return (
    <div className="inline-flex h-9 shrink-0 rounded-lg border bg-muted/40 p-0.5" role="group" aria-label="Tampilan">
      {opsi.map(({ v, label, lengkap, icon: Icon }) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => ganti(v)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors",
            value === v ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
          )}
        >
          <Icon className="size-3.5" />
          {/* Opsi aktif ditulis lengkap ("Papan Pemesanan"), yang lain singkat. */}
          {value === v ? lengkap : label}
        </button>
      ))}
    </div>
  );
}

// Saklar isi halaman: tampilan Kendaraan memuat datanya sendiri dari klien
// (lihat getPapanKendaraanAction), jadi daftar pemesanan (children, di balik
// Suspense-nya) tidak dipasang selama tampilan itu aktif.
export function IsiTampilanPemesanan({ kendaraan, children }: { kendaraan: ReactNode; children: ReactNode }) {
  const value = useTampilanPemesanan();
  return <>{value === "kendaraan" ? kendaraan : children}</>;
}
