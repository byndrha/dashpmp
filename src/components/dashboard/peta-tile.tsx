"use client";

import { useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { TileLayer } from "react-leaflet";
import { TILE_SOURCES, type MapStyle } from "@/lib/map-styles";

// MapLibre GL (~800 KB) diunduh dinamis saat gaya vektor dipakai (Terang
// dan Gelap; Satelit tetap raster).
const LapisanVektor = dynamic(() => import("@/components/dashboard/lapisan-vektor").then((m) => m.LapisanVektor), {
  ssr: false,
});

// Dicek SEKALI per sesi lalu disimpan: getSnapshot dipanggil tiap render,
// dan setiap getContext membuat konteks WebGL baru — browser hanya
// mengizinkan ~16 sekaligus, sehingga konteks milik peta MapLibre sendiri
// ikut dibuang ("context lost", peta jadi kosong). Konteks uji juga
// langsung dilepas.
//
// Syarat MapLibre v6: WebGL2 (WebGL1 saja TIDAK cukup — dulu ikut diloloskan)
// dan Worker bertipe module (worker-nya file .mjs; browser lama tidak
// mendukung, lalu tile diam "memuat" tanpa error → peta kosong).
let webglTersedia: boolean | null = null;
function cekWebgl(): boolean {
  if (webglTersedia != null) return webglTersedia;
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2");
    webglTersedia = !!gl && dukungWorkerModule();
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webglTersedia = false;
  }
  return webglTersedia;
}

// Trik deteksi baku: browser yang mendukung { type: "module" } membaca
// properti `type` saat Worker dibuat; yang tidak, mengabaikannya.
function dukungWorkerModule(): boolean {
  let dibaca = false;
  try {
    const opsi = {
      get type() {
        dibaca = true;
        return "module" as const;
      },
    };
    new Worker("data:,", opsi).terminate();
  } catch {
    // sebagian browser melempar untuk URL data: — yang penting `dibaca`
  }
  return dibaca;
}

// Sekali vektor gagal di device ini (gaya tak termuat, MapLibre tak bisa
// dibuat, atau tidak selesai memuat dalam batas waktu), sisa sesi langsung
// memakai raster — tanpa menunggu batas waktu lagi di tiap peta/gaya.
let vektorRusak = false;
const pendengarVektor = new Set<() => void>();
function tandaiVektorRusak() {
  if (vektorRusak) return;
  vektorRusak = true;
  pendengarVektor.forEach((f) => f());
}
function langgananVektor(f: () => void) {
  pendengarVektor.add(f);
  return () => {
    pendengarVektor.delete(f);
  };
}
const langgananKosong = () => () => {};

// Lapisan peta dasar untuk gaya terpilih — dipakai semua peta Leaflet yang
// punya pengalih gaya, supaya sumber peta selalu seragam:
// - gaya vektor (Terang: Esri Open Basemap Topographic dengan relief +
//   kontur; Gelap: OpenStreetMap Streets Night Esri) lewat MapLibre GL;
//   tanpa WebGL atau bila gaya gagal dimuat → tile raster cadangan
//   (url/labelUrl) supaya peta tidak pernah kosong;
// - gaya raster: TileLayer + lapisan label terpisah bila ada.
// key={mapStyle}: instance baru per gaya, supaya Leaflet tidak mencoba
// memakai ulang tile antar server yang berbeda.
export function PetaTile({ mapStyle }: { mapStyle: MapStyle }) {
  const tile = TILE_SOURCES[mapStyle];
  const webgl = useSyncExternalStore(langgananKosong, cekWebgl, () => false);
  const rusak = useSyncExternalStore(langgananVektor, () => vektorRusak, () => false);

  if (tile.vektor && webgl && !rusak) {
    return <LapisanVektor key={mapStyle} vektor={tile.vektor} onGagal={tandaiVektorRusak} />;;
  }
  return (
    <>
      <TileLayer
        key={mapStyle}
        attribution={tile.attribution}
        url={tile.url}
        subdomains={tile.subdomains ?? "abc"}
        maxNativeZoom={tile.maxNativeZoom}
      />
      {tile.labelUrl && <TileLayer key={`${mapStyle}-label`} url={tile.labelUrl} maxNativeZoom={tile.maxNativeZoom} />}
    </>
  );
}
