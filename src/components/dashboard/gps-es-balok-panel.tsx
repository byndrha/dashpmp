"use client";

// GPS Kendaraan PT Es Balok: peta posisi terakhir tiap kendaraan di akun
// SoloFleet PT ini + daftar di samping; pilih kendaraan untuk melihat
// jejaknya 1/6/24 jam terakhir. Versi ringkas VehicleGpsPanel (MKEsindo):
// belum ada tabel Armada/Jadwal Es Balok, jadi tanpa status operasional dan
// jejak dibaca per perangkat, bukan per armada. Rute rencana rit yang sedang
// berjalan (dari ERP) + jejak aktual sejak keluar pabrik digambar untuk semua
// kendaraan sekaligus, dengan bagian keluar jalur berwarna merah.

import "leaflet/dist/leaflet.css";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { MapContainer, Marker, Polyline } from "react-leaflet";
import L from "leaflet";
import { AlertTriangle, KeyRound, RefreshCw, X } from "lucide-react";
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
import type { RuteAktifEsBalok } from "@/lib/rute-aktif-es-balok-handlers";
import {
  PALET_ARMADA,
  WARNA_KELUAR_JALUR,
  hitungKeluarJalur,
  ikonPabrik,
  ikonStop,
  type KeluarJalur,
} from "@/components/dashboard/peta-rute-armada";

const INTERVAL_MS = 45_000;
// Ping lebih tua dari ini = kendaraan dianggap tidak mengirim (abu-abu).
const LAMA_MS = 15 * 60_000;
const PILIHAN_JAM = [1, 6, 24];
const PUSAT_BAWAAN: [number, number] = [-7.867, 111.463];

