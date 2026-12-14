// Ikon armada Leaflet bersama (Validasi Rute, posisi armada Aplikasi Satpam).
// Hanya diimpor dari modul peta yang dimuat tanpa SSR — Leaflet butuh window.
import L from "leaflet";

// Top-down truck (cargo box + cab), not a pin — the front (cab) points
// geographic north at bearingDeg=0 and rotates from there, so passing the
// route's own heading at the driver's nearest point makes the icon's front
// track the direction of travel rather than just marking a location.
export function truckIcon(bearingDeg: number, stale = false) {
  return L.divIcon({
    className: "",
    html: `<div style="width:28px;height:28px;transform:rotate(${bearingDeg}deg);transform-origin:50% 50%;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))">
      <svg viewBox="0 0 24 24" width="28" height="28">
        <rect x="7" y="10" width="10" height="12" rx="1.5" fill="${stale ? "#9ca3af" : "#2563eb"}" stroke="white" stroke-width="1.2" />
        <rect x="8.5" y="2" width="7" height="9" rx="1.5" fill="${stale ? "#6b7280" : "#1d4ed8"}" stroke="white" stroke-width="1.2" />
      </svg>
    </div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}
