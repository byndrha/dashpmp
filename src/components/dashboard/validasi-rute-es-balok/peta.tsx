"use client";

// Peta Validasi Rute Es Balok: rencana (OSRM) vs jejak GPS aktual, titik
// berhenti, segmen keluar jalur, pin pabrik/tujuan, truk, dan penanda
// penjualan. Leaflet → hanya dimuat di klien (next/dynamic, ssr:false).

import "leaflet/dist/leaflet.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { CircleMarker, MapContainer, Marker, Polyline, Tooltip, useMap } from "react-leaflet";
import L from "leaflet";
import { PetaTile } from "@/components/dashboard/peta-tile";
import { MapAttribution, MapStyleSwitcher, MapZoomControl } from "@/components/dashboard/map-controls";
import { cn } from "@/lib/utils";
import type { MapStyle } from "@/lib/map-styles";
import type { TitikJejak } from "@/lib/pengiriman-es-balok/deteksi-tiba";
import type { AnalisisJejak } from "@/lib/analisis-jejak";

export interface TujuanPeta {
  id: string;
  nomor: number;
  nama: string;
  lat: number;
  lng: number;
  tiba: boolean;
}

export interface PenandaPenjualanEsBalok {
  jenis: "mitra" | "calon";
  id: string;
  nama: string;
  lat: number;
  lng: number;
  keterangan: string;
}

interface Props {
  pabrik: { lat: number; lng: number } | null;
  tujuan: TujuanPeta[];
  rencana: [number, number][] | null; // geometri OSRM [lng, lat]
  jejak: TitikJejak[];
  analisis: AnalisisJejak | null;
  posisiTruk: { lat: number; lng: number; heading: number | null } | null;
  fokus: { lat: number; lng: number; n: number } | null;
  penanda: PenandaPenjualanEsBalok[];
  ruangKiri: number;
  refit: number;
  // Sedang ditangkap jadi gambar: kontrol peta dibuang dari tata letak.
  sembunyiKontrol?: boolean;
}

const PUSAT_AWAL: [number, number] = [-7.867, 111.463];

const jamWib = (ms: number) =>
  new Date(ms).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

const IKON_PABRIK = L.divIcon({
  className: "",
  html: `<div style="width:28px;height:28px;border-radius:8px;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.45)"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 20h20M4 20V9l5 3V9l5 3V5h6v15"/></svg></div>`,
  iconSize: [28, 28],
  iconAnchor: [14, 14],
});

