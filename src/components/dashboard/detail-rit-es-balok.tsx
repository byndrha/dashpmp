"use client";

// Dialog detail satu rit Es Balok (baca-saja) — padanan Validasi Rute Es
// Kristal: kiri ringkasan rit, daftar mitra tujuan (jam tiba dari GPS) dan
// log berhenti; kanan peta jejak GPS aktual, pin mitra, titik berhenti, dan
// pabrik. Leaflet → komponen ini hanya dimuat di klien (dynamic, ssr:false).

import "leaflet/dist/leaflet.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { CircleMarker, MapContainer, Marker, Polyline, Tooltip } from "react-leaflet";
import L from "leaflet";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  CornerDownLeft,
  Loader2,
  MapPinOff,
  Package,
  PauseCircle,
  Route,
  Truck,
  UserRound,
} from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { PetaTile } from "@/components/dashboard/peta-tile";
import { MapAttribution, MapStyleSwitcher, MapZoomControl } from "@/components/dashboard/map-controls";
import { cn } from "@/lib/utils";
import type { MapStyle } from "@/lib/map-styles";
import type { ActionResult } from "@/lib/action-result";
import type { JejakRitEsBalok, PapanEsBalok } from "@/lib/papan-pengiriman-es-balok-handlers";
import type { KendaraanPapan } from "@/lib/queries/papan-pengiriman-es-balok";
import type { PesananBalok } from "@/lib/queries/pemesanan-es-balok";
import type { TitikJejak } from "@/lib/pengiriman-es-balok/deteksi-tiba";
import type { Blok, KeadaanRit } from "@/components/dashboard/timeline-papan-es-balok";

const ribuan = (n: number) => n.toLocaleString("id-ID");
const jamWib = (ms: number) =>
  new Date(ms).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

function lama(ms: number) {
  const menit = Math.round(ms / 60_000);
  if (menit < 60) return `${menit} mnt`;
  const j = Math.floor(menit / 60);
  const m = menit % 60;
  return m ? `${j} j ${m} mnt` : `${j} j`;
}

function Qty({ p }: { p: PesananBalok }) {
  const k = p.realKecil - p.returKecil;
  const b = p.realBesar - p.returBesar;
  return (
    <span className="flex shrink-0 gap-2.5 tabular-nums text-muted-foreground">
      {k > 0 && <span>Kecil · {ribuan(k)}</span>}
      {b > 0 && <span>Besar · {ribuan(b)}</span>}
      {k <= 0 && b <= 0 && "—"}
    </span>
  );
}

