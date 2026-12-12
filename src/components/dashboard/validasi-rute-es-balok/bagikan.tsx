"use client";

// Bagikan Validasi Rute Es Balok: menu (dipakai dialog & header Papan) dan
// pembantu tangkap gambar. Pelajaran regresi mode melayang: tangkapan harus
// menunggu ukuran peta STABIL (dialog berganti tata letak), lalu rute
// dibingkai ulang, lalu semua tile siap — kalau tidak peta kosong/terpotong.

import { ChevronDown, Image as ImageIcon, List, Loader2, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type ModeBagikan = "seluruhnya" | "data" | "detail";

/** Penanda bagian yang dibuang dari gambar (kontrol, laci, tombol tulis). */
export const ATRIBUT_SEMBUNYI = "data-capture-hide";

const jeda = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const duaBingkai = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

export function MenuBagikan({
  onPilih,
  label = "Bagikan",
  sibuk = false,
  ukuran = "xs",
}: {
  onPilih: (mode: ModeBagikan) => void;
  label?: string;
  /** Teks pengganti label saat berjalan (mis. "2 / 9"); bila ada tombol dinonaktifkan. */
  sibuk?: boolean;
  ukuran?: "xs" | "sm";
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size={ukuran} disabled={sibuk} />}>
        {sibuk ? <Loader2 className="animate-spin" /> : <Share2 />}
        {label}
        {!sibuk && <ChevronDown className="size-3 opacity-60" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => onPilih("seluruhnya")}>
          <ImageIcon className="size-4" />
          Seluruhnya
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onPilih("data")}>
          <ImageIcon className="size-4" />
          Data Rute
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onPilih("detail")}>
          <List className="size-4" />
          Detail Rute
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Semua tile raster Leaflet termuat (+ jeda transisi pudar) dan lapisan vektor
// MapLibre (penanda data-peta-vektor) "siap". Batas waktu supaya tile gagal
// tidak menggantung Bagikan selamanya.
async function tungguTileSiap(akar: HTMLElement, batasMs = 8000) {
  const mulai = Date.now();
  await jeda(150);
  while (Date.now() - mulai < batasMs) {
    const rasterSiap = [...akar.querySelectorAll<HTMLImageElement>("img.leaflet-tile")].every(
      (t) => t.complete && t.classList.contains("leaflet-tile-loaded")
    );
    const vektorSiap = [...akar.querySelectorAll<HTMLElement>("[data-peta-vektor]")].every((el) => el.dataset.petaVektor === "siap");
    if (rasterSiap && vektorSiap) break;
    await jeda(100);
  }
  await jeda(300);
}

/**
 * Siapkan peta di dalam `akar` untuk ditangkap: tunggu wadah peta ada, ukurannya
 * stabil (tata letak ganti), bingkai ulang rute (`bingkaiUlang`), lalu tile siap.
 */
export async function siapkanPetaTangkap(akar: HTMLElement, bingkaiUlang: () => void) {
  for (let i = 0; i < 40 && !akar.querySelector(".leaflet-container"); i++) await jeda(100);
  let lama = "";
  for (let i = 0, stabil = 0; i < 40 && stabil < 3; i++) {
    const r = akar.querySelector(".leaflet-container")?.getBoundingClientRect();
    const ukuran = r ? `${Math.round(r.width)}x${Math.round(r.height)}` : "";
    stabil = ukuran && ukuran === lama ? stabil + 1 : 0;
    lama = ukuran;
    await jeda(100);
  }
  bingkaiUlang();
  await duaBingkai();
  await tungguTileSiap(akar);
}

/** Render `akar` jadi PNG; simpul bertanda data-capture-hide dibuang. */
export async function tangkapAkar(akar: HTMLElement): Promise<Blob | null> {
  const { toBlob } = await import("html-to-image");
  return toBlob(akar, {
    pixelRatio: 2,
    filter: (node) => !(node instanceof Element && node.getAttribute(ATRIBUT_SEMBUNYI) === "true"),
  });
}

/** Tunggu sampai `siap()` benar, atau habis waktu (false). */
export async function tungguSampai(siap: () => boolean, batasMs = 10000): Promise<boolean> {
  const mulai = Date.now();
  while (Date.now() - mulai < batasMs) {
    if (siap()) return true;
    await jeda(40);
  }
  return false;
}
