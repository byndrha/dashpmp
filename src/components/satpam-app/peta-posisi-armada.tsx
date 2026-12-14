"use client";

// Peta kecil posisi armada saat ini (dialog Posisi di antrean satpam).
// Dimuat dinamis tanpa SSR dari inspeksi-panel — Leaflet butuh window.
import "leaflet/dist/leaflet.css";
import { MapContainer, Marker } from "react-leaflet";
import { useTheme } from "next-themes";
import { PetaTile } from "@/components/dashboard/peta-tile";
import { MapZoomControl } from "@/components/dashboard/map-controls";
import { truckIcon } from "@/components/dashboard/ikon-truk";

// Ikon armada sama dengan Validasi Rute: menghadap arah GPS (heading),
// abu-abu bila posisi sudah usang.
export default function PetaPosisiArmada({
  lat,
  lng,
  heading,
  usang,
}: {
  lat: number;
  lng: number;
  heading: number | null;
  usang: boolean;
}) {
  const { resolvedTheme } = useTheme();
  return (
    // relative z-0: panel Leaflet (z-index s.d. 1000) tetap di dalam dialog.
    <div className="relative z-0 h-56 w-full overflow-hidden rounded-lg border">
      <MapContainer center={[lat, lng]} zoom={14} zoomControl={false} attributionControl={false} className="h-full w-full">
        <PetaTile mapStyle={resolvedTheme === "dark" ? "dark" : "light"} />
        <MapZoomControl className="top-2 left-2" />
        <Marker position={[lat, lng]} icon={truckIcon(heading ?? 0, usang)} />
      </MapContainer>
    </div>
  );
}
