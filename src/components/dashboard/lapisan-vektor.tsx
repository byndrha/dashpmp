"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect } from "react";
import { useMap } from "react-leaflet";
import { getVersion, setWorkerUrl, type StyleSpecification } from "maplibre-gl";
import { maplibreGL } from "@maplibre/maplibre-gl-leaflet";
import type { VektorTile } from "@/lib/map-styles";

// MapLibre v6 mencari worker-nya ("./maplibre-gl-worker.mjs") relatif dari
// skripnya sendiri — setelah dibundel Turbopack file itu tidak ada, worker
// gagal dibuat TANPA pesan error dan semua tile tertahan "loading" (peta
// kosong). Worker disajikan dari public/vendor (salinan
// node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs, file mandiri).
// Saat maplibre-gl di-upgrade: salin ulang file worker versi baru ke
// public/vendor/maplibre-gl-worker-<versi>.mjs — nama file memuat versi,
// jadi versi yang tak cocok langsung ketahuan (404) dan tidak di-cache basi.
setWorkerUrl(`/vendor/maplibre-gl-worker-${getVersion()}.mjs`);

// Gaya vektor Esri dimuat sekali per sesi lalu dipakai ulang semua peta.
const cacheGaya = new Map<string, Promise<StyleSpecification>>();

// Gaya Esri menunjuk sumbernya ke metadata VectorTileServer (bukan TileJSON
// yang dikenali MapLibre) — tiap sumber diganti pola URL tile langsung +
// zoom tile asli tertingginya (maxLOD), dibaca dari metadata server itu
// sendiri. Gaya Topografi (mode terang) punya 4 sumber sekaligus: jalan,
// basemap dunia, kontur, dan hillshade — masing-masing maxLOD-nya beda.
async function sumberTile(url: string): Promise<{ tiles: string[]; maxzoom: number }> {
  try {
    const r = await fetch(`${url}?f=json`, { signal: AbortSignal.timeout(BATAS_MUAT_MS) });
    const meta = (await r.json()) as { tiles?: string[]; maxLOD?: number };
    const tiles = meta.tiles?.length ? meta.tiles : ["tile/{z}/{y}/{x}.pbf"];
    return { tiles: tiles.map((t) => `${url}/${t}`), maxzoom: meta.maxLOD ?? 15 };
  } catch {
    return { tiles: [`${url}/tile/{z}/{y}/{x}.pbf`], maxzoom: 15 };
  }
}

function muatGaya(v: VektorTile): Promise<StyleSpecification> {
  let p = cacheGaya.get(v.styleUrl);
  if (!p) {
    p = fetch(v.styleUrl, { signal: AbortSignal.timeout(BATAS_MUAT_MS) })
      .then((r) => {
        if (!r.ok) throw new Error(`Gaya peta gagal dimuat (${r.status})`);
        return r.json() as Promise<StyleSpecification>;
      })
      .then(async (gaya) => {
        const sources = { ...gaya.sources };
        await Promise.all(
          Object.entries(sources).map(async ([kunci, sumber]) => {
            if (sumber.type === "vector" && "url" in sumber && sumber.url?.includes("/VectorTileServer")) {
              sources[kunci] = { type: "vector", ...(await sumberTile(sumber.url)) };
            }
          })
        );
        return { ...gaya, sources };
      });
    p.catch(() => cacheGaya.delete(v.styleUrl));
    cacheGaya.set(v.styleUrl, p);
  }
  return p;
}

// Batas tunggu peta vektor sampai event "load" (gaya + sprite + tile
// pertama). Di sebagian device (2026-12-09: mode Terang & Gelap sama-sama
// kosong) MapLibre tidak pernah selesai memuat TANPA melempar error — mis.
// worker gagal dibuat — sehingga tanpa batas waktu peta kosong selamanya.
const BATAS_MUAT_MS = 15_000;

// Lapisan peta dasar vektor (MapLibre GL) di dalam peta Leaflet. `onGagal`
// dipanggil bila gaya gagal dimuat, MapLibre gagal dibuat, atau peta tidak
// selesai dimuat dalam BATAS_MUAT_MS — pemanggil kembali ke tile raster
// (PetaTile juga mengingatnya untuk sisa sesi, lihat tandaiVektorRusak).
export function LapisanVektor({ vektor, onGagal }: { vektor: VektorTile; onGagal: () => void }) {
  const map = useMap();
  useEffect(() => {
    let batal = false;
    let lapisan: ReturnType<typeof maplibreGL> | null = null;
    let pengawas: ReturnType<typeof setTimeout> | null = null;
    const gagal = () => {
      if (batal) return;
      batal = true;
      if (pengawas) clearTimeout(pengawas);
      if (lapisan) {
        try {
          map.removeLayer(lapisan);
        } catch {
          // lapisan setengah jadi — abaikan, raster tetap dipasang
        }
        lapisan = null;
      }
      onGagal();
    };
    muatGaya(vektor)
      .then((style) => {
        if (batal) return;
        // preserveDrawingBuffer: kanvas WebGL tetap bisa dibaca html-to-image
        // (Bagikan Validasi Rute); tanpanya peta dasar tertangkap kosong.
        lapisan = maplibreGL({
          style,
          attributionControl: false,
          canvasContextAttributes: { contextType: "webgl2", preserveDrawingBuffer: true },
        });
        lapisan.addTo(map);
        // Penanda kesiapan untuk penangkap gambar (tungguPetaSiap):
        // "memuat" saat tile vektor diambil, "siap" saat peta idle.
        const wadah = lapisan.getContainer();
        const mm = lapisan.getMaplibreMap();
        wadah.dataset.petaVektor = "memuat";
        mm.on("dataloading", () => (wadah.dataset.petaVektor = "memuat"));
        mm.on("idle", () => (wadah.dataset.petaVektor = "siap"));
        pengawas = setTimeout(gagal, BATAS_MUAT_MS);
        mm.once("load", () => {
          if (pengawas) clearTimeout(pengawas);
        });
        mm.on("webglcontextlost", gagal);
      })
      .catch(gagal);
    return () => {
      batal = true;
      if (pengawas) clearTimeout(pengawas);
      if (lapisan) map.removeLayer(lapisan);
    };
    // onGagal sengaja tidak jadi dependensi (fungsi baru tiap render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, vektor.styleUrl]);
  return null;
}
