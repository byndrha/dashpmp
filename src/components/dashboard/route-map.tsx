"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MapContainer, Marker, Popup, Polyline, CircleMarker, useMap, useMapEvents } from "react-leaflet";
import { PetaTile } from "@/components/dashboard/peta-tile";
import L from "leaflet";
import { truckIcon } from "@/components/dashboard/ikon-truk";
import { Gauge, Search, X } from "lucide-react";
import { ringkasKecepatan, AMBANG_BERGERAK_KMJ } from "@/lib/kecepatan-jejak";
import { formatJarakM, type BerhentiTerklasifikasi } from "@/lib/klasifikasi-berhenti";
import { BATAS_NGEBUT_KMJ, type AnalisisJejak, type MasalahTujuan } from "@/lib/analisis-jejak";
import type { KelompokMitra } from "@/lib/kesimpulan/penjualan";
// Hanya tipe (tanpa impor runtime) supaya tidak ada siklus dengan panel Kesimpulan.
import type { PenandaPenjualan } from "@/components/dashboard/penjualan-pengiriman";
import { PopupPenandaPenjualan } from "@/components/dashboard/popup-penanda-penjualan";
import { PopupDiLuarRute, PopupDugaanDrop, type PerbaruiTitikMitra } from "@/components/dashboard/popup-perbarui-titik";
import {
  WARNA_JENIS_BERHENTI,
  LABEL_JENIS_BERHENTI,
  WARNA_KANDIDAT_DROP,
  WARNA_KELUAR_JALUR,
  keteranganBerhenti,
  type FokusPeta,
} from "@/components/dashboard/log-pergerakan";
import type { MapStyle } from "@/lib/map-styles";
import { MapStyleSwitcher, MapZoomControl, MapAttribution } from "@/components/dashboard/map-controls";
import { formatRelativeTime, formatTime } from "@/lib/format";
import type { JadwalDetailRow } from "@/lib/queries/pengiriman-jadwal";
import type { JejakAktual } from "@/lib/queries/jejak-armada";

// Status lapisan "rute aktual" (riwayat GPS provider) — dimuat terpisah oleh
// pemanggil setelah peta tampil, jadi peta tidak pernah menunggunya.
export type JejakPeta =
  | { keadaan: "memuat" }
  | { keadaan: "gagal"; pesan: string }
  | { keadaan: "siap"; data: JejakAktual };

const LABEL_SUMBER_JEJAK = { solofleet: "SoloFleet", hino: "Hino Connect", driver: "Aplikasi Driver" } as const;
const WARNA_AKTUAL = "#ea580c";
const WARNA_RENCANA = "#2563eb";

// Animasi alur: dash SVG yang bergeser maju searah urutan titik garis
// (stroke-dashoffset negatif = bergerak ke ujung garis). Jarak geser per
// putaran harus sama dengan panjang pola dashArray masing-masing kelas.
const CSS_ALUR = `
.alur-rute { animation: alur-rute 1.1s linear infinite; }
.alur-rute-putus { animation: alur-rute-putus 0.9s linear infinite; }
@keyframes alur-rute { to { stroke-dashoffset: -20; } }
@keyframes alur-rute-putus { to { stroke-dashoffset: -14; } }
@media (prefers-reduced-motion: reduce) { .alur-rute, .alur-rute-putus { animation: none; } }
`;

