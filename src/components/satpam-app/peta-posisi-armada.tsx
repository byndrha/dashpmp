"use client";

// Peta kecil posisi armada saat ini (dialog Posisi di antrean satpam).
// Dimuat dinamis tanpa SSR dari inspeksi-panel — Leaflet butuh window.
import "leaflet/dist/leaflet.css";
import { MapContainer, Marker } from "react-leaflet";
import L from "leaflet";
import { useTheme } from "next-themes";
import { PetaTile } from "@/components/dashboard/peta-tile";
import { MapZoomControl } from "@/components/dashboard/map-controls";

// Ikon dari /public/leaflet (bukan CDN) — lihat peta-overview-map-content.
const ikon = L.icon({
  iconUrl: "/leaflet/marker-icon.png",
  iconRetinaUrl: "/leaflet/marker-icon-2x.png",
  shadowUrl: "/leaflet/marker-shadow.png",
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  shadowSize: [41, 41],
});

export default function PetaPosisiArmada({ lat, lng }: { lat: number; lng: number }) {
  const { resolvedTheme } = useTheme();
  return (
    // relative z-0: panel Leaflet (z-index s.d. 1000) tetap di dalam dialog.
    <div className="relative z-0 h-56 w-full overflow-hidden rounded-lg border">
      <MapContainer center={[lat, lng]} zoom={14} zoomControl={false} attributionControl={false} className="h-full w-full">
        <PetaTile mapStyle={resolvedTheme === "dark" ? "dark" : "light"} />
        <MapZoomControl className="top-2 left-2" />
        <Marker position={[lat, lng]} icon={ikon} />
      </MapContainer>
    </div>
  );
}