// warna = warna rute kendaraan (null = tanpa rute aktif → biru bawaan).
function ikonTruk(arah: number, aktif: boolean, warna: string | null = null, redup = false) {
  const badan = aktif ? (warna ?? "#2563eb") : "#9ca3af";
  const kabin = aktif ? (warna ?? "#1d4ed8") : "#6b7280";
  return L.divIcon({
    className: "",
    html: `<div style="width:28px;height:28px;opacity:${redup ? 0.35 : 1};transform:rotate(${arah}deg);transform-origin:50% 50%;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))">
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
  // Rute aktif per perangkat (externalVehicleId). null = belum dimuat.
  const [rute, setRute] = useState<RuteAktifEsBalok[] | null>(null);

  // Terbaru dulu: kendaraan yang sedang mengirim posisi di atas.
  const posisi = useMemo(
    () => [...data.posisi].sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt)),
    [data.posisi]
  );
  const terpilih = posisi.find((v) => v.externalVehicleId === dipilih) ?? null;
  const jejakSiap = jejakUntuk === `${dipilih}|${jam}`;
  const jumlahAktif = posisi.filter((v) => masihAktif(v, sekarang)).length;

  // Warna per kendaraan ber-rute (urut plat supaya stabil antar-pembaruan).
  const warna = useMemo(() => {
    const m = new Map<string, string>();
    [...(rute ?? [])]
      .sort((a, b) => a.kendaraan.localeCompare(b.kendaraan))
      .forEach((r, i) => m.set(r.externalVehicleId, PALET_ARMADA[i % PALET_ARMADA.length]));
    return m;
  }, [rute]);
  const rutePer = useMemo(() => new Map((rute ?? []).map((r) => [r.externalVehicleId, r])), [rute]);
  const keluarJalur = useMemo(() => {
    const m = new Map<string, KeluarJalur>();
    for (const r of rute ?? []) {
      if (r.jejak && r.geometri && r.jejak.titik.length >= 2) m.set(r.externalVehicleId, hitungKeluarJalur(r.jejak, r.geometri, r.pabrik));
    }
    return m;
  }, [rute]);
  const ruteTerpilih = dipilih ? (rutePer.get(dipilih) ?? null) : null;
  // Fokus: kendaraan dipilih → hanya rutenya; tanpa pilihan → semua rute.
  const ruteDigambar = (rute ?? []).filter((r) => !dipilih || r.externalVehicleId === dipilih);
  const pabrikRute = ruteDigambar[0]?.pabrik ?? null;
  const jumlahKeluar = [...keluarJalur.values()].filter((k) => k.kali > 0).length;
  const keluarTerpilih = dipilih ? keluarJalur.get(dipilih) : undefined;
  // Kendaraan terpilih yang sedang dalam rit memakai jejak aktual sejak
  // keluar pabrik; jejak oranye 1/6/24 jam hanya untuk yang lain.
  const jejakAktualTerpilih = (ruteTerpilih?.jejak?.titik.length ?? 0) >= 2;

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
    // Rute + jejak aktual setelah posisi tersinkron (ujung jejak = posisi terbaru).
    const rr = await actions.muatRuteAktif();
    if (rr.success) setRute(rr.data);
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

  function batalPilih() {
    setDipilih(null);
    const titik: [number, number][] = posisi.map((v) => [v.latitude, v.longitude]);
    for (const r of rute ?? []) if (r.geometri) titik.push(...r.geometri);
    if (titik.length > 0) petaRef.current?.flyToBounds(L.latLngBounds(titik), { padding: [40, 40], maxZoom: 13 });
  }

  function pilih(v: VehiclePositionRow) {
    if (v.externalVehicleId === dipilih) {
      batalPilih();
      return;
    }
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
            {ruteDigambar.map(
              (r) =>
                r.geometri && (
                  <Polyline
                    key={`rute-${r.externalVehicleId}`}
                    positions={r.geometri}
                    pathOptions={{
                      color: warna.get(r.externalVehicleId) ?? PALET_ARMADA[0],
                      weight: dipilih ? 9 : 6,
                      opacity: dipilih ? 0.45 : 0.55,
                      lineCap: "round",
                      lineJoin: "round",
                    }}
                  />
                )
            )}
            {pabrikRute && <Marker position={[pabrikRute.lat, pabrikRute.lng]} icon={ikonPabrik} title="Pabrik" />}
            {ruteDigambar.flatMap((r) =>
              r.stops.map((st) => (
                <Marker
                  key={`stop-${r.externalVehicleId}-${st.urutan}`}
                  position={[st.lat, st.lng]}
                  icon={ikonStop(st.urutan, st.selesai, warna.get(r.externalVehicleId) ?? PALET_ARMADA[0])}
                  title={`#${st.urutan} ${st.nama}${st.selesai ? " (dikunjungi)" : ""}`}
                />
              ))
            )}
            {ruteDigambar.map(
              (r) =>
                r.jejak &&
                r.jejak.titik.length >= 2 && (
                  <Polyline
                    key={`aktual-${r.externalVehicleId}`}
                    positions={r.jejak.titik}
                    pathOptions={{
                      color: warna.get(r.externalVehicleId) ?? PALET_ARMADA[0],
                      weight: dipilih ? 4 : 3,
                      opacity: 0.95,
                      lineJoin: "round",
                    }}
                  />
                )
            )}
            {ruteDigambar.flatMap((r) =>
              (keluarJalur.get(r.externalVehicleId)?.segmen ?? []).flatMap((seg, i) => [
                <Polyline
                  key={`keluar-tepi-${r.externalVehicleId}-${i}`}
                  positions={seg}
                  pathOptions={{ color: "#ffffff", weight: dipilih ? 9 : 7, opacity: 0.9 }}
                />,
                <Polyline
                  key={`keluar-${r.externalVehicleId}-${i}`}
                  positions={seg}
                  pathOptions={{ color: WARNA_KELUAR_JALUR, weight: dipilih ? 5 : 4, opacity: 0.95 }}
                />,
              ])
            )}
            {posisi.map((v) => (
              <Marker
                key={v.externalVehicleId}
                position={[v.latitude, v.longitude]}
                icon={ikonTruk(
                  v.heading ?? 0,
                  masihAktif(v, sekarang),
                  warna.get(v.externalVehicleId) ?? null,
                  dipilih != null && v.externalVehicleId !== dipilih
                )}
                zIndexOffset={1000}
                title={v.plateRaw}
                eventHandlers={{ click: () => pilih(v) }}
                ref={(m) => {
                  if (m) penandaRef.current.set(v.externalVehicleId, m);
                  else penandaRef.current.delete(v.externalVehicleId);
                }}
              />
            ))}
            {!jejakAktualTerpilih && jejakSiap && jejak.length >= 2 && (
              <Polyline
                positions={jejak.map((p): [number, number] => [p.latitude, p.longitude])}
                pathOptions={{ color: "#ea580c", weight: 4, opacity: 0.85 }}
              />
            )}
          </MapContainer>
          <MapStyleSwitcher mapStyle={gaya} onChange={setGaya} className="top-2 right-2" />
          <MapAttribution className="bottom-2 right-2" />
          {rute != null && (
            <div className="pointer-events-none absolute top-2 left-1/2 z-[1000] flex -translate-x-1/2 items-center gap-3 whitespace-nowrap rounded-md border bg-background/90 px-2.5 py-1 text-[11px] shadow-sm backdrop-blur">
              {!dipilih ? (
                rute.length > 0 ? (
                  <>
                    <span className="flex items-center gap-1.5">
                      <span className="flex">
                        {rute.slice(0, 4).map((r) => (
                          <span
                            key={r.externalVehicleId}
                            className="-mr-1 size-2.5 rounded-full ring-1 ring-background"
                            style={{ background: warna.get(r.externalVehicleId) }}
                          />
                        ))}
                      </span>
                      <span className="ml-1">{rute.length} rit aktif</span>
                    </span>
                    <span className="text-muted-foreground">garis tebal = rencana · tipis = aktual</span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-1 w-4 rounded-full" style={{ background: WARNA_KELUAR_JALUR }} />
                      {jumlahKeluar > 0 ? (
                        <span className="font-medium text-red-600 dark:text-red-400">{jumlahKeluar} kendaraan keluar jalur</span>
                      ) : (
                        <span className="text-muted-foreground">keluar jalur</span>
                      )}
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">Tidak ada rit aktif hari ini</span>
                )
              ) : ruteTerpilih ? (
                <>
                  <span className="flex items-center gap-1.5">
                    <span className="h-1.5 w-5 rounded-full" style={{ background: warna.get(ruteTerpilih.externalVehicleId), opacity: 0.7 }} />
                    Rit {ruteTerpilih.urutanRit} · rencana
                    {ruteTerpilih.jarakKm != null && (
                      <span className="text-muted-foreground">{ruteTerpilih.jarakKm.toLocaleString("id-ID")} km</span>
                    )}
                  </span>
                  {jejakAktualTerpilih && (
                    <>
                      <span className="flex items-center gap-1.5">
                        <span className="h-1 w-5 rounded-full" style={{ background: warna.get(ruteTerpilih.externalVehicleId) }} />
                        Jejak aktual
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="h-1 w-5 rounded-full" style={{ background: WARNA_KELUAR_JALUR }} />
                        {keluarTerpilih && keluarTerpilih.kali > 0 ? (
                          <span className="font-medium text-red-600 dark:text-red-400">
                            Keluar jalur {keluarTerpilih.kali}× · maks{" "}
                            {(keluarTerpilih.maksM / 1000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} km
                          </span>
                        ) : (
                          <span className="text-muted-foreground">sesuai jalur</span>
                        )}
                      </span>
                    </>
                  )}
                  {!ruteTerpilih.sudahBerangkat && <span className="text-muted-foreground">belum berangkat</span>}
                  {ruteTerpilih.tanpaTitik > 0 && (
                    <span className="text-amber-600 dark:text-amber-400">{ruteTerpilih.tanpaTitik} mitra tanpa titik</span>
                  )}
                  {ruteTerpilih.stops.length === 0 && <span className="text-amber-600 dark:text-amber-400">belum ada titik mitra</span>}
                </>
              ) : (
                <span className="text-muted-foreground">Tidak ada rit aktif untuk kendaraan ini</span>
              )}
              {dipilih && (
                <button
                  type="button"
                  onClick={batalPilih}
                  className="pointer-events-auto -my-0.5 -mr-1 flex items-center gap-1 rounded border bg-muted/60 px-1.5 py-0.5 font-medium hover:bg-accent"
                >
                  <X className="size-3" />
                  Semua rute
                </button>
              )}
            </div>
          )}
          {terpilih && (
            <KartuInfoArmada
              v={terpilih}
              jejak={jejak}
              jam={jam}
              jejakSiap={jejakSiap}
              sekarang={sekarang}
              onTutup={batalPilih}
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
              const rv = rutePer.get(v.externalVehicleId);
              const kj = keluarJalur.get(v.externalVehicleId);
              return (
                <button
                  key={v.externalVehicleId}
                  type="button"
                  onClick={() => pilih(v)}
                  title={v.externalVehicleId === dipilih ? "Klik lagi untuk tampilkan semua rute" : undefined}
                  className={cn(
                    "flex flex-col gap-1 rounded-md border border-l-4 p-2.5 text-left text-sm transition-colors hover:bg-accent",
                    v.externalVehicleId === dipilih && "border-primary bg-accent"
                  )}
                  // Garis kiri = warna rute kendaraan di peta.
                  style={{ borderLeftColor: warna.get(v.externalVehicleId) }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{v.plateRaw}</span>
                    <Badge variant={aktif ? "secondary" : "outline"} className={cn(!aktif && "text-muted-foreground")}>
                      {aktif ? (v.speedKmh != null && v.speedKmh > 3 ? "Bergerak" : "Diam") : "Tidak mengirim"}
                    </Badge>
                  </div>
                  {v.rincian.driver && <span className="truncate text-xs text-muted-foreground">{v.rincian.driver}</span>}
                  {rv && (
                    <div className="flex min-w-0 items-center gap-1 text-xs">
                      <span className="min-w-0 truncate text-muted-foreground">
                        Rit {rv.urutanRit} · DO {rv.noDokumen.split("/")[2] ?? rv.noDokumen}
                        {!rv.sudahBerangkat && " · belum berangkat"}
                      </span>
                      {kj && kj.kali > 0 && (
                        <span className="ml-auto shrink-0 whitespace-nowrap rounded bg-red-500/10 px-1.5 py-0.5 text-[11px] font-medium text-red-600 dark:text-red-400">
                          Keluar jalur {kj.kali}×
                        </span>
                      )}
                    </div>
                  )}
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