const ikonPanahCache = new Map<string, L.DivIcon>();
function ikonPanah(sudut: number, warna: string): L.DivIcon {
  const bulat = Math.round(sudut / 5) * 5;
  const kunci = `${bulat}|${warna}`;
  let ikon = ikonPanahCache.get(kunci);
  if (!ikon) {
    ikon = L.divIcon({
      className: "",
      html: `<svg viewBox="0 0 12 12" width="14" height="14" style="transform:rotate(${bulat}deg);filter:drop-shadow(0 0 1px rgba(255,255,255,.95))"><path d="M3 2 L9 6 L3 10" fill="none" stroke="${warna}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
      iconSize: [14, 14],
      iconAnchor: [7, 7],
    });
    ikonPanahCache.set(kunci, ikon);
  }
  return ikon;
}

// Panah arah (chevron) di sepanjang garis, berjarak tetap dalam PIKSEL layar
// — dihitung ulang tiap zoom supaya tidak menumpuk saat diperkecil dan tidak
// terlalu jarang saat diperbesar.
function PanahArah({ titik, warna, jarakPx }: { titik: [number, number][]; warna: string; jarakPx: number }) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  const panah = useMemo(() => {
    const hasil: { pos: L.LatLng; sudut: number }[] = [];
    if (titik.length < 2) return hasil;
    const px = titik.map(([lat, lng]) => map.project(L.latLng(lat, lng), zoom));
    let menuju = jarakPx / 2;
    for (let i = 1; i < px.length && hasil.length < 200; i++) {
      const a = px[i - 1];
      const b = px[i];
      const panjang = a.distanceTo(b);
      if (panjang === 0) continue;
      const sudut = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
      while (menuju <= panjang && hasil.length < 200) {
        const f = menuju / panjang;
        hasil.push({ pos: map.unproject(L.point(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f), zoom), sudut });
        menuju += jarakPx;
      }
      menuju -= panjang;
    }
    return hasil;
  }, [map, titik, zoom, jarakPx]);
  return (
    <>
      {panah.map((p, i) => (
        <Marker key={i} position={p.pos} icon={ikonPanah(p.sudut, warna)} interactive={false} keyboard={false} />
      ))}
    </>
  );
}

// Garis rute + panah arah + lapisan titik putih yang mengalir searah rute.
// `putus` = gaya rencana saat rute aktual ikut tampil (garis putus-putus
// tipis yang alirannya dianimasikan langsung, tanpa lapisan titik).
function GarisRute({ titik, warna, putus = false }: { titik: [number, number][]; warna: string; putus?: boolean }) {
  return (
    <>
      {putus ? (
        <Polyline
          positions={titik}
          pathOptions={{ color: warna, weight: 3, opacity: 0.7, dashArray: "6 8", className: "alur-rute-putus" }}
        />
      ) : (
        <>
          <Polyline positions={titik} pathOptions={{ color: warna, weight: 4, opacity: 0.9 }} />
          <Polyline
            positions={titik}
            interactive={false}
            pathOptions={{ color: "#ffffff", weight: 2.5, opacity: 0.85, dashArray: "2 18", lineCap: "round", className: "alur-rute" }}
          />
        </>
      )}
      <PanahArah titik={titik} warna={warna} jarakPx={putus ? 110 : 90} />
    </>
  );
}

// Truck marker input. `source` says where the ping came from (driver app or
// the armada's GPS tracker) and `recordedAt` (ISO) when — both optional so
// older callers that only pass coordinates keep working.
export interface TruckPosition {
  latitude: number;
  longitude: number;
  heading?: number | null;
  recordedAt?: string;
  source?: "driver" | "hino" | "solofleet";
}

const SOURCE_LABELS: Record<NonNullable<TruckPosition["source"]>, string> = {
  driver: "Aplikasi Driver",
  hino: "GPS Hino Connect",
  solofleet: "GPS SoloFleet",
};

// A ping older than this is drawn grey and flagged "(lama)" — an armada
// tracker only updates while the GPS Kendaraan sync runs, so a stale
// position must not look like a live one.
const STALE_MS = 15 * 60 * 1000;

const pabrikIcon = L.divIcon({
  className: "",
  html: '<div style="background:#ea580c;width:16px;height:16px;border-radius:9999px;border:2px solid white;box-shadow:0 0 0 1px rgba(0,0,0,.35)"></div>',
  iconSize: [16, 16],
  iconAnchor: [8, 8],
});

function stopIcon(order: number) {
  return L.divIcon({
    className: "",
    html: `<div style="background:#16a34a;color:white;width:22px;height:22px;border-radius:9999px;border:2px solid white;box-shadow:0 0 0 1px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:600;font-family:sans-serif">${order}</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

// Penanda Penjualan (Kesimpulan Pengiriman): mitra sekitar rute yang belum
// pesan — warna per kelompok, prioritas tinggi (telat pesan / tidur) lebih
// besar & tegas — dan calon mitra Overture (ikon toko abu-abu).
const GAYA_KELOMPOK: Record<KelompokMitra, { warna: string; ukuran: number; label: string }> = {
  telat_pesan: { warna: "#e11d48", ukuran: 18, label: "Telat pesan" },
  tidur: { warna: "#d97706", ukuran: 18, label: "Tidur" },
  belum_pernah: { warna: "#0284c7", ukuran: 15, label: "Belum pernah pesan" },
  belum_jadwal: { warna: "#94a3b8", ukuran: 12, label: "Belum jadwal pesan" },
};
const ikonMitraCache = new Map<KelompokMitra, L.DivIcon>();
// Bentuk PIN TETES (ujung tajam ke bawah, bintik putih di tengah) — sengaja
// beda dari lingkaran singgah GPS armada: warnanya bertabrakan (Telat pesan
// merah ≈ "Di luar rute", Tidur oranye = "Berhenti di jalur").
function ikonMitra(k: KelompokMitra): L.DivIcon {
  let ikon = ikonMitraCache.get(k);
  if (!ikon) {
    const { warna, ukuran: s } = GAYA_KELOMPOK[k];
    const tegas = s >= 18;
    const bintik = Math.round(s * 0.36);
    // Kotak s×s bersudut tajam kiri-bawah diputar −45° → ujung tepat di bawah
    // pusat sejauh s·√2/2; jangkar diletakkan di ujung itu.
    const ujung = Math.round((s * Math.SQRT2) / 2);
    ikon = L.divIcon({
      className: "",
      html: `<div style="width:${s}px;height:${s}px;background:${warna};border-radius:50% 50% 50% 0;transform:rotate(-45deg);border:2px solid white;box-sizing:border-box;box-shadow:0 0 0 ${tegas ? 1.5 : 1}px ${tegas ? warna + "88" : "rgba(0,0,0,.3)"},0 2px 3px rgba(0,0,0,.35);opacity:${k === "belum_jadwal" ? 0.9 : 1};display:flex;align-items:center;justify-content:center"><div style="width:${bintik}px;height:${bintik}px;border-radius:9999px;background:white"></div></div>`,
      iconSize: [s, s],
      iconAnchor: [s / 2, s / 2 + ujung],
      popupAnchor: [0, -ujung],
    });
    ikonMitraCache.set(k, ikon);
  }
  return ikon;
}
const ikonCalon = L.divIcon({
  className: "",
  html: `<div style="background:#6b7280;width:18px;height:18px;border-radius:5px;border:1.5px solid white;box-shadow:0 0 0 1px rgba(0,0,0,.3);display:flex;align-items:center;justify-content:center">
    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l1.5-5h15L21 9"/><path d="M4 9v11h16V9"/><path d="M9 20v-6h6v6"/></svg>
  </div>`,
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});

// Driver (ponsel Aplikasi Driver) digambar sebagai orang, BUKAN kendaraan:
// posisi kendaraan hanya dari GPS armada (SoloFleet/Hino) — ponsel driver bisa
// saja tidak sedang di dalam truk.
function driverIcon(stale = false) {
  const isi = stale ? "#9ca3af" : "#0d9488";
  return L.divIcon({
    className: "",
    html: `<div style="width:26px;height:26px;border-radius:50%;background:${isi};border:2px solid white;box-sizing:border-box;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 3px rgba(0,0,0,.45)">
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="white" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="7.5" r="3.5" fill="white" stroke="none" />
        <path d="M5 21v-1.5a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6V21" />
      </svg>
    </div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    popupAnchor: [0, -13],
  });
}

// Nearest-segment heading: finds the route polyline segment whose midpoint
// is closest to the driver's current position, then returns that segment's
// compass bearing. A single GPS ping has no bearing of its own (no prior
// point to compare against) — the route geometry itself stands in for
// "which way is the truck facing" between 10-second polls, matching what
// the driver-app design settled on (bearing from route, not from position
// history).
function bearingToNearestSegment(position: [number, number], route: [number, number][]): number {
  if (route.length < 2) return 0;
  let bestDistSq = Infinity;
  let bestBearing = 0;
  for (let i = 0; i < route.length - 1; i++) {
    const [lat1, lng1] = route[i];
    const [lat2, lng2] = route[i + 1];
    const midLat = (lat1 + lat2) / 2;
    const midLng = (lng1 + lng2) / 2;
    const distSq = (position[0] - midLat) ** 2 + (position[1] - midLng) ** 2;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      const toRad = (d: number) => (d * Math.PI) / 180;
      const dLng = toRad(lng2 - lng1);
      const y = Math.sin(dLng) * Math.cos(toRad(lat2));
      const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng);
      bestBearing = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    }
  }
  return bestBearing;
}

type Stop = JadwalDetailRow & { Latitude: number; Longitude: number };

// Keeps the map framed on the whole route (pabrik + every stop + the
// actual road geometry, not just the straight lines between markers) —
// without this, MapContainer's own fixed center/zoom={12} only happens to
// show the whole route by coincidence, and a route with far-flung stops
// (e.g. a Pacitan-area run, ~50-60km from the Ponorogo pabrik) gets several
// markers cut off past the initial viewport. Re-fits whenever the route's
// own data changes, plus whenever refitTrigger is bumped — the latter lets
// a caller (route-validation-dialog.tsx's "Bagikan") force an immediate,
// un-animated re-fit right before a screenshot, overriding any manual
// pan/zoom so a shared image always shows the entire route.
function FitBounds({
  pabrik,
  stops,
  routePoints,
  refitTrigger,
  ruangKiri,
  ruangBawah,
}: {
  pabrik: { latitude: number; longitude: number };
  stops: Stop[];
  routePoints: [number, number][] | undefined;
  refitTrigger: number;
  ruangKiri: number;
  ruangBawah: number;
}) {
  const map = useMap();
  useEffect(() => {
    const points: [number, number][] = [
      [pabrik.latitude, pabrik.longitude],
      ...stops.map((s): [number, number] => [s.Latitude, s.Longitude]),
      ...(routePoints ?? []),
    ];
    if (points.length === 0) return;
    // Ukuran wadah bisa berubah sejak peta dibuat (mis. wadah tangkapan
    // Bagikan yang meregang setelah tata letak selesai) — tanpa ini
    // fitBounds memakai ukuran lama dan rute terpotong di tepi.
    map.invalidateSize({ animate: false });
    // Ruang kiri/bawah = area peta yang tertutup panel melayang (Validasi
    // Rute mode melayang) — rute dibingkai di area yang benar-benar terlihat.
    map.fitBounds(L.latLngBounds(points), {
      paddingTopLeft: [32 + ruangKiri, 32],
      paddingBottomRight: [32, 32 + ruangBawah],
      maxZoom: 15,
      animate: false,
    });
    // stops/routePoints are new array references most renders — keyed on
    // stop identity + point count instead so this only re-fits when the
    // route's actual data changes (or refitTrigger is bumped on purpose),
    // not on every unrelated re-render (which would fight a manual pan/zoom).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pabrik.latitude, pabrik.longitude, stops.map((s) => s.JadwalDetailID).join(","), routePoints?.length, refitTrigger, ruangKiri, ruangBawah]);
  return null;
}

// Searches among this route's own stops (by CustomerName) rather than a
// general address search — same "find the one I'm looking for and jump to
// it" role as mitra-locations-map.tsx's MitraSearchBox, just scoped to one
// route's stop list instead of every mitra on the map.
function StopSearchBox({ stops, onSelect }: { stops: Stop[]; onSelect: (stop: Stop) => void }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  const matches = query.trim()
    ? stops.filter((s) => s.CustomerName.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 8)
    : [];

  return (
    <div className="absolute bottom-[calc(var(--ruang-bawah,0px)+var(--tinggi-label-posisi,0px)+0.5rem)] left-[calc(var(--ruang-kiri,0px)+0.5rem)] z-1000 flex w-56 max-w-[calc(100%-1rem)] flex-col-reverse gap-1">
      <div className="flex items-center gap-1.5 rounded-md border border-white/15 bg-popover/85 dark:bg-popover/70 px-2 py-1.5 shadow-lg ring-1 ring-inset ring-white/5 backdrop-blur-[1px] backdrop-saturate-150">
        <Search className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder="Cari mitra di rute..."
          className="w-full min-w-0 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setOpen(false);
            }}
          >
            <X className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        )}
      </div>
      {open && matches.length > 0 && (
        <div className="max-h-48 overflow-y-auto rounded-md bg-card/95 shadow-md ring-1 ring-foreground/10 backdrop-blur-sm">
          {matches.map((s) => (
            <button
              key={s.JadwalDetailID}
              type="button"
              onClick={() => {
                onSelect(s);
                setQuery(s.CustomerName);
                setOpen(false);
              }}
              className="flex w-full flex-col items-start px-2 py-1.5 text-left text-xs hover:bg-accent"
            >
              <span className="truncate font-medium">
                {/* Nomor tampil = nomor penanda peta (mulai 1), bukan Urutan mentah (mulai 0). */}
                #{stops.indexOf(s) + 1} {s.CustomerName}
              </span>
              <span className="text-[11px] text-muted-foreground">{s.Wilayah}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function RouteMap({
  pabrik,
  stops,
  geometry,
  refitTrigger = 0,
  armadaPosition = null,
  driverPosition = null,
  jejak = null,
  ruangKiri = 0,
  ruangBawahKanan = 0,
  ruangBawah = 0,
  penuh = false,
  fokusBerhenti = null,
  analisis = null,
  penandaPenjualan,
  perbaruiTitik,
}: {
  pabrik: { latitude: number; longitude: number };
  stops: (JadwalDetailRow & { Latitude: number; Longitude: number })[];
  // Raw GeoJSON [lng, lat] pairs from MultiPointRoute — flipped to Leaflet's
  // [lat, lng] here, the only place in this feature that cares about the
  // difference.
  geometry: [number, number][] | null;
  // Bump to force an immediate, un-animated bounds re-fit — see FitBounds.
  refitTrigger?: number;
  // Live driver GPS, polled by the caller every 10s once "Mulai Muat" is
  // done — null hides the marker entirely (not yet loading, no ping ever
  // received, or the caller hasn't started polling yet). Deliberately left
  // out of FitBounds below: re-framing the whole map on every 10s ping
  // would fight any manual pan/zoom and jump the view around as the truck
  // moves, when the point is to watch it move within a fixed frame.
  driverPosition?: TruckPosition | null;
  // Posisi kendaraan dari GPS armada (SoloFleet/Hino) — satu-satunya sumber
  // ikon truk. Null = armada tanpa GPS / belum berangkat.
  armadaPosition?: TruckPosition | null;
  // Rute yang benar-benar ditempuh (null = tidak ditampilkan sama sekali,
  // mis. armada belum berangkat).
  jejak?: JejakPeta | null;
  // Mode melayang Validasi Rute: lebar panel kiri & tinggi kotak kanan-bawah
  // yang menutupi peta (px) — kontrol peta & pembingkaian rute menghindarinya.
  ruangKiri?: number;
  ruangBawahKanan?: number;
  // Tinggi kotak yang menempel di dasar peta (mis. Bukti Cek Berangkat/
  // Datang) — pencarian & atribusi naik di atasnya.
  ruangBawah?: number;
  // Peta mengisi tinggi induknya penuh (bukan minimal 320px).
  penuh?: boolean;
  // Diklik dari Log Pergerakan di panel dialog: peta melompat ke titik
  // berhenti ini (dicocokkan lewat `mulai`). `n` berubah tiap klik supaya
  // klik ulang baris yang sama tetap memicu lompatan.
  fokusBerhenti?: (FokusPeta & { n: number }) | null;
  // Analisis jejak GPS (dihitung pemanggil, dipakai bersama daftar tujuan).
  analisis?: AnalisisJejak | null;
  // Peluang penjualan dari panel Kesimpulan Pengiriman (mitra sekitar
  // belum pesan & calon mitra Overture).
  penandaPenjualan?: PenandaPenjualan[];
  // Popup "Dugaan lokasi drop" bisa memindahkan titik mitra tujuan yang
  // dipilih ke titik singgah itu. Tanpa prop ini popup hanya informasi.
  perbaruiTitik?: PerbaruiTitikMitra;
}) {
  const jejakAda = jejak?.keadaan === "siap" && jejak.data.status === "ada" ? jejak.data : null;
  // Sakelar legenda — keduanya tampil secara bawaan.
  const [tampilRencana, setTampilRencana] = useState(true);
  const [tampilAktual, setTampilAktual] = useState(true);
  const jejakSiap = jejakAda && tampilAktual ? jejakAda : null;
  const polylinePositions: [number, number][] | undefined = geometry?.map(([lng, lat]) => [lat, lng]);
  const mapRef = useRef<L.Map | null>(null);
  const markerRefs = useRef<Map<number, L.Marker>>(new Map());
  const [mapStyle, setMapStyle] = useState<MapStyle>("light");
  const armadaBearing = armadaPosition?.heading != null ? armadaPosition.heading : armadaPosition && polylinePositions ? bearingToNearestSegment([armadaPosition.latitude, armadaPosition.longitude], polylinePositions) : 0;

  // Re-evaluated every 30s so a ping ages into "(lama)" and its relative
  // time keeps counting even between position updates.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const labelPosisi = (p: TruckPosition | null) => {
    if (!p?.source) return { label: null, lama: false };
    const umur = p.recordedAt ? now - new Date(p.recordedAt).getTime() : null;
    const lama = umur != null && umur > STALE_MS;
    return {
      label: `${SOURCE_LABELS[p.source]}${p.recordedAt ? ` · ${formatRelativeTime(p.recordedAt, new Date(now))}` : ""}${lama ? " (lama)" : ""}`,
      lama,
    };
  };
  const { label: positionLabel, lama: isStale } = labelPosisi(armadaPosition);
  const { label: driverLabel, lama: driverLama } = labelPosisi(driverPosition);

  function handleSelectStop(stop: Stop) {
    mapRef.current?.flyTo([stop.Latitude, stop.Longitude], 15);
    markerRefs.current.get(stop.JadwalDetailID)?.openPopup();
  }

  // Singgah GPS: bongkar di mitra digabung ke popup mitranya; sisanya
  // (pabrik / di jalur / di luar rute / dugaan lokasi drop) tampil sebagai
  // lingkaran berwarna — sama persis dengan catatan di daftar tujuan.
  const bongkarPerTujuan = analisis?.bongkarPerTujuan ?? new Map<number, BerhentiTerklasifikasi[]>();
  const lingkaranRefs = useRef<Map<string, L.CircleMarker>>(new Map());

  useEffect(() => {
    if (!fokusBerhenti) return;
    const f = fokusBerhenti;
    mapRef.current?.flyTo([f.lat, f.lng], 16);
    // Popup dibuka setelah lompatan selesai supaya tidak tertutup animasi.
    const t = setTimeout(() => {
      const b = f.mulai ? analisis?.berhenti.find((x) => x.mulai === f.mulai) : undefined;
      if (b?.jenis === "bongkar" && b.tujuan) markerRefs.current.get(b.tujuan.id)?.openPopup();
      else if (b) lingkaranRefs.current.get(b.mulai)?.openPopup();
      else if (f.tujuanId != null) markerRefs.current.get(f.tujuanId)?.openPopup();
    }, 400);
    return () => clearTimeout(t);
    // Hanya saat diklik (n berubah), bukan tiap analisis dihitung ulang.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fokusBerhenti?.n]);

  // h-full juga di luar mode penuh: wadah peta tangkapan Bagikan meregang
  // (flex-1) setinggi daftar tujuan; minHeight 320 tetap berlaku bila
  // wadahnya bertinggi auto.
  return (
    <div
      className="relative z-0 h-full"
      style={
        {
          "--ruang-kiri": `${ruangKiri}px`,
          "--ruang-bawah-kanan": `${ruangBawahKanan}px`,
          "--ruang-bawah": `${ruangBawah}px`,
          // Label "Posisi armada" duduk di bawah kotak pencarian.
          "--tinggi-label-posisi": positionLabel ? "30px" : "0px",
        } as React.CSSProperties
      }
    >
      <style>{CSS_ALUR}</style>
      <MapContainer
        ref={mapRef}
        center={[pabrik.latitude, pabrik.longitude]}
        zoom={12}
        scrollWheelZoom
        zoomControl={false}
        attributionControl={false}
        style={{ height: "100%", minHeight: penuh ? 0 : 320, width: "100%", borderRadius: penuh ? 0 : "var(--radius-lg)" }}
      >
        {/* key={mapStyle} forces a fresh TileLayer instance per style so
            Leaflet doesn't try to diff/reuse tiles across completely
            different tile servers. */}
        <PetaTile mapStyle={mapStyle} />
        <FitBounds
          pabrik={pabrik}
          stops={stops}
          routePoints={jejakSiap ? [...(polylinePositions ?? []), ...jejakSiap.titik] : polylinePositions}
          refitTrigger={refitTrigger}
          ruangKiri={ruangKiri}
          ruangBawah={ruangBawah + ruangBawahKanan}
        />
        <MapZoomControl className="top-2 left-[calc(var(--ruang-kiri,0px)+0.5rem)]" />
        <Marker position={[pabrik.latitude, pabrik.longitude]} icon={pabrikIcon} />
        {stops.map((s, i) => (
          <Marker
            key={s.JadwalDetailID}
            position={[s.Latitude, s.Longitude]}
            icon={stopIcon(i + 1)}
            ref={(instance) => {
              if (instance) markerRefs.current.set(s.JadwalDetailID, instance);
              else markerRefs.current.delete(s.JadwalDetailID);
            }}
          >
            <Popup>
              <strong>
                #{i + 1} {s.CustomerName}
              </strong>
              <br />
              {s.Wilayah}
              {/* Berhenti GPS dalam radius toleransi mitra = tiba & bongkar
                  di sini — satu popup, bukan penanda terpisah. */}
              {jejakSiap &&
                ((bongkarPerTujuan.get(s.JadwalDetailID) ?? []).length > 0 ? (
                  (bongkarPerTujuan.get(s.JadwalDetailID) ?? []).map((b) => (
                    <span key={b.mulai} className="mt-1 block" style={{ color: "#059669" }}>
                      Tiba &amp; bongkar {formatTime(b.mulai)}–{formatTime(b.selesai)} · {b.menit} mnt
                      {b.jarakTujuanM != null && (
                        <span style={{ color: "#6b7280" }}> (±{formatJarakM(b.jarakTujuanM)})</span>
                      )}
                    </span>
                  ))
                ) : (
                  <span className="mt-1 block" style={{ color: "#6b7280" }}>
                    Belum terdeteksi berhenti di lokasi ini
                  </span>
                ))}
              {jejakSiap &&
                (analisis?.masalahPerTujuan.get(s.JadwalDetailID) ?? []).map((m) => (
                  <span key={m.jenis} className="mt-1 block" style={{ color: m.jenis === "drop_meleset" ? WARNA_KANDIDAT_DROP : "#d97706" }}>
                    {ringkasMasalah(m)}
                  </span>
                ))}
            </Popup>
          </Marker>
        ))}
        {/* Saat jejak aktual ada, rencana menjadi garis putus-putus tipis
            di bawahnya supaya penyimpangan rute terlihat jelas. */}
        {/* key berganti bersama gaya: className path Leaflet hanya dipasang
            saat dibuat, jadi ganti gaya = pasang ulang garisnya. */}
        {polylinePositions && tampilRencana && (
          <GarisRute key={jejakSiap ? "rencana-putus" : "rencana"} titik={polylinePositions} warna={WARNA_RENCANA} putus={!!jejakSiap} />
        )}
        {jejakSiap && <GarisRute titik={jejakSiap.titik} warna={WARNA_AKTUAL} />}
        {/* Bagian jejak yang keluar dari jalur rencana — merah di atas garis aktual. */}
        {jejakSiap &&
          analisis?.segmenKeluar.map((seg, i) => (
            <Polyline key={i} positions={seg} pathOptions={{ color: WARNA_KELUAR_JALUR, weight: 5, opacity: 0.85 }} />
          ))}
        {jejakSiap &&
          analisis?.berhentiPeta.map((b) => {
            const dropUntuk = analisis.kandidatDrop.get(b.mulai);
            const warna = dropUntuk ? WARNA_KANDIDAT_DROP : WARNA_JENIS_BERHENTI[b.jenis];
            const tegas = !!dropUntuk || b.jenis === "menyimpang";
            return (
              <CircleMarker
                key={b.mulai}
                ref={(inst) => {
                  if (inst) lingkaranRefs.current.set(b.mulai, inst);
                  else lingkaranRefs.current.delete(b.mulai);
                }}
                center={[b.lat, b.lng]}
                radius={tegas ? Math.min(12, 7 + b.menit / 10) : Math.min(10, 5 + b.menit / 10)}
                pathOptions={{
                  color: dropUntuk ? "#ddd6fe" : b.jenis === "menyimpang" ? "#fecaca" : "white",
                  weight: tegas ? 3 : 2,
                  fillColor: warna,
                  fillOpacity: 0.95,
                }}
              >
                <Popup minWidth={256} className={dropUntuk || b.jenis === "menyimpang" ? "popup-dash" : undefined}>
                  {dropUntuk ? (
                    <PopupDugaanDrop
                      lat={b.lat}
                      lng={b.lng}
                      waktu={`${formatTime(b.mulai)}–${formatTime(b.selesai)} · ${b.menit} mnt`}
                      dugaan={dropUntuk}
                      jarakPinM={jarakSederhanaM(b, dropUntuk)}
                      warna={warna}
                      perbarui={perbaruiTitik}
                    />
                  ) : b.jenis === "menyimpang" ? (
                    <PopupDiLuarRute
                      lat={b.lat}
                      lng={b.lng}
                      waktu={`${formatTime(b.mulai)}–${formatTime(b.selesai)} · ${b.menit} mnt`}
                      jarakRencanaM={b.jarakRencanaM}
                      warna={warna}
                      perbarui={perbaruiTitik}
                    />
                  ) : (
                    <>
                      <strong style={{ color: warna }}>{LABEL_JENIS_BERHENTI[b.jenis]}</strong>
                      <br />
                      {formatTime(b.mulai)}–{formatTime(b.selesai)} · {b.menit} menit
                      <br />
                      <span style={{ color: "#6b7280" }}>{keteranganBerhenti(b)}</span>
                    </>
                  )}
                </Popup>
              </CircleMarker>
            );
          })}
        {/* Di bawah penanda tujuan (zIndexOffset negatif) supaya nomor urut tetap terbaca. */}
        {penandaPenjualan?.map((p) => (
          <Marker
            key={`${p.jenis}-${p.id}`}
            position={[p.lat, p.lng]}
            icon={p.jenis === "calon" ? ikonCalon : ikonMitra(p.kelompok ?? "belum_jadwal")}
            zIndexOffset={-500}
          >
            <Popup>
              <PopupPenandaPenjualan
                p={p}
                warna={GAYA_KELOMPOK[p.kelompok ?? "belum_jadwal"].warna}
                labelKelompok={GAYA_KELOMPOK[p.kelompok ?? "belum_jadwal"].label}
              />
            </Popup>
          </Marker>
        ))}
        {driverPosition && (
          <Marker position={[driverPosition.latitude, driverPosition.longitude]} icon={driverIcon(driverLama)} zIndexOffset={900}>
            {driverLabel && (
              <Popup>
                <strong>Driver</strong>
                <br />
                {driverLabel}
              </Popup>
            )}
          </Marker>
        )}
        {armadaPosition && (
          <Marker position={[armadaPosition.latitude, armadaPosition.longitude]} icon={truckIcon(armadaBearing, isStale)} zIndexOffset={1000}>
            {positionLabel && (
              <Popup>
                <strong>Armada</strong>
                <br />
                {positionLabel}
              </Popup>
            )}
          </Marker>
        )}
      </MapContainer>

      {positionLabel && (
        <div
          className={`absolute bottom-[calc(var(--ruang-bawah,0px)+0.5rem)] left-[calc(var(--ruang-kiri,0px)+0.5rem)] z-1000 max-w-[calc(100%-1rem)] rounded-md px-2 py-1 text-[11px] font-medium shadow-md ring-1 ring-foreground/10 ${
            isStale ? "bg-amber-500/90 text-white backdrop-blur-sm" : "border border-white/15 bg-popover/85 dark:bg-popover/70 backdrop-blur-[1px] backdrop-saturate-150"
          }`}
        >
          Posisi armada: {positionLabel}
        </div>
      )}
      {jejak && (
        <div className="absolute top-12 right-2 z-1000 flex max-w-[calc(100%-1rem)] flex-col items-end gap-1">
          <KeteranganJejak
            jejak={jejak}
            jumlahSinggah={analisis?.berhentiPeta.length ?? 0}
            adaKeluarJalur={(analisis?.segmenKeluar.length ?? 0) > 0}
            tampilRencana={tampilRencana}
            onTampilRencana={setTampilRencana}
            tampilAktual={tampilAktual}
            onTampilAktual={setTampilAktual}
          />
          {jejakAda && <KotakKecepatan jejak={jejakAda} />}
        </div>
      )}
      <StopSearchBox stops={stops} onSelect={handleSelectStop} />
      <MapStyleSwitcher mapStyle={mapStyle} onChange={setMapStyle} className="top-2 right-2" />
      <MapAttribution className="right-2 bottom-[calc(var(--ruang-bawah,0px)+var(--ruang-bawah-kanan,0px)+0.5rem)]" />
    </div>
  );
}

// Sakelar kecil di legenda (role="switch").
function Sakelar({
  nyala,
  onUbah,
  label,
  children,
}: {
  nyala: boolean;
  onUbah: (v: boolean) => void;
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={nyala}
      aria-label={label}
      onClick={() => onUbah(!nyala)}
      className="flex w-full items-center gap-1.5 rounded px-0.5 py-0.5 text-left hover:bg-muted/60"
    >
      <span
        className={`relative inline-flex h-3.5 w-6 shrink-0 items-center rounded-full transition-colors ${nyala ? "bg-primary" : "bg-muted-foreground/30"}`}
      >
        <span
          className={`absolute size-2.5 rounded-full bg-white shadow-sm transition-transform ${nyala ? "translate-x-3" : "translate-x-0.5"}`}
        />
      </span>
      <span className={`flex min-w-0 items-center gap-1.5 ${nyala ? "" : "opacity-50"}`}>{children}</span>
    </button>
  );
}

function jarakSederhanaM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  return L.latLng(a.lat, a.lng).distanceTo(L.latLng(b.lat, b.lng));
}

function ringkasMasalah(m: MasalahTujuan): string {
  switch (m.jenis) {
    case "drop_meleset":
      return `Titik drop diragukan — singgah ${formatJarakM(m.jarakM)} ke arah ${m.arah} (${formatTime(m.kandidat.mulai)}, ${m.kandidat.menit} mnt)`;
    case "pin_di_pabrik":
      return `Titik mitra di area pabrik (±${formatJarakM(m.jarakM)})`;
    case "hanya_melintas":
      return `Hanya melintas ±${formatJarakM(m.jarakM)} tanpa singgah`;
    case "tidak_didatangi":
      return `Tidak didatangi (terdekat ${formatJarakM(m.jarakM)})`;
    case "bongkar_lama":
      return `Singgah lama ${m.menit} mnt`;
  }
}

// Kotak kecepatan di bawah keterangan garis: kecepatan terkini (selama
// perjalanan berlangsung), rata-rata saat berjalan (berhenti tidak
// dihitung — lib/kecepatan-jejak.ts) dan tertinggi.
function KotakKecepatan({ jejak }: { jejak: JejakAktual }) {
  const r = useMemo(() => ringkasKecepatan(jejak), [jejak]);
  if (!r) return null;
  const kmj = (v: number) => `${Math.round(v).toLocaleString("id-ID")} km/j`;
  const durasi =
    r.menitBergerak != null
      ? r.menitBergerak >= 60
        ? `${Math.floor(r.menitBergerak / 60)} j ${r.menitBergerak % 60} mnt`
        : `${r.menitBergerak} mnt`
      : null;
  const baris = (label: string, nilai: ReactNode, judul?: string) => (
    <div className="flex items-baseline justify-between gap-3" title={judul}>
      <span className="text-muted-foreground">{label}</span>
      <span className="font-semibold tabular-nums">{nilai}</span>
    </div>
  );
  return (
    <div className="flex min-w-36 flex-col gap-0.5 rounded-md border border-white/15 bg-popover/85 dark:bg-popover/70 px-2 py-1.5 text-[11px] font-medium shadow-lg ring-1 ring-inset ring-white/5 backdrop-blur-[1px] backdrop-saturate-150">
      <span className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-muted-foreground">
        <Gauge className="size-3" />
        Kecepatan
      </span>
      {!jejak.final &&
        r.terakhirKmj != null &&
        baris(
          "Saat ini",
          <span className={r.terakhirKmj >= BATAS_NGEBUT_KMJ ? "text-amber-600 dark:text-amber-400" : undefined}>
            {kmj(r.terakhirKmj)}
            {/* Titik terakhir sudah lama (alat telat/sinyal hilang) → tampilkan jamnya. */}
            {r.terakhirPada != null && Date.parse(jejak.diambilAt) - r.terakhirPada > 3 * 60_000 && (
              <span className="ml-1 text-[10px] font-normal text-muted-foreground">· {formatTime(new Date(r.terakhirPada).toISOString())}</span>
            )}
          </span>,
          r.terakhirPada != null ? `Titik GPS terakhir ${formatTime(new Date(r.terakhirPada).toISOString())}` : undefined
        )}
      {r.rataBergerakKmj != null &&
        baris(
          "Rata-rata jalan",
          kmj(r.rataBergerakKmj),
          `Hanya saat bergerak (≥ ${AMBANG_BERGERAK_KMJ} km/j)${durasi ? `, total ${durasi}` : ""} — berhenti tidak dihitung`
        )}
      {r.tertinggiKmj != null && baris("Tertinggi", kmj(r.tertinggiKmj))}
    </div>
  );
}

// Keterangan garis di pojok kanan atas (di bawah pemilih gaya peta), dengan
// sakelar untuk menyembunyikan rute rencana / aktual.
function KeteranganJejak({
  jejak,
  jumlahSinggah,
  adaKeluarJalur,
  tampilRencana,
  onTampilRencana,
  tampilAktual,
  onTampilAktual,
}: {
  jejak: JejakPeta;
  jumlahSinggah: number;
  adaKeluarJalur: boolean;
  tampilRencana: boolean;
  onTampilRencana: (v: boolean) => void;
  tampilAktual: boolean;
  onTampilAktual: (v: boolean) => void;
}) {
  const rencana = (
    <Sakelar nyala={tampilRencana} onUbah={onTampilRencana} label="Tampilkan rute rencana">
      <span className="inline-block w-4 border-t-2 border-dashed" style={{ borderColor: WARNA_RENCANA }} />
      Rencana
    </Sakelar>
  );
  let isi: ReactNode;
  if (jejak.keadaan === "memuat") {
    isi = <span className="pl-7.5 text-muted-foreground">Memuat rute aktual…</span>;
  } else if (jejak.keadaan === "gagal") {
    isi = <span className="pl-7.5 text-amber-600">Rute aktual gagal dimuat</span>;
  } else if (jejak.data.status === "tanpa_alat") {
    isi = <span className="pl-7.5 text-muted-foreground">Armada ini tanpa alat GPS</span>;
  } else if (jejak.data.status === "kosong") {
    isi = <span className="pl-7.5 text-muted-foreground">Belum ada titik GPS perjalanan ini</span>;
  } else {
    const d = jejak.data;
    isi = (
      <>
        <Sakelar nyala={tampilAktual} onUbah={onTampilAktual} label="Tampilkan rute aktual">
          <span className="inline-block w-4 border-t-[3px]" style={{ borderColor: WARNA_AKTUAL }} />
          Aktual{d.jarakKm != null ? ` · ${d.jarakKm.toLocaleString("id-ID")} km` : ""}
        </Sakelar>
        {tampilAktual && adaKeluarJalur && (
          <span className="flex items-center gap-1.5 pl-7.5">
            <span className="inline-block w-4 border-t-[3px]" style={{ borderColor: WARNA_KELUAR_JALUR }} />
            Keluar jalur
          </span>
        )}
        {tampilAktual && jumlahSinggah > 0 && (
          <span className="flex items-center gap-1.5 pl-7.5">
            <span className="inline-block size-2.5 rounded-full ring-2 ring-white" style={{ background: WARNA_AKTUAL }} />
            {jumlahSinggah} singgah tercatat
          </span>
        )}
        <span className="pl-7.5 text-[10px] text-muted-foreground">
          GPS {d.sumber ? LABEL_SUMBER_JEJAK[d.sumber] : ""}
          {d.final ? "" : " · berlangsung"}
        </span>
      </>
    );
  }
  return (
    <div
      title={jejak.keadaan === "gagal" ? jejak.pesan : undefined}
      className="flex flex-col gap-0.5 rounded-md border border-white/15 bg-popover/85 dark:bg-popover/70 px-1.5 py-1.5 text-[11px] font-medium shadow-lg ring-1 ring-inset ring-white/5 backdrop-blur-[1px] backdrop-saturate-150"
    >
      {rencana}
      {isi}
    </div>
  );
}