function ikonNomor(n: number, tiba: boolean) {
  const warna = tiba ? "#059669" : "#64748b";
  return L.divIcon({
    className: "",
    html: `<div style="width:24px;height:24px;border-radius:9999px;background:${warna};color:#fff;font:700 11px/24px system-ui;text-align:center;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.45)">${n}</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
}

function ikonTruk(arah: number) {
  return L.divIcon({
    className: "",
    html: `<div style="width:28px;height:28px;transform:rotate(${arah}deg);filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))"><svg viewBox="0 0 24 24" width="28" height="28"><rect x="7" y="10" width="10" height="12" rx="1.5" fill="#2563eb" stroke="white" stroke-width="1.2"/><rect x="8.5" y="2" width="7" height="9" rx="1.5" fill="#1d4ed8" stroke="white" stroke-width="1.2"/></svg></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

const WARNA_PENANDA = { mitra: "#9333ea", calon: "#2563eb" } as const;

// Bingkai ke semua titik; jalan ulang saat `refit` berubah atau data pertama masuk.
function Bingkai({ titik, ruangKiri, refit }: { titik: [number, number][]; ruangKiri: number; refit: number }) {
  const peta = useMap();
  const terbaru = useRef({ titik, ruangKiri });
  useEffect(() => {
    terbaru.current = { titik, ruangKiri };
  });
  const adaData = titik.length > 0;
  useEffect(() => {
    const { titik: t, ruangKiri: kiri } = terbaru.current;
    if (t.length === 0) return;
    const id = setTimeout(() => {
      peta.invalidateSize();
      peta.fitBounds(L.latLngBounds(t), { paddingTopLeft: [kiri + 24, 24], paddingBottomRight: [24, 24], maxZoom: 15 });
    }, 50);
    return () => clearTimeout(id);
  }, [peta, refit, adaData]);
  return null;
}

// Terbang ke titik fokus tiap `n` berubah.
function TerbangKe({ fokus, ruangKiri }: { fokus: Props["fokus"]; ruangKiri: number }) {
  const peta = useMap();
  const kiriRef = useRef(ruangKiri);
  useEffect(() => {
    kiriRef.current = ruangKiri;
  });
  const n = fokus?.n;
  useEffect(() => {
    if (!fokus) return;
    const zoom = Math.max(peta.getZoom(), 16);
    const sasaran = peta.project([fokus.lat, fokus.lng], zoom).subtract([kiriRef.current / 2, 0]);
    peta.flyTo(peta.unproject(sasaran, zoom), zoom);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n, peta]);
  return null;
}

export function PetaValidasiEsBalok({
  pabrik,
  tujuan,
  rencana,
  jejak,
  analisis,
  posisiTruk,
  fokus,
  penanda,
  ruangKiri,
  refit,
  sembunyiKontrol = false,
}: Props) {
  const [gaya, setGaya] = useState<MapStyle>("light");
  const [tampilRencana, setTampilRencana] = useState(true);
  const [tampilAktual, setTampilAktual] = useState(true);

  const garisRencana = useMemo(() => rencana?.map(([lng, lat]): [number, number] => [lat, lng]) ?? [], [rencana]);
  const garisAktual = useMemo(
    () => [...jejak].sort((a, b) => a.t - b.t).map((t): [number, number] => [t.lat, t.lng]),
    [jejak]
  );

  const titikBingkai = useMemo<[number, number][]>(
    () => [
      ...garisRencana,
      ...garisAktual,
      ...tujuan.map((t): [number, number] => [t.lat, t.lng]),
      ...(pabrik ? [[pabrik.lat, pabrik.lng] as [number, number]] : []),
    ],
    [garisRencana, garisAktual, tujuan, pabrik]
  );

  return (
    <div className="relative z-0 h-full w-full">
      <MapContainer
        center={pabrik ? [pabrik.lat, pabrik.lng] : PUSAT_AWAL}
        zoom={11}
        scrollWheelZoom
        zoomControl={false}
        attributionControl={false}
        style={{ height: "100%", width: "100%" }}
      >
        <PetaTile mapStyle={gaya} />
        <Bingkai titik={titikBingkai} ruangKiri={ruangKiri} refit={refit} />
        <TerbangKe fokus={fokus} ruangKiri={ruangKiri} />
        <div className={sembunyiKontrol ? "hidden" : "contents"} data-capture-hide="true">
          <MapZoomControl className="top-14 right-2" />
        </div>

        {tampilRencana && garisRencana.length >= 2 && (
          <Polyline
            positions={garisRencana}
            pathOptions={{ color: "var(--primary, #2563eb)", weight: 4, opacity: 0.8, dashArray: "8 8" }}
          />
        )}

        {tampilAktual && garisAktual.length >= 2 && (
          <Polyline positions={garisAktual} pathOptions={{ color: "#ea580c", weight: 4, opacity: 0.85 }} />
        )}

        {tampilAktual &&
          analisis?.segmenKeluar.map((seg, i) => (
            <Polyline key={`keluar-${i}`} positions={seg} pathOptions={{ color: "#dc2626", weight: 5, opacity: 0.95 }}>
              <Tooltip sticky>Keluar dari jalur rencana</Tooltip>
            </Polyline>
          ))}

        {tampilAktual &&
          analisis?.berhentiPeta.map((h) => (
            <CircleMarker
              key={`${h.mulai}-${h.lat}`}
              center={[h.lat, h.lng]}
              radius={6}
              pathOptions={{ color: "#fff", weight: 2, fillColor: "#f59e0b", fillOpacity: 1 }}
            >
              <Tooltip>
                Berhenti {jamWib(new Date(h.mulai).getTime())}–{jamWib(new Date(h.selesai).getTime())} · {Math.round(h.menit)} mnt
              </Tooltip>
            </CircleMarker>
          ))}

        {penanda.map((p) => (
          <CircleMarker
            key={`${p.jenis}-${p.id}`}
            center={[p.lat, p.lng]}
            radius={7}
            pathOptions={{ color: "#fff", weight: 2, fillColor: WARNA_PENANDA[p.jenis], fillOpacity: 0.95 }}
          >
            <Tooltip>
              {p.nama} · {p.keterangan}
            </Tooltip>
          </CircleMarker>
        ))}

        {pabrik && (
          <Marker position={[pabrik.lat, pabrik.lng]} icon={IKON_PABRIK}>
            <Tooltip>Pabrik</Tooltip>
          </Marker>
        )}

        {tujuan.map((t) => (
          <Marker key={t.id} position={[t.lat, t.lng]} icon={ikonNomor(t.nomor, t.tiba)}>
            <Tooltip>
              {t.nomor}. {t.nama}
              {t.tiba ? " · sudah tiba" : " · belum terdeteksi tiba"}
            </Tooltip>
          </Marker>
        ))}

        {posisiTruk && (
          <Marker position={[posisiTruk.lat, posisiTruk.lng]} icon={ikonTruk(posisiTruk.heading ?? 0)} />
        )}
      </MapContainer>

      <div className={sembunyiKontrol ? "hidden" : "contents"} data-capture-hide="true">
        <MapStyleSwitcher mapStyle={gaya} onChange={setGaya} className="top-2 right-2" />
      </div>
      <MapAttribution className="right-2 bottom-2" />

      {/* Sakelar legenda: tampilkan/sembunyikan garis rencana & aktual */}
      <div data-capture-hide="true" className={cn(sembunyiKontrol && "hidden", "absolute right-2 bottom-8 z-[500] flex flex-col gap-1 rounded-lg bg-popover/95 p-1.5 text-[11px] shadow")}>
        <button
          type="button"
          onClick={() => setTampilRencana((v) => !v)}
          aria-pressed={tampilRencana}
          className={cn("flex items-center gap-2 rounded px-1.5 py-0.5 hover:bg-muted", !tampilRencana && "opacity-45")}
        >
          <span className="inline-block h-0 w-5 border-t-[3px] border-dashed border-primary" />
          Rencana
        </button>
        <button
          type="button"
          onClick={() => setTampilAktual((v) => !v)}
          aria-pressed={tampilAktual}
          className={cn("flex items-center gap-2 rounded px-1.5 py-0.5 hover:bg-muted", !tampilAktual && "opacity-45")}
        >
          <span className="inline-block h-[3px] w-5 rounded bg-orange-600" />
          Aktual
        </button>
      </div>
    </div>
  );
}