function ikonNomor(n: number, tiba: boolean) {
  const warna = tiba ? "#059669" : "#64748b";
  return L.divIcon({
    className: "",
    html: `<div style="width:24px;height:24px;border-radius:9999px;background:${warna};color:#fff;font:700 11px/24px system-ui;text-align:center;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.45)">${n}</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
}

const IKON_PABRIK = L.divIcon({
  className: "",
  html: `<div style="width:28px;height:28px;border-radius:8px;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.45)"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 20h20M4 20V9l5 3V9l5 3V5h6v15"/></svg></div>`,
  iconSize: [28, 28],
  iconAnchor: [14, 14],
});

function ikonTruk(arah: number) {
  return L.divIcon({
    className: "",
    html: `<div style="width:28px;height:28px;transform:rotate(${arah}deg);filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))"><svg viewBox="0 0 24 24" width="28" height="28"><rect x="7" y="10" width="10" height="12" rx="1.5" fill="#2563eb" stroke="white" stroke-width="1.2"/><rect x="8.5" y="2" width="7" height="9" rx="1.5" fill="#1d4ed8" stroke="white" stroke-width="1.2"/></svg></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

function Statistik({ ikon: Ikon, label, nilai, kecil }: { ikon: typeof Clock; label: string; nilai: string; kecil?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-muted/30 px-2 py-1.5">
      <Ikon className="size-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <div className="truncate text-[10px] leading-3 text-muted-foreground">{label}</div>
        <div className="truncate text-xs font-semibold tabular-nums">
          {nilai}
          {kecil && <span className="font-normal text-muted-foreground"> {kecil}</span>}
        </div>
      </div>
    </div>
  );
}

export function DetailRitEsBalok({
  buka,
  onTutup,
  k,
  b,
  keadaan,
  data,
  sekarang,
  muatJejak,
}: {
  buka: boolean;
  onTutup: () => void;
  k: KendaraanPapan;
  b: Blok;
  keadaan: KeadaanRit;
  data: PapanEsBalok;
  sekarang: number;
  muatJejak: (tanggal: string, kendaraanId: string, nama: string) => Promise<ActionResult<JejakRitEsBalok>>;
}) {
  const rit = b.rit!;
  const p = b.perjalanan;
  const [gaya, setGaya] = useState<MapStyle>("light");
  const [jejak, setJejak] = useState<JejakRitEsBalok | null>(null);
  const [galat, setGalat] = useState<string | null>(null);
  const petaRef = useRef<L.Map | null>(null);

  useEffect(() => {
    let batal = false;
    muatJejak(data.tanggal, k.id, k.nama).then((r) => {
      if (batal) return;
      if (r.success) setJejak(r.data);
      else setGalat(r.error);
    });
    return () => {
      batal = true;
    };
  }, [muatJejak, data.tanggal, k.id, k.nama]);

  // Potong jejak ke jendela rit ini (keluar → kembali); tanpa perjalanan
  // terdeteksi tampilkan jejak seharian.
  const titik: TitikJejak[] = useMemo(() => {
    const semua = jejak?.jejak ?? [];
    if (!p) return semua;
    const akhir = p.kembali ?? Infinity;
    return semua.filter((t) => t.t >= p.keluar - 5 * 60_000 && t.t <= akhir + 5 * 60_000);
  }, [jejak, p]);

  // Urutan tujuan: yang sudah tiba menurut jam tiba, lalu sisanya.
  const tujuan = useMemo(
    () =>
      rit.pesanan
        .map((x) => ({ x, tiba: data.kunjungan[x.id], pin: x.agenId ? data.pin[x.agenId] : undefined }))
        .sort((a, c) => (a.tiba?.tiba ?? Infinity) - (c.tiba?.tiba ?? Infinity) || a.x.agen.localeCompare(c.x.agen, "id")),
    [rit, data]
  );

  // Bingkai peta ke semua yang tampil sekali jejak masuk.
  useEffect(() => {
    const peta = petaRef.current;
    if (!peta || !jejak) return;
    const titikBingkai: [number, number][] = [
      ...titik.map((t): [number, number] => [t.lat, t.lng]),
      ...tujuan.flatMap((t) => (t.pin ? [[t.pin.lat, t.pin.lng] as [number, number]] : [])),
      ...(data.pabrik ? [[data.pabrik.lat, data.pabrik.lng] as [number, number]] : []),
    ];
    if (titikBingkai.length === 0) return;
    const id = setTimeout(() => {
      peta.invalidateSize();
      peta.fitBounds(L.latLngBounds(titikBingkai), { padding: [40, 40], maxZoom: 15 });
    }, 50);
    return () => clearTimeout(id);
  }, [jejak, titik, tujuan, data.pabrik]);

  const persen = k.kapasitas ? Math.round((rit.setara / k.kapasitas) * 100) : null;
  const pusat: [number, number] = data.pabrik ? [data.pabrik.lat, data.pabrik.lng] : [-7.867, 111.463];
  const tanpaPin = tujuan.filter((t) => !t.pin).length;
  const posisiTruk = b.jenis === "berjalan" && jejak?.posisi ? jejak.posisi : null;

  return (
    <Dialog open={buka} onOpenChange={(o) => !o && onTutup()}>
      <DialogContent className="flex h-[min(860px,calc(100dvh-2rem))] w-[min(1200px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-3 pr-12">
          <span className={cn("rounded-[4px] px-1.5 py-px text-[10px] font-extrabold tracking-wide uppercase", keadaan.kelas)}>
            {keadaan.label}
          </span>
          <DialogTitle className="font-display text-lg">
            Rit {b.urutan} <span className="font-normal text-muted-foreground">· DO {rit.nomor}</span>
            {b.lanjutanDari && (
              <span className="ml-2 rounded-[4px] bg-muted px-1.5 py-px align-middle text-xs font-medium text-muted-foreground">
                Lanjutan{" "}
                {new Date(`${b.lanjutanDari}T00:00:00+07:00`).toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" })}
              </span>
            )}
          </DialogTitle>
          <span className="flex items-center gap-1 text-sm">
            <Truck className="size-3.5 text-muted-foreground" />
            <span className="font-mono font-semibold">{k.nama}</span>
          </span>
          <span className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
            <UserRound className="size-3.5" />
            <span className="truncate">{[rit.sopir ?? k.sopirTetap ?? "Sopir belum diisi", rit.kernet].filter(Boolean).join(" · ")}</span>
          </span>
          <span className="text-xs text-muted-foreground">{rit.noDokumen}</span>
        </div>

        <div className="grid min-h-0 flex-1 grid-rows-[auto_1fr] md:grid-cols-[360px_1fr] md:grid-rows-1">
          <div className="no-scrollbar flex min-h-0 flex-col gap-3 overflow-y-auto border-b p-3 md:border-r md:border-b-0">
            <div className="flex flex-col gap-1 rounded-lg border bg-muted/30 px-2.5 py-2">
              <div className="flex items-baseline justify-between text-xs">
                <span className="flex items-center gap-1 text-muted-foreground">
                  <Package className="size-3.5" /> Muatan
                </span>
                <span className={cn("font-semibold tabular-nums", persen != null && persen > 100 && "text-destructive")}>
                  {ribuan(rit.setara)}
                  {k.kapasitas ? ` / ${ribuan(k.kapasitas)}` : ""} balok setara
                  {persen != null && <span className="font-normal text-muted-foreground"> · {persen}%</span>}
                </span>
              </div>
              {persen != null && (
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn("h-full rounded-full", persen > 100 ? "bg-destructive" : persen >= 90 ? "bg-amber-500" : "bg-primary")}
                    style={{ width: `${Math.min(100, persen)}%` }}
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <Statistik ikon={ArrowUpRight} label="Keluar pabrik" nilai={p ? jamWib(p.keluar) : "—"} />
              <Statistik
                ikon={ArrowDownLeft}
                label="Kembali ke pabrik"
                nilai={p?.kembali != null ? jamWib(p.kembali) : p ? "Belum kembali" : "—"}
              />
              <Statistik
                ikon={Clock}
                label="Lama di jalan"
                nilai={p ? lama((p.kembali ?? sekarang) - p.keluar) : "—"}
                kecil={p && p.kembali == null ? "berjalan" : undefined}
              />
              <Statistik ikon={Route} label="Jarak tempuh" nilai={p ? `${ribuan(Math.round(p.jarakKm * 10) / 10)} km` : "—"} />
            </div>

            {!p && (
              <p className="rounded-md border border-dashed px-2.5 py-2 text-[11px] text-muted-foreground">
                {!data.gps[k.id]
                  ? "Kendaraan ini tidak ditemukan di akun SoloFleet PT, jadi perjalanannya tidak bisa dilacak."
                  : !data.pabrik
                    ? "Lokasi pabrik belum bisa ditebak dari GPS, jadi jam keluar/kembali belum bisa dihitung."
                    : "Perjalanan rit ini belum terdeteksi dari GPS. Peta menampilkan jejak seharian."}
              </p>
            )}

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>Tujuan ({tujuan.length})</span>
                {tanpaPin > 0 && (
                  <span className="flex items-center gap-1 text-[11px] font-normal text-muted-foreground">
                    <MapPinOff className="size-3" /> {tanpaPin} tanpa pin
                  </span>
                )}
              </div>
              <ol className="flex flex-col gap-1">
                {tujuan.map(({ x, tiba, pin }, i) => (
                  <li key={x.id} className="flex items-start gap-2 rounded-lg border bg-background/40 px-2 py-1.5">
                    <span
                      className={cn(
                        "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold",
                        tiba ? "bg-emerald-600 text-white" : pin ? "bg-muted text-muted-foreground" : "border border-dashed text-muted-foreground"
                      )}
                    >
                      {pin ? i + 1 : <MapPinOff className="size-3" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="truncate font-medium">{x.agen}</span>
                        <Qty p={x} />
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] leading-4 text-muted-foreground">
                        <span className="truncate">{x.wilayah ?? "Wilayah tidak diketahui"}</span>
                        {tiba ? (
                          <span className="flex items-center gap-0.5 font-medium text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="size-3" /> tiba {jamWib(tiba.tiba)}
                            {tiba.pergi > tiba.tiba && ` · ${lama(tiba.pergi - tiba.tiba)}`}
                          </span>
                        ) : pin ? (
                          <span>belum terdeteksi tiba</span>
                        ) : (
                          <span>pin lokasi belum dipasang</span>
                        )}
                      </div>
                      {x.returKecil + x.returBesar > 0 && (
                        <div className="flex items-center gap-1 text-[11px] text-orange-600 dark:text-orange-400">
                          <CornerDownLeft className="size-3" />
                          Retur {[x.returKecil > 0 && `kecil ${x.returKecil}`, x.returBesar > 0 && `besar ${x.returBesar}`].filter(Boolean).join(", ")}
                          {x.alasanRetur && ` · ${x.alasanRetur}`}
                        </div>
                      )}
                      {x.catatan && <div className="text-[11px] text-muted-foreground">Catatan: {x.catatan}</div>}
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            {p && p.berhenti.length > 0 && (
              <div className="flex flex-col gap-1">
                <span className="text-xs font-semibold">Berhenti ≥5 menit ({p.berhenti.length})</span>
                <ul className="flex flex-col gap-0.5">
                  {p.berhenti.map((h) => (
                    <li key={h.mulai}>
                      <button
                        type="button"
                        onClick={() => petaRef.current?.flyTo([h.lat, h.lng], 16)}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[11px] hover:bg-muted"
                      >
                        <PauseCircle className="size-3.5 shrink-0 text-amber-500" />
                        <span className="font-medium tabular-nums">
                          {jamWib(h.mulai)}–{jamWib(h.selesai)}
                        </span>
                        <span className="text-muted-foreground">{lama(h.selesai - h.mulai)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {rit.catatan && <p className="text-[11px] text-muted-foreground">Catatan DO: {rit.catatan}</p>}
          </div>

          <div className="relative z-0 min-h-[320px]">
            <MapContainer
              ref={petaRef}
              center={pusat}
              zoom={11}
              scrollWheelZoom
              zoomControl={false}
              attributionControl={false}
              style={{ height: "100%", width: "100%" }}
            >
              <PetaTile mapStyle={gaya} />
              <MapZoomControl className="top-2 left-2" />
              {titik.length >= 2 && (
                <Polyline
                  positions={titik.map((t): [number, number] => [t.lat, t.lng])}
                  pathOptions={{ color: "#ea580c", weight: 4, opacity: 0.85 }}
                />
              )}
              {p?.berhenti.map((h) => (
                <CircleMarker
                  key={h.mulai}
                  center={[h.lat, h.lng]}
                  radius={6}
                  pathOptions={{ color: "#fff", weight: 2, fillColor: "#f59e0b", fillOpacity: 1 }}
                >
                  <Tooltip>
                    Berhenti {jamWib(h.mulai)}–{jamWib(h.selesai)} · {lama(h.selesai - h.mulai)}
                  </Tooltip>
                </CircleMarker>
              ))}
              {data.pabrik && (
                <Marker position={[data.pabrik.lat, data.pabrik.lng]} icon={IKON_PABRIK}>
                  <Tooltip>Pabrik (perkiraan dari GPS)</Tooltip>
                </Marker>
              )}
              {tujuan.map(({ x, tiba, pin }, i) =>
                pin ? (
                  <Marker key={x.id} position={[pin.lat, pin.lng]} icon={ikonNomor(i + 1, !!tiba)}>
                    <Tooltip>
                      {x.agen}
                      {tiba ? ` · tiba ${jamWib(tiba.tiba)}` : " · belum terdeteksi tiba"}
                    </Tooltip>
                  </Marker>
                ) : null
              )}
              {posisiTruk && (
                <Marker position={[posisiTruk.latitude, posisiTruk.longitude]} icon={ikonTruk(posisiTruk.heading ?? 0)} />
              )}
            </MapContainer>
            <MapStyleSwitcher mapStyle={gaya} onChange={setGaya} className="top-2 right-2" />
            <MapAttribution className="right-2 bottom-2" />
            {!jejak && !galat && (
              <div className="absolute top-2 left-1/2 z-[500] flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-popover/95 px-3 py-1 text-xs shadow">
                <Loader2 className="size-3.5 animate-spin" /> Memuat jejak GPS…
              </div>
            )}
            {(galat || (jejak && titik.length < 2)) && (
              <div className="absolute top-2 left-1/2 z-[500] -translate-x-1/2 rounded-full bg-popover/95 px-3 py-1 text-xs text-muted-foreground shadow">
                {galat ? `Gagal memuat jejak: ${galat}` : "Tidak ada jejak GPS untuk rit ini"}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
