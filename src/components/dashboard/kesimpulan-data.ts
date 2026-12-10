"use client";

// Data mentah Kesimpulan & Penjualan Pengiriman (ambang, catatan driver,
// mitra, Overture) per jadwal+tanggal, dibagi antar-panel: panel Kesimpulan
// dan panel Penjualan memakai satu permintaan yang sama. Disimpan sebentar
// supaya pindah tata letak (mis. tangkapan Bagikan memasang ulang panel)
// tidak memuat ulang.

import { useEffect, useSyncExternalStore } from "react";
import type { AmbangKesimpulan } from "@/lib/kesimpulan/ambang";
// Hanya tipe — modul kueri menarik mssql dan tidak boleh masuk bundel klien.
import type { DataKesimpulan } from "@/lib/queries/kesimpulan-pengiriman";

export type KeadaanData =
  | { keadaan: "memuat" }
  | { keadaan: "siap"; data: DataKesimpulan }
  | { keadaan: "galat"; galat: string };

const UMUR_CACHE_MS = 5 * 60_000;
const MEMUAT: KeadaanData = { keadaan: "memuat" };

const isi = new Map<string, { nilai: KeadaanData; pada: number }>();
const berjalan = new Map<string, AbortController>();
const pendengar = new Set<() => void>();

function kabari() {
  for (const f of pendengar) f();
}

function setel(kunci: string, nilai: KeadaanData) {
  isi.set(kunci, { nilai, pada: Date.now() });
  if (isi.size > 20) {
    const tertua = isi.keys().next().value as string;
    if (tertua !== kunci) isi.delete(tertua);
  }
  kabari();
}

function baca(kunci: string): KeadaanData {
  const c = isi.get(kunci);
  if (!c) return MEMUAT;
  if (c.nilai.keadaan === "siap" && Date.now() - c.pada > UMUR_CACHE_MS) return MEMUAT;
  return c.nilai;
}

function muat(kunci: string, jadwalId: number, tanggal: string) {
  if (berjalan.has(kunci)) return;
  const c = isi.get(kunci);
  if (c && c.nilai.keadaan !== "memuat" && !(c.nilai.keadaan === "siap" && Date.now() - c.pada > UMUR_CACHE_MS)) return;
  const kendali = new AbortController();
  berjalan.set(kunci, kendali);
  const qs = new URLSearchParams({ jadwalId: String(jadwalId), tanggal });
  fetch(`/api/mkesindo/kesimpulan-pengiriman?${qs}`, { signal: kendali.signal })
    .then(async (r) => {
      const body = await r.json().catch(() => null);
      if (!r.ok) throw new Error(body?.error ?? `Status ${r.status}`);
      return body as DataKesimpulan;
    })
    .then((data) => setel(kunci, { keadaan: "siap", data }))
    .catch((e: unknown) => {
      if (kendali.signal.aborted) return;
      setel(kunci, { keadaan: "galat", galat: e instanceof Error ? e.message : "Gagal memuat" });
    })
    .finally(() => berjalan.delete(kunci));
}

function langganan(f: () => void) {
  pendengar.add(f);
  return () => {
    pendengar.delete(f);
  };
}

/** Data kesimpulan untuk satu jadwal; dimuat sekali walau dipakai beberapa panel. */
export function useDataKesimpulan(jadwalId: number, tanggal: string) {
  const kunci = `${jadwalId}|${tanggal}`;
  const nilai = useSyncExternalStore(
    langganan,
    () => baca(kunci),
    () => MEMUAT
  );
  useEffect(() => {
    muat(kunci, jadwalId, tanggal);
  }, [kunci, jadwalId, tanggal, nilai]);
  return {
    ...nilai,
    cobaLagi: () => {
      isi.delete(kunci);
      kabari();
      muat(kunci, jadwalId, tanggal);
    },
    simpanAmbang: (ambang: AmbangKesimpulan) => {
      const c = baca(kunci);
      if (c.keadaan === "siap") setel(kunci, { keadaan: "siap", data: { ...c.data, ambang } });
    },
  };
}
