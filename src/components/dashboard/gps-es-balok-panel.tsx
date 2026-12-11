"use client";

// GPS Kendaraan PT Es Balok: peta posisi terakhir tiap kendaraan di akun
// SoloFleet PT ini + daftar di samping; pilih kendaraan untuk melihat
// jejaknya 1/6/24 jam terakhir. Versi ringkas VehicleGpsPanel (MKEsindo):
// belum ada tabel Armada/Jadwal Es Balok, jadi tanpa status operasional dan
// jejak dibaca per perangkat, bukan per armada.

import "leaflet/dist/leaflet.css";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { MapContainer, Marker, Polyline } from "react-leaflet";
import L from "leaflet";
import { AlertTriangle, KeyRound, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PetaTile } from "@/components/dashboard/peta-tile";
import { MapAttribution, MapStyleSwitcher, MapZoomControl } from "@/components/dashboard/map-controls";
import { KartuInfoArmada } from "@/components/dashboard/kartu-info-armada";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/lib/format";
import type { MapStyle } from "@/lib/map-styles";
import type { GpsEsBalok } from "@/lib/gps-es-balok-handlers";
import type { VehiclePositionRow, VehicleTrailPoint } from "@/lib/queries/armada-gps";
import type { PengirimanEsBalokActions } from "@/components/dashboard/pengiriman-es-balok-view";

const INTERVAL_MS = 45_000;
// Ping lebih tua dari ini = kendaraan dianggap tidak mengirim (abu-abu).
const LAMA_MS = 15 * 60_000;
const PILIHAN_JAM = [1, 6, 24];
const PUSAT_BAWAAN: [number, number] = [-7.867, 111.463];

function ikonTruk(arah: number, aktif: boolean) {
  const badan = aktif ? "#2563eb" : "#9ca3af";
  const kabin = aktif ? "#1d4ed8" : "#6b7280";
  return L.divIcon({
    className: "",
    html: `<div style="width:28px;height:28px;transform:rotate(${arah}deg);transform-origin:50% 50%;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))">
      <svg viewBox="0 0 24 24" width="28" height="28">
        <rect x="7" y="10" width="10" height="12" rx="1.5" fill="${badan}" stroke="white" stroke-width="1.2" />
        <rect x="8.5" y="2" width="7" height="9" rx="1.5" fill="${kabin}" stroke="white" stroke-width="1.2" />
      </svg>
    </div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

const masihAktif = (v: VehiclePositionRow, sekarang: number) => sekarang - Date.parse(v.recordedAt) <= LAMA_MS;
const kecepatan = (v: VehiclePositionRow) => (v.speedKmh != null ? `${Math.round(v.speedKmh)} km/j` : "—");

export function GpsEsBalokPanel({ awal, actions }: { awal: GpsEsBalok; actions: PengirimanEsBalokActions }) {
  const [data, setData] = useState<GpsEsBalok>(awal);
  const [memuat, setMemuat] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const [dipilih, setDipilih] = useState<string | null>(null);
  const [jam, setJam] = useState(6);
  const [jejak, setJejak] = useState<VehicleTrailPoint[]>([]);
  // Kendaraan|rentang milik `jejak` — beda dengan pilihan sekarang = masih memuat.
  const [jejakUntuk, setJejakUntuk] = useState<string | null>(null);
  const [gaya, setGaya] = useState<MapStyle>("light");
  const [sekarang, setSekarang] = useState(() => Date.now());
  const petaRef = useRef<L.Map | null>(null);
  const wadahPetaRef = useRef<HTMLDivElement | null>(null);
  // Bingkai peta ke jejak hanya saat kendaraan/rentang dipilih, bukan tiap
  // pembaruan berkala (tidak melawan geser/zoom manual).
  const perluBingkaiRef = useRef(false);
  const penandaRef = useRef<Map<string, L.Marker>>(new Map());

  // Terbaru dulu: kendaraan yang sedang mengirim posisi di atas.
  const posisi = useMemo(
    () => [...data.posisi].sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt)),
    [data.posisi]
  );
  const terpilih = posisi.find((v) => v.externalVehicleId === dipilih) ?? null;
  const jejakSiap = jejakUntuk === `${dipilih}|${jam}`;
  const jumlahAktif = posisi.filter((v) => masihAktif(v, sekarang)).length;

  async function muat() {
    setMemuat(true);
    const r = await actions.muatGps();
    setMemuat(false);
    setSekarang(Date.now());
    if (!r.success) {
      setGalat(r.error);
      return;
    }
    setData(r.data);
    setGalat(r.data.sinkron && !r.data.sinkron.ok ? r.data.sinkron.error : null);
  }

  useEffect(() => {
    if (!awal.adaKredensial) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sinkron pertama saat tab dibuka
    void muat();
    const t = setInterval(() => void muat(), INTERVAL_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sekali per pemasangan
  }, [awal.adaKredensial]);

  useEffect(() => {
    if (!dipilih) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setJejak([]);
      return;
    }
    let batal = false;
    actions.muatJejak(dipilih, jam).then((r) => {
      if (batal || !r.success) return;
      setJejak(r.data);
      setJejakUntuk(`${dipilih}|${jam}`);
      if (perluBingkaiRef.current && r.data.length >= 2) {
        perluBingkaiRef.current = false;
        petaRef.current?.fitBounds(L.latLngBounds(r.data.map((p) => [p.latitude, p.longitude] as [number, number])), {
          padding: [40, 40],
          maxZoom: 15,
        });
      }
    });
    return () => {
      batal = true;
    };
    // Muat ulang juga tiap posisi diperbarui, supaya ujung jejak ikut maju.
  }, [actions, dipilih, jam, data.posisi]);

  // Tinggi kotak peta ikut daftar di sampingnya (bertambah setelah data
  // masuk) — tanpa ini Leaflet tetap memakai ukuran awal dan bagian bawah
  // peta abu-abu.
  useEffect(() => {
    const el = wadahPetaRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => petaRef.current?.invalidateSize());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Bingkai awal: semua kendaraan sekaligus, sekali saja (setelah posisi
  // pertama tersedia), supaya armada yang tersebar tidak tersembunyi.
  const sudahBingkaiAwalRef = useRef(false);
  useEffect(() => {
    if (sudahBingkaiAwalRef.current || posisi.length === 0 || !petaRef.current) return;
    sudahBingkaiAwalRef.current = true;
    petaRef.current.fitBounds(L.latLngBounds(posisi.map((v) => [v.latitude, v.longitude] as [number, number])), {
      padding: [40, 40],
      maxZoom: 13,
    });
  }, [posisi]);

  function pilih(v: VehiclePositionRow) {
    perluBingkaiRef.current = true;
    setDipilih(v.externalVehicleId);
    petaRef.current?.flyTo([v.latitude, v.longitude], 14);
  }

  if (!data.adaKredensial) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
          <KeyRound className="size-6 text-muted-foreground" />
          <p className="font-medium">Akun SoloFleet belum diatur</p>
          <p className="max-w-md text-sm text-muted-foreground">
            Isi kredensial SoloFleet milik PT ini lewat menu Grup → Perusahaan, tombol &quot;Kredensial GPS
            Kendaraan&quot; pada kartu PT. Setelah tersimpan, posisi kendaraan muncul di sini otomatis.
          </p>
          <Button render={<Link href="/grup/perusahaan" />} nativeButton={false} variant="outline" size="sm" className="mt-1">
            Buka Grup → Perusahaan
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <CardTitle>GPS Kendaraan</CardTitle>
          <span className="text-xs text-muted-foreground">
            {posisi.length} kendaraan · {jumlahAktif} mengirim posisi dalam 15 menit terakhir · SoloFleet
          </span>
          {galat && (
            <span className="flex items-center gap-1 text-xs text-destructive">
              <AlertTriangle className="size-3.5" />
              Gagal sinkron SoloFleet: {galat}
            </span>
          )}
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => void muat()} disabled={memuat}>
          <RefreshCw className={cn("size-3.5", memuat && "animate-spin")} />
          Perbarui
        </Button>
      </CardHeader>
      {/* Halaman ini hanya peta: isi tinggi layar yang tersisa (desktop). */}
      <CardContent className="flex flex-col gap-4 lg:h-[calc(100dvh-var(--gps-atas,15.5rem))] lg:min-h-[520px] lg:flex-row">
        <div ref={wadahPetaRef} className="relative z-0 h-[65vh] min-h-[420px] flex-1 lg:h-auto">
          <MapContainer
            ref={petaRef}
            center={posisi[0] ? [posisi[0].latitude, posisi[0].longitude] : PUSAT_BAWAAN}
            zoom={11}
            scrollWheelZoom
            zoomControl={false}
            attributionControl={false}
            style={{ height: "100%", width: "100%", borderRadius: "var(--radius-lg)" }}
          >
            <PetaTile mapStyle={gaya} />
            <MapZoomControl className="top-2 left-2" />
            {posisi.map((v) => (
              <Marker
                key={v.externalVehicleId}
                position={[v.latitude, v.longitude]}
                icon={ikonTruk(v.heading ?? 0, masihAktif(v, sekarang))}
                eventHandlers={{
                  click: () => {
                    perluBingkaiRef.current = true;
                    setDipilih(v.externalVehicleId);
                  },
                }}
                ref={(m) => {
                  if (m) penandaRef.current.set(v.externalVehicleId, m);
                  else penandaRef.current.delete(v.externalVehicleId);
                }}
              />
            ))}
            {jejakSiap && jejak.length >= 2 && (
              <Polyline
                positions={jejak.map((p): [number, number] => [p.latitude, p.longitude])}
                pathOptions={{ color: "#ea580c", weight: 4, opacity: 0.85 }}
              />
            )}
          </MapContainer>
          <MapStyleSwitcher mapStyle={gaya} onChange={setGaya} className="top-2 right-2" />
          <MapAttribution className="bottom-2 right-2" />
          {terpilih && (
            <KartuInfoArmada
              v={terpilih}
              jejak={jejak}
              jam={jam}
              jejakSiap={jejakSiap}
              sekarang={sekarang}
              onTutup={() => setDipilih(null)}
              className="bottom-2 left-2"
            />
          )}
        </div>

        <div className="flex w-full flex-col gap-3 lg:min-h-0 lg:w-80 lg:shrink-0">
          <div className="flex items-center gap-1">
            <span className="text-xs text-muted-foreground">Jejak:</span>
            {PILIHAN_JAM.map((j) => (
              <Button
                key={j}
                type="button"
                size="sm"
                variant={jam === j ? "default" : "outline"}
                className="h-7 px-2 text-xs"
                disabled={!terpilih}
                onClick={() => {
                  perluBingkaiRef.current = true;
                  setJam(j);
                }}
              >
                {j} jam
              </Button>
            ))}
          </div>
          {terpilih && jejakSiap && jejak.length < 2 && (
            <p className="text-xs text-muted-foreground">Belum ada jejak {terpilih.plateRaw} dalam {jam} jam terakhir.</p>
          )}
          <div className="flex max-h-80 flex-col gap-2 overflow-y-auto lg:max-h-none lg:min-h-0 lg:flex-1">
            {posisi.length === 0 && (
              <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
                {memuat ? "Mengambil posisi dari SoloFleet…" : "Belum ada data posisi kendaraan."}
              </p>
            )}
            {posisi.map((v) => {
              const aktif = masihAktif(v, sekarang);
              return (
                <button
                  key={v.externalVehicleId}
                  type="button"
                  onClick={() => pilih(v)}
                  className={cn(
                    "flex flex-col gap-1 rounded-md border p-2.5 text-left text-sm transition-colors hover:bg-accent",
                    v.externalVehicleId === dipilih && "border-primary bg-accent"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{v.plateRaw}</span>
                    <Badge variant={aktif ? "secondary" : "outline"} className={cn(!aktif && "text-muted-foreground")}>
                      {aktif ? (v.speedKmh != null && v.speedKmh > 3 ? "Bergerak" : "Diam") : "Tidak mengirim"}
                    </Badge>
                  </div>
                  {v.rincian.driver && <span className="truncate text-xs text-muted-foreground">{v.rincian.driver}</span>}
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{kecepatan(v)}</span>
                    <span>{formatRelativeTime(v.recordedAt, new Date(sekarang))}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
