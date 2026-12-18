"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { MapContainer, Marker, Polyline } from "react-leaflet";
import { PetaTile } from "@/components/dashboard/peta-tile";
import L from "leaflet";
import {
  AlertTriangle,
  PauseCircle,
  PackageOpen,
  Clock,
  Truck,
  Undo2,
  CheckCircle2,
  Wrench,
  Maximize2,
  Minimize2,
  X,
  Link2,
} from "lucide-react";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/lib/format";
import type { MapStyle } from "@/lib/map-styles";
import { MapStyleSwitcher, MapZoomControl, MapAttribution } from "@/components/dashboard/map-controls";
import { KartuInfoArmada } from "@/components/dashboard/kartu-info-armada";
import {
  PALET_ARMADA,
  WARNA_JEJAK,
  WARNA_KELUAR_JALUR,
  hitungKeluarJalur,
  ikonPabrik,
  ikonStop,
  type KeluarJalur,
} from "@/components/dashboard/peta-rute-armada";
import { DialogPenetapanGps, type TargetPenetapanGps } from "@/components/dashboard/dialog-penetapan-gps";
import {
  getVehiclePositionsAction,
  getDeviceTrailAction,
  syncVehicleGpsPositionsAction,
  getArmadaOperationalStatusesAction,
  getRuteAktifArmadaListAction,
  getJejakAktualArmadaListAction,
} from "@/app/mkesindo/(dashboard)/delivery/actions";
import type { VehiclePositionRow, VehicleTrailPoint } from "@/lib/queries/armada-gps";
import type { ArmadaOperationalStatus, RuteAktifArmada } from "@/lib/queries/pengiriman-jadwal";

// Client-only polling: 45s, within the plan's 30-60s spec range and matching
// print-queue-poller.tsx's own interval pattern. No server cron exists yet
// (see the TODO on syncVehicleGpsPositionsAction) so this tab must stay
// mounted (TabsContent doesn't keepMounted) for updates to keep flowing.
const POLL_INTERVAL_MS = 45000;

const HOURS_OPTIONS: { label: string; hours: number }[] = [
  { label: "1 jam", hours: 1 },
  { label: "6 jam", hours: 6 },
  { label: "24 jam", hours: 24 },
];

const PROVIDER_LABELS: Record<VehiclePositionRow["provider"], string> = {
  hino: "Hino Connect",
  solofleet: "SoloFleet",
};

// One entry per ArmadaOperationalStatus["kind"] — label, badge color, and
// icon shown on both the map popup and the side-list card. Colors follow
// this app's existing semantic palette (muted=idle, amber=in-progress-prep,
// primary=core delivery activity, destructive=needs attention).
const STATUS_META: Record<
  ArmadaOperationalStatus["kind"],
  { label: string; badgeClassName: string; Icon: typeof PauseCircle }
> = {
  diam: { label: "Diam", badgeClassName: "bg-muted text-muted-foreground", Icon: PauseCircle },
  proses_muat: { label: "Proses Muat", badgeClassName: "bg-amber-500/15 text-amber-600 dark:text-amber-400", Icon: PackageOpen },
  menunggu_keberangkatan: {
    label: "Menunggu Keberangkatan",
    badgeClassName: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
    Icon: Clock,
  },
  dalam_pengiriman: { label: "Dalam Pengiriman", badgeClassName: "bg-primary/15 text-primary", Icon: Truck },
  perjalanan_kembali: {
    label: "Perjalanan Kembali",
    badgeClassName: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
    Icon: Undo2,
  },
  tiba: { label: "Tiba", badgeClassName: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400", Icon: CheckCircle2 },
  maintenance: { label: "Maintenance", badgeClassName: "bg-destructive/15 text-destructive", Icon: Wrench },
};

// "Dalam Pengiriman ke: <mitra>" / "Status Maintenance Lainnya: <detail>" —
// the two kinds whose display text needs the status's own payload, not just
// its kind.
function statusDetailText(status: ArmadaOperationalStatus): string | null {
  if (status.kind === "dalam_pengiriman") return status.mitraTujuan ? `ke: ${status.mitraTujuan}` : null;
  if (status.kind === "maintenance") return status.label;
  return null;
}

// Same identity key the query layer itself dedupes on (provider,
// external_vehicle_id) — always device identity, never armadaId. A vehicle
// tracked by two providers at once shares one armadaId across two rows on
// purpose (see armada-gps.ts), so armadaId alone can never be used as a key.
function vehicleKey(v: VehiclePositionRow): string {
  return `${v.provider}:${v.externalVehicleId}`;
}

// Top-down truck icon, adapted from route-map.tsx's truckIcon — same shape,
// but rotated by the vehicle's OWN `heading` field (reported by the GPS
// provider) rather than a bearing derived from route geometry, since these
// vehicles have no planned route to compare against.
// `warna` = warna armada (sama dengan jalur rutenya); null = belum terhubung
// ke Armada (abu-abu). `redup` saat armada lain sedang difokuskan.
function truckIcon(headingDeg: number, warna: string | null, redup = false) {
  const bodyColor = warna ?? "#9ca3af";
  const cabColor = warna ?? "#6b7280";
  return L.divIcon({
    className: "",
    html: `<div style="width:28px;height:28px;transform:rotate(${headingDeg}deg);transform-origin:50% 50%;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45));opacity:${redup ? 0.35 : 1}">
      <svg viewBox="0 0 24 24" width="28" height="28">
        <rect x="7" y="10" width="10" height="12" rx="1.5" fill="${bodyColor}" stroke="white" stroke-width="1.2" />
        <rect x="8.5" y="2" width="7" height="9" rx="1.5" fill="${cabColor}" stroke="white" stroke-width="1.2" />
      </svg>
    </div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

// Baris status operasional (dari Jadwal) di panel info melayang.
function StatusOperasional({
  status,
  terhubung,
  otherProvider,
}: {
  status: ArmadaOperationalStatus | undefined;
  terhubung: boolean;
  otherProvider: string | null;
}) {
  const meta = status ? STATUS_META[status.kind] : null;
  const detail = status ? statusDetailText(status) : null;
  return (
    <div className="flex flex-col gap-1">
      {meta ? (
        <div className={cn("flex items-start gap-1.5 rounded-md px-2 py-1.5 font-medium", meta.badgeClassName)}>
          <meta.Icon className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {meta.label}
            {detail && <span className="font-normal"> {detail}</span>}
          </span>
        </div>
      ) : (
        !terhubung && (
          <div className="flex items-center gap-1.5 rounded-md bg-muted px-2 py-1.5 text-muted-foreground">
            <PauseCircle className="size-3.5" />
            Belum terhubung ke Armada
          </div>
        )
      )}
      {otherProvider && <p className="text-[11px] text-muted-foreground">Juga dilacak: {otherProvider}</p>}
    </div>
  );
}

// Label singkat perangkat GPS di daftar samping.
const PROVIDER_SINGKAT: Record<VehiclePositionRow["provider"], string> = {
  hino: "Hino",
  solofleet: "Solo",
};

// Kekuatan "sinyal" wifi = seberapa baru ping terakhir: titik + 3 busur
// (4) ≤2 mnt, titik + 2 busur (3) ≤5 mnt, titik + 1 busur (2) ≤15 mnt,
// titik saja (1) ≤60 mnt, semua redup (0) lebih lama dari itu.
function levelSinyal(usiaMenit: number): { bar: number; warna: string } {
  if (usiaMenit <= 2) return { bar: 4, warna: "text-emerald-500" };
  if (usiaMenit <= 5) return { bar: 3, warna: "text-emerald-500" };
  if (usiaMenit <= 15) return { bar: 2, warna: "text-amber-500" };
  if (usiaMenit <= 60) return { bar: 1, warna: "text-red-500" };
  return { bar: 0, warna: "text-muted-foreground" };
}

// Busur wifi (kipas) berpusat di (12, 20), sudut ±45°.
const BUSUR_WIFI = [
  "M8.46 16.46A5 5 0 0 1 15.54 16.46",
  "M5.28 13.28A9.5 9.5 0 0 1 18.72 13.28",
  "M2.1 10.1A14 14 0 0 1 21.9 10.1",
];

function IkonSinyal({ bar, className }: { bar: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 22" className={cn("size-3.5 shrink-0", className)} aria-hidden>
      <circle cx={12} cy={19.5} r={1.9} fill="currentColor" opacity={bar >= 1 ? 1 : 0.22} />
      {BUSUR_WIFI.map((d, i) => (
        <path
          key={i}
          d={d}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.6}
          strokeLinecap="round"
          opacity={i + 2 <= bar ? 1 : 0.22}
        />
      ))}
    </svg>
  );
}

// Warna kecepatan: diam abu-abu, <50 hijau, 50–69 kuning, ≥70 merah (batas
// ngebut yang sama dengan Kesimpulan Pengiriman).
function warnaKecepatan(kmh: number | null): string {
  if (kmh == null || Math.round(kmh) === 0) return "text-muted-foreground";
  if (kmh < 50) return "text-emerald-600 dark:text-emerald-400";
  if (kmh < 70) return "text-amber-600 dark:text-amber-400";
  return "text-red-600 dark:text-red-400";
}

function LabelPerangkat({
  v,
  sekarang,
  terpilih,
  onClick,
}: {
  v: VehiclePositionRow;
  sekarang: number;
  terpilih: boolean;
  onClick: () => void;
}) {
  const usiaMenit = Math.max(0, (sekarang - Date.parse(v.recordedAt)) / 60000);
  const sinyal = levelSinyal(usiaMenit);
  const kmh = v.speedKmh != null ? Math.round(v.speedKmh) : null;
  return (
    <button
      type="button"
      onClick={onClick}
      title={`${PROVIDER_LABELS[v.provider]} · update ${formatRelativeTime(v.recordedAt)} · ${
        kmh != null ? `${kmh} km/h` : "kecepatan tidak diketahui"
      }`}
      className={cn(
        "flex shrink-0 items-center gap-0.5 rounded border bg-muted/40 px-1 py-0.5 text-[11px] leading-none tabular-nums hover:bg-accent",
        terpilih && "border-primary bg-accent"
      )}
    >
      <span className="font-medium text-muted-foreground">{PROVIDER_SINGKAT[v.provider]}</span>
      <IkonSinyal bar={sinyal.bar} className={sinyal.warna} />
      <span className={cn("font-semibold", warnaKecepatan(v.speedKmh))}>{kmh ?? "–"}</span>
      <span className="text-[10px] text-muted-foreground">km/h</span>
    </button>
  );
}

export function VehicleGpsPanel({
  initialPositions,
  initialArmadaStatuses,
  armadaNama,
  bolehUbah,
}: {
  initialPositions: VehiclePositionRow[];
  initialArmadaStatuses: { armadaId: number; status: ArmadaOperationalStatus }[];
  /** Nama armada dashpmp (Kelola Armada), mis. "GM 14" — plat/VIN saja sulit dikenali. */
  armadaNama: { armadaId: number; nama: string; plat: string | null }[];
  /** Hak ubah modul Pengiriman — tombol penetapan GPS hanya untuk ini. */
  bolehUbah: boolean;
}) {
  const [targetPenetapan, setTargetPenetapan] = useState<TargetPenetapanGps | null>(null);
  const namaArmada = useMemo(() => new Map(armadaNama.map((a) => [a.armadaId, a.nama])), [armadaNama]);
  const platArmada = useMemo(() => new Map(armadaNama.map((a) => [a.armadaId, a.plat])), [armadaNama]);
  // Plat tampilan: plat armada dashpmp bila terhubung (label perangkat bisa
  // VIN atau salah ketik di aplikasi GPS), selain itu label perangkat.
  const platUntuk = (v: VehiclePositionRow): string =>
    (v.armadaId != null ? platArmada.get(v.armadaId) : null) || v.plateRaw;
  // Nama tampilan: nama armada dashpmp; perangkat yang belum terhubung ke
  // Armada memakai nama yang terdaftar di provider GPS (bila beda dari VIN).
  const namaUntuk = (v: VehiclePositionRow): string | null =>
    (v.armadaId != null ? namaArmada.get(v.armadaId) : undefined) ?? v.rincian.kode ?? null;
  const [positions, setPositions] = useState<VehiclePositionRow[]>(initialPositions);
  const [armadaStatuses, setArmadaStatuses] = useState<Map<number, ArmadaOperationalStatus>>(
    () => new Map(initialArmadaStatuses.map((s) => [s.armadaId, s.status]))
  );
  const [mapStyle, setMapStyle] = useState<MapStyle>("light");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [hoursBack, setHoursBack] = useState(6);
  const [sekarang, setSekarang] = useState(() => Date.now());
  const [trail, setTrail] = useState<VehicleTrailPoint[]>([]);
  // Device|range the current `trail` belongs to — differs while loading.
  const [trailFor, setTrailFor] = useState<string | null>(null);
  const [failedProviders, setFailedProviders] = useState<string[]>([]);
  // Rute rencana Jadwal aktif semua armada, per armadaId. null = belum dimuat.
  const [ruteArmada, setRuteArmada] = useState<Map<number, RuteAktifArmada> | null>(null);
  // Jejak GPS aktual sejak berangkat, per armadaId (hanya armada ber-rute aktif).
  const [jejakAktual, setJejakAktual] = useState<
    Map<number, { titik: [number, number][]; waktu: number[]; kecepatan: (number | null)[] }>
  >(new Map());
  const mapRef = useRef<L.Map | null>(null);
  const kartuRef = useRef<HTMLDivElement | null>(null);
  // Mode layar penuh: pakai Fullscreen API bila tersedia; bila tidak (mis.
  // Safari iPhone) cukup CSS fixed inset-0 menutup seluruh viewport.
  const [layarPenuh, setLayarPenuh] = useState(false);
  const markerRefs = useRef<Map<string, L.Marker>>(new Map());

  const selected = useMemo(() => positions.find((p) => vehicleKey(p) === selectedKey) ?? null, [positions, selectedKey]);

  // Which armada currently have more than one provider reporting a position
  // (a truck with both a Hino Connect and a SoloFleet device installed) —
  // surfaced as a small note on each of that armada's rows/markers so it's
  // clear the other row isn't a duplicate, it's the other device.
  const providersByArmada = useMemo(() => {
    const map = new Map<number, Set<string>>();
    for (const p of positions) {
      if (p.armadaId == null) continue;
      if (!map.has(p.armadaId)) map.set(p.armadaId, new Set());
      map.get(p.armadaId)!.add(p.provider);
    }
    return map;
  }, [positions]);

  // Daftar samping: satu kartu per armada — perangkat GPS armada yang sama
  // (mis. Hino Connect + SoloFleet) digabung ke satu kartu, tiap perangkat
  // jadi satu baris ringkas. Perangkat yang belum terhubung ke Armada tetap
  // satu kartu per perangkat. Urutan kartu mengikuti kemunculan pertama di
  // `positions`; perangkat di dalam kartu diurutkan dari update terbaru.
  // Armada dashpmp yang belum punya perangkat GPS terhubung sama sekali.
  const armadaTanpaGps = useMemo(() => {
    const adaGps = new Set(positions.map((p) => p.armadaId).filter((id) => id != null));
    return armadaNama.filter((a) => !adaGps.has(a.armadaId));
  }, [positions, armadaNama]);

  const grupArmada = useMemo(() => {
    const grup: { key: string; armadaId: number | null; perangkat: VehiclePositionRow[] }[] = [];
    const indeks = new Map<number, number>();
    for (const p of positions) {
      if (p.armadaId == null) {
        grup.push({ key: vehicleKey(p), armadaId: null, perangkat: [p] });
        continue;
      }
      const i = indeks.get(p.armadaId);
      if (i == null) {
        indeks.set(p.armadaId, grup.length);
        grup.push({ key: `armada:${p.armadaId}`, armadaId: p.armadaId, perangkat: [p] });
      } else {
        grup[i].perangkat.push(p);
      }
    }
    for (const g of grup) {
      g.perangkat.sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
    }
    return grup;
  }, [positions]);

  function otherProviderLabel(v: VehiclePositionRow): string | null {
    if (v.armadaId == null) return null;
    const providers = providersByArmada.get(v.armadaId);
    if (!providers || providers.size < 2) return null;
    const other = [...providers].find((p) => p !== v.provider);
    return other ? PROVIDER_LABELS[other as VehiclePositionRow["provider"]] : null;
  }

  async function toggleLayarPenuh() {
    const el = kartuRef.current;
    if (!layarPenuh) {
      setLayarPenuh(true);
      if (el?.requestFullscreen && !document.fullscreenElement) {
        try {
          await el.requestFullscreen();
        } catch {
          // Ditolak browser — tetap pakai layar penuh versi CSS.
        }
      }
    } else {
      setLayarPenuh(false);
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {
          // abaikan
        }
      }
    }
  }

  // Keluar dari fullscreen native (Esc / tombol browser) ikut mematikan mode;
  // Esc juga menutup layar penuh versi CSS.
  useEffect(() => {
    function onFsChange() {
      if (!document.fullscreenElement) setLayarPenuh(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !document.fullscreenElement) setLayarPenuh(false);
    }
    document.addEventListener("fullscreenchange", onFsChange);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // Ukuran peta berubah saat masuk/keluar layar penuh — Leaflet perlu diberi tahu.
  useEffect(() => {
    const t = setTimeout(() => mapRef.current?.invalidateSize(), 150);
    return () => clearTimeout(t);
  }, [layarPenuh]);

  function handleSelect(v: VehiclePositionRow) {
    setSelectedKey(vehicleKey(v));
    mapRef.current?.flyTo([v.latitude, v.longitude], 14);
  }

  // Trail fetch per device: re-runs when the selected vehicle, the
  // time-range, or the polled positions change (so the trail's tip follows
  // the truck). Works for devices not yet matched to an Armada too.
  const selProvider = selected?.provider;
  const selDevice = selected?.externalVehicleId;
  const selRecordedAt = selected?.recordedAt;

  // Warna tetap per armada: urutan armadaId (naik) → indeks palet, supaya
  // armada yang sama selalu berwarna sama selama halaman terbuka.
  const warnaArmada = useMemo(() => {
    const ids = [...new Set(positions.map((p) => p.armadaId).filter((id): id is number => id != null))].sort(
      (a, b) => a - b
    );
    return new Map(ids.map((id, i) => [id, PALET_ARMADA[i % PALET_ARMADA.length]]));
  }, [positions]);

  // Rute aktif semua armada: diambil ulang saat daftar armada atau status
  // operasionalnya berubah (mis. stop berikutnya selesai) — bukan tiap ping,
  // supaya OSRM tidak dipanggil tiap 45 detik.
  const armadaIdsKunci = [...warnaArmada.keys()].join(",");
  const statusKunci = [...armadaStatuses.entries()]
    .map(([id, st]) => `${id}:${st.kind}:${st.kind === "dalam_pengiriman" ? st.mitraTujuan ?? "" : ""}`)
    .sort()
    .join("|");
  // Hasil permintaan lama tetap dipakai bila belum ada yang lebih baru
  // (status armada biasanya berubah tepat setelah muat pertama — membuang
  // hasil pertama akan menunda munculnya rute dua kali lipat).
  const ruteSeq = useRef(0);
  const ruteSeqTerpakai = useRef(0);
  useEffect(() => {
    const seq = ++ruteSeq.current;
    (async () => {
      const ids = armadaIdsKunci ? armadaIdsKunci.split(",").map(Number) : [];
      if (ids.length === 0) return;
      const result = await getRuteAktifArmadaListAction(ids);
      if (!result.success || seq < ruteSeqTerpakai.current) return;
      ruteSeqTerpakai.current = seq;
      setRuteArmada(new Map(result.data.map((r) => [r.armadaId, r.rute])));
    })();
  }, [armadaIdsKunci, statusKunci]);
  // Unmount: abaikan semua hasil yang masih di jalan. Disetel ulang saat
  // mount, karena Strict Mode (dev) menjalankan mount→unmount→mount pada
  // instance yang sama — tanpa ini semua hasil rute terbuang selamanya.
  useEffect(() => {
    ruteSeqTerpakai.current = 0;
    return () => {
      ruteSeqTerpakai.current = Number.MAX_SAFE_INTEGER;
    };
  }, []);

  // Fokus: saat armada dipilih, hanya rutenya yang tampil; tanpa pilihan,
  // semua rute aktif tampil.
  const selArmadaId = selected?.armadaId ?? null;
  const ruteSiap = ruteArmada != null;
  const ruteTampil = selArmadaId != null ? (ruteArmada?.get(selArmadaId) ?? null) : null;
  const ruteDigambar: { armadaId: number; rute: RuteAktifArmada; warna: string }[] = ruteArmada
    ? [...ruteArmada.entries()]
        .filter(([id]) => selected == null || id === selArmadaId)
        .map(([armadaId, rute]) => ({ armadaId, rute, warna: warnaArmada.get(armadaId) ?? PALET_ARMADA[0] }))
    : [];
  const pabrikRute = ruteDigambar.find((r) => r.rute.stops.length > 0)?.rute.pabrik ?? null;
  const ruteDipaskanUntuk = useRef<number | null>(null);

  // Jejak aktual sejak jam berangkat tiap rute aktif — dimuat ulang tiap
  // polling (sekarang) supaya ujungnya mengikuti truk.
  const kunciJejak = ruteArmada
    ? [...ruteArmada.entries()]
        .filter(([, r]) => r.jamBerangkat)
        .map(([id, r]) => `${id}@${r.jamBerangkat}`)
        .join(",")
    : "";
  useEffect(() => {
    // Tanpa rute berangkat: data lama dibiarkan — pembacanya selalu lewat
    // ruteArmada, jadi entri armada yang sudah tak ber-rute tidak digambar.
    if (!kunciJejak) return;
    let batal = false;
    const items = kunciJejak.split(",").map((s) => {
      const [id, sejak] = s.split("@");
      return { armadaId: Number(id), sejak };
    });
    getJejakAktualArmadaListAction(items).then((r) => {
      if (!batal && r.success) {
        setJejakAktual(new Map(r.data.map(({ armadaId, ...j }) => [armadaId, j])));
      }
    });
    return () => {
      batal = true;
    };
  }, [kunciJejak, sekarang]);

  // Bagian jejak yang keluar dari rute rencana — aturan sama dengan Log
  // Pergerakan di Validasi Rute (analisisJejak: > BATAS_MENYIMPANG_M dari
  // garis rute, bukan di area pabrik, cukup lama/jauh supaya bukan pantulan).
  const keluarJalur = useMemo(() => {
    const hasil = new Map<number, KeluarJalur>();
    if (!ruteArmada) return hasil;
    for (const [armadaId, j] of jejakAktual) {
      const rute = ruteArmada.get(armadaId);
      if (!rute?.jamBerangkat || !rute.geometri || j.titik.length < 2) continue;
      hasil.set(armadaId, hitungKeluarJalur(j, rute.geometri, { lat: rute.pabrik.latitude, lng: rute.pabrik.longitude }));
    }
    return hasil;
  }, [jejakAktual, ruteArmada]);
  const jumlahArmadaKeluar = [...keluarJalur.values()].filter((k) => k.kali > 0).length;
  const keluarTampil = selArmadaId != null ? keluarJalur.get(selArmadaId) : undefined;
  // Armada terpilih punya jejak aktual sejak berangkat → itu yang digambar
  // (warna armada); jejak biru "Riwayat" hanya untuk yang tidak ber-rute.
  const jejakTerpilihAktual =
    selArmadaId != null &&
    ruteArmada?.get(selArmadaId)?.jamBerangkat != null &&
    (jejakAktual.get(selArmadaId)?.titik.length ?? 0) >= 2;

  // Sekali per pemilihan armada: paskan peta ke rute + posisi kendaraan.
  useEffect(() => {
    if (!ruteTampil?.geometri || selArmadaId == null || !selected) return;
    if (ruteDipaskanUntuk.current === selArmadaId) return;
    ruteDipaskanUntuk.current = selArmadaId;
    const bounds = L.latLngBounds(ruteTampil.geometri);
    bounds.extend([selected.latitude, selected.longitude]);
    mapRef.current?.flyToBounds(bounds, { padding: [40, 40], maxZoom: 15 });
  }, [ruteTampil, selArmadaId, selected]);
  useEffect(() => {
    if (selArmadaId == null) ruteDipaskanUntuk.current = null;
  }, [selArmadaId]);

  // Batal pilih: kembali ke tampilan semua rute, peta dipaskan ke seluruh rute + kendaraan.
  function batalPilih() {
    setSelectedKey(null);
    const titik: [number, number][] = positions.map((p) => [p.latitude, p.longitude]);
    for (const r of ruteArmada?.values() ?? []) if (r.geometri) titik.push(...r.geometri);
    if (titik.length > 0) {
      mapRef.current?.flyToBounds(L.latLngBounds(titik), { padding: [40, 40], maxZoom: 14 });
    }
  }
  // Klik lagi pada yang sedang dipilih = batal pilih.
  function togglePilih(v: VehiclePositionRow, sudahTerpilih: boolean) {
    if (sudahTerpilih) batalPilih();
    else handleSelect(v);
  }
  const trailReady = trailFor === `${selProvider}:${selDevice}|${hoursBack}`;
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!selProvider || !selDevice) {
        if (!cancelled) setTrail([]);
        return;
      }
      const result = await getDeviceTrailAction(selProvider, selDevice, hoursBack);
      if (!cancelled && result.success) {
        setTrail(result.data);
        setTrailFor(`${selProvider}:${selDevice}|${hoursBack}`);
      }
    })();
    return () => {
      cancelled = true;
    };
    // selRecordedAt: refetch when a new ping arrives.
  }, [selProvider, selDevice, selRecordedAt, hoursBack]);

  // Polling: sync every provider, then re-read the latest positions — 45s,
  // cleared on unmount. Relies on this project's Tabs not keeping inactive
  // TabsContent panels mounted, so switching away from the "GPS Kendaraan"
  // tab naturally stops this interval via the cleanup function below.
  useEffect(() => {
    let cancelled = false;
    async function pollOnce() {
      const syncResult = await syncVehicleGpsPositionsAction();
      if (cancelled) return;
      if (syncResult.success) {
        setFailedProviders(syncResult.data.filter((s) => !s.ok).map((s) => s.provider));
      }
      const posResult = await getVehiclePositionsAction();
      if (cancelled || !posResult.success) return;
      setPositions(posResult.data);
      setSekarang(Date.now());

      const armadaIds = [...new Set(posResult.data.map((p) => p.armadaId).filter((id): id is number => id != null))];
      if (armadaIds.length === 0) return;
      const statusResult = await getArmadaOperationalStatusesAction(armadaIds);
      if (!cancelled && statusResult.success) {
        setArmadaStatuses(new Map(statusResult.data.map((s) => [s.armadaId, s.status])));
      }
    }
    // Fire an immediate sync on mount so the tab shows fresh data right away,
    // rather than waiting up to POLL_INTERVAL_MS for the first refresh.
    void pollOnce();
    const interval = setInterval(pollOnce, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  // Setelah penetapan GPS: baca ulang posisi (armada_id sudah diperbarui
  // mundur di server) + status operasional, tanpa menunggu polling 45 dtk.
  async function segarkanPosisi() {
    const posResult = await getVehiclePositionsAction();
    if (!posResult.success) return;
    setPositions(posResult.data);
    setSekarang(Date.now());
    const ids = [...new Set(posResult.data.map((p) => p.armadaId).filter((id): id is number => id != null))];
    if (ids.length === 0) return;
    const statusResult = await getArmadaOperationalStatusesAction(ids);
    if (statusResult.success) setArmadaStatuses(new Map(statusResult.data.map((s) => [s.armadaId, s.status])));
  }

  function bukaPenetapan(target: TargetPenetapanGps) {
    // Dialog dirender di <body>: tidak terlihat bila kartu sedang memakai
    // Fullscreen API, jadi keluar dulu dari layar penuh.
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    setTargetPenetapan(target);
  }

  return (
    <Card
      ref={kartuRef}
      className={cn(layarPenuh && "fixed inset-0 z-50 h-dvh rounded-none ring-0")}
    >
      <CardHeader>
        <CardTitle>GPS Kendaraan</CardTitle>
        <CardAction>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 gap-1.5 px-2 text-xs"
            onClick={toggleLayarPenuh}
            title={layarPenuh ? "Keluar dari layar penuh (Esc)" : "Tampilkan layar penuh"}
          >
            {layarPenuh ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            {layarPenuh ? "Keluar" : "Layar penuh"}
          </Button>
        </CardAction>
        {failedProviders.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {failedProviders.map((provider) => (
              <span key={provider} className="flex items-center gap-1 text-xs text-destructive">
                <AlertTriangle className="size-3.5" />
                gagal sync: {PROVIDER_LABELS[provider as VehiclePositionRow["provider"]] ?? provider}
              </span>
            ))}
          </div>
        )}
      </CardHeader>
      {/* Halaman ini hanya peta: isi tinggi layar yang tersisa (desktop). */}
      <CardContent
        className={cn(
          "flex flex-col gap-4 lg:flex-row",
          layarPenuh
            ? "min-h-0 flex-1 overflow-y-auto lg:overflow-hidden"
            : "lg:h-[calc(100dvh-var(--gps-atas,13.5rem))] lg:min-h-[520px]"
        )}
      >
        <div className={cn("relative z-0 flex-1 lg:h-auto", layarPenuh ? "h-[70dvh] min-h-[320px]" : "h-[65vh] min-h-[420px]")}>
          <MapContainer
            ref={mapRef}
            center={positions.length > 0 ? [positions[0].latitude, positions[0].longitude] : [-7.867, 111.463]}
            zoom={11}
            scrollWheelZoom
            zoomControl={false}
            attributionControl={false}
            style={{ height: "100%", width: "100%", borderRadius: "var(--radius-lg)" }}
          >
            <PetaTile mapStyle={mapStyle} />
            <MapZoomControl className="top-2 left-2" />
            {ruteDigambar.map(
              ({ armadaId, rute, warna }) =>
                rute.geometri && (
                  <Polyline
                    key={`rute-${armadaId}`}
                    positions={rute.geometri}
                    pathOptions={{
                      color: warna,
                      weight: selected ? 9 : 6,
                      opacity: selected ? 0.45 : 0.55,
                      lineCap: "round",
                      lineJoin: "round",
                    }}
                  />
                )
            )}
            {pabrikRute && (
              <Marker position={[pabrikRute.latitude, pabrikRute.longitude]} icon={ikonPabrik} title="Pabrik" />
            )}
            {ruteDigambar.flatMap(({ armadaId, rute, warna }) =>
              rute.stops.map((st) => (
                <Marker
                  key={`stop-${armadaId}-${st.urutan}`}
                  position={[st.latitude, st.longitude]}
                  icon={ikonStop(st.urutan, st.selesai, warna)}
                  title={`#${st.urutan} ${st.nama}${st.selesai ? " (selesai)" : ""}`}
                />
              ))
            )}
            {ruteDigambar.map(({ armadaId, warna }) => {
              const j = jejakAktual.get(armadaId);
              return (
                j &&
                ruteArmada?.get(armadaId)?.jamBerangkat &&
                j.titik.length >= 2 && (
                  <Polyline
                    key={`aktual-${armadaId}`}
                    positions={j.titik}
                    pathOptions={{ color: warna, weight: selected ? 4 : 3, opacity: 0.95, lineJoin: "round" }}
                  />
                )
              );
            })}
            {ruteDigambar.flatMap(({ armadaId }) =>
              (keluarJalur.get(armadaId)?.segmen ?? []).flatMap((seg, i) => [
                <Polyline
                  key={`keluar-tepi-${armadaId}-${i}`}
                  positions={seg}
                  pathOptions={{ color: "#ffffff", weight: selected ? 9 : 7, opacity: 0.9 }}
                />,
                <Polyline
                  key={`keluar-${armadaId}-${i}`}
                  positions={seg}
                  pathOptions={{ color: WARNA_KELUAR_JALUR, weight: selected ? 5 : 4, opacity: 0.95 }}
                />,
              ])
            )}
            {!jejakTerpilihAktual && trailReady && trail.length >= 2 && (
              <Polyline
                positions={trail.map((p): [number, number] => [p.latitude, p.longitude])}
                pathOptions={{ color: WARNA_JEJAK, weight: 4 }}
              />
            )}
            {positions.map((v) => (
              <Marker
                key={vehicleKey(v)}
                position={[v.latitude, v.longitude]}
                icon={truckIcon(
                  v.heading ?? 0,
                  v.armadaId != null ? (warnaArmada.get(v.armadaId) ?? null) : null,
                  selected != null &&
                    (selArmadaId != null ? v.armadaId !== selArmadaId : vehicleKey(v) !== selectedKey)
                )}
                zIndexOffset={1000}
                title={namaUntuk(v) ? `${namaUntuk(v)} · ${platUntuk(v)}` : v.plateRaw}
                eventHandlers={{ click: () => togglePilih(v, vehicleKey(v) === selectedKey) }}
                ref={(instance) => {
                  if (instance) markerRefs.current.set(vehicleKey(v), instance);
                  else markerRefs.current.delete(vehicleKey(v));
                }}
              />
            ))}
          </MapContainer>

          <MapStyleSwitcher mapStyle={mapStyle} onChange={setMapStyle} className="top-2 right-2" />
          <MapAttribution className="bottom-2 right-2" />
          {ruteSiap && (selected == null || selArmadaId != null) && (
            <div className="pointer-events-none absolute top-2 left-1/2 z-[1000] flex -translate-x-1/2 items-center gap-3 whitespace-nowrap rounded-md border bg-background/90 px-2.5 py-1 text-[11px] shadow-sm backdrop-blur">
              {selected == null ? (
                ruteDigambar.length > 0 ? (
                  <>
                    <span className="flex items-center gap-1.5">
                      <span className="flex">
                        {ruteDigambar.slice(0, 4).map((r) => (
                          <span key={r.armadaId} className="-mr-1 size-2.5 rounded-full ring-1 ring-background" style={{ background: r.warna }} />
                        ))}
                      </span>
                      <span className="ml-1">{ruteDigambar.length} rute aktif</span>
                    </span>
                    <span className="text-muted-foreground">garis tebal = rencana · tipis = aktual</span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-1 w-4 rounded-full" style={{ background: WARNA_KELUAR_JALUR }} />
                      {jumlahArmadaKeluar > 0 ? (
                        <span className="font-medium text-red-600 dark:text-red-400">{jumlahArmadaKeluar} armada keluar jalur</span>
                      ) : (
                        <span className="text-muted-foreground">keluar jalur</span>
                      )}
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">Tidak ada jadwal pengiriman aktif</span>
                )
              ) : ruteTampil ? (
                <>
                  <span className="flex items-center gap-1.5">
                    <span className="h-1.5 w-5 rounded-full" style={{ background: (selArmadaId != null ? warnaArmada.get(selArmadaId) : undefined) ?? PALET_ARMADA[0], opacity: 0.7 }} />
                    Rute rencana
                    {ruteTampil.jarakKm != null && (
                      <span className="text-muted-foreground">
                        {ruteTampil.jarakKm.toLocaleString("id-ID")} km
                      </span>
                    )}
                  </span>
                  {jejakTerpilihAktual ? (
                    <>
                      <span className="flex items-center gap-1.5">
                        <span className="h-1 w-5 rounded-full" style={{ background: (selArmadaId != null ? warnaArmada.get(selArmadaId) : undefined) ?? PALET_ARMADA[0] }} />
                        Jejak aktual
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="h-1 w-5 rounded-full" style={{ background: WARNA_KELUAR_JALUR }} />
                        {keluarTampil && keluarTampil.kali > 0 ? (
                          <span className="font-medium text-red-600 dark:text-red-400">
                            Keluar jalur {keluarTampil.kali}× · maks {(keluarTampil.maksM / 1000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} km
                          </span>
                        ) : (
                          <span className="text-muted-foreground">sesuai jalur</span>
                        )}
                      </span>
                    </>
                  ) : (
                    <span className="flex items-center gap-1.5">
                      <span className="h-1 w-5 rounded-full" style={{ background: WARNA_JEJAK }} />
                      Jejak GPS
                    </span>
                  )}
                  {!ruteTampil.sudahBerangkat && <span className="text-muted-foreground">belum berangkat</span>}
                  {ruteTampil.tanpaTitik > 0 && (
                    <span className="text-amber-600 dark:text-amber-400">{ruteTampil.tanpaTitik} mitra tanpa titik</span>
                  )}
                  {ruteTampil.stops.length > 0 && !ruteTampil.geometri && (
                    <span className="text-destructive">rute gagal dihitung</span>
                  )}
                </>
              ) : (
                <span className="text-muted-foreground">Tidak ada jadwal pengiriman aktif</span>
              )}
              {selected != null && (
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
          {selected && (
            <KartuInfoArmada
              v={selected}
              nama={namaUntuk(selected)}
              jejak={trail}
              jam={hoursBack}
              jejakSiap={trailReady}
              sekarang={sekarang}
              onTutup={batalPilih}
              className="bottom-2 left-2"
              tambahan={
                <>
                  <StatusOperasional
                    status={selected.armadaId != null ? armadaStatuses.get(selected.armadaId) : undefined}
                    terhubung={selected.armadaId != null}
                    otherProvider={otherProviderLabel(selected)}
                  />
                  {bolehUbah && (
                    <button
                      type="button"
                      onClick={() => bukaPenetapan({ jenis: "perangkat", perangkat: selected })}
                      className="flex w-fit items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium hover:bg-accent"
                    >
                      <Link2 className="size-3" />
                      {selected.armadaId == null ? "Tetapkan armada" : "Ubah armada GPS ini"}
                    </button>
                  )}
                </>
              }
            />
          )}
        </div>

        <div className="flex w-full flex-col gap-3 lg:min-h-0 lg:w-[21rem] lg:shrink-0">
          <div className="flex items-center gap-1">
            <span className="text-xs text-muted-foreground">Riwayat:</span>
            {HOURS_OPTIONS.map((opt) => (
              <Button
                key={opt.hours}
                type="button"
                size="sm"
                variant={hoursBack === opt.hours ? "default" : "outline"}
                className="h-7 px-2 text-xs"
                disabled={!selected}
                onClick={() => setHoursBack(opt.hours)}
              >
                {opt.label}
              </Button>
            ))}
          </div>

          <div className="flex max-h-80 flex-col gap-2 overflow-y-auto lg:max-h-none lg:min-h-0 lg:flex-1">
            {positions.length === 0 && (
              <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
                Belum ada data posisi kendaraan.
              </p>
            )}
            {grupArmada.map((g) => {
              const utama = g.perangkat[0];
              const adaTerpilih = g.perangkat.some((p) => vehicleKey(p) === selectedKey);
              const status = g.armadaId != null ? armadaStatuses.get(g.armadaId) : undefined;
              const meta = status ? STATUS_META[status.kind] : null;
              const detail = status ? statusDetailText(status) : null;
              return (
                <div
                  key={g.key}
                  className={cn(
                    "flex flex-col gap-1 rounded-md border border-l-4 px-2.5 py-1.5 text-sm transition-colors hover:bg-accent/50",
                    adaTerpilih && "border-primary"
                  )}
                  // Garis kiri = warna armada, sama dengan jalur rutenya di peta.
                  style={{
                    borderLeftColor: g.armadaId != null ? warnaArmada.get(g.armadaId) : undefined,
                  }}
                >
                  {/* Baris nama: plat di kiri, satu label per perangkat GPS di kanan. */}
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => togglePilih(utama, adaTerpilih)}
                      title={adaTerpilih ? "Klik lagi untuk tampilkan semua rute" : undefined}
                      className="mr-auto min-w-0 truncate text-left font-medium hover:underline"
                    >
                      {namaUntuk(utama) ? (
                        <>
                          {namaUntuk(utama)}
                          <span className="ml-1.5 text-xs font-normal text-muted-foreground">{platUntuk(utama)}</span>
                        </>
                      ) : (
                        utama.plateRaw
                      )}
                    </button>
                    {g.perangkat.map((v) => (
                      <LabelPerangkat
                        key={vehicleKey(v)}
                        v={v}
                        sekarang={sekarang}
                        terpilih={vehicleKey(v) === selectedKey}
                        onClick={() => togglePilih(v, vehicleKey(v) === selectedKey)}
                      />
                    ))}
                  </div>
                  {/* Status operasional (sekali per armada). */}
                  {g.armadaId == null ? (
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="mr-auto min-w-0 truncate">Belum terhubung ke Armada</span>
                      {bolehUbah && (
                        <button
                          type="button"
                          onClick={() => bukaPenetapan({ jenis: "perangkat", perangkat: utama })}
                          className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 font-medium text-foreground hover:bg-accent"
                        >
                          <Link2 className="size-3" />
                          Tetapkan armada
                        </button>
                      )}
                    </span>
                  ) : (
                    <div className="flex min-w-0 items-center gap-1">
                      {meta && (
                        <span
                          className={cn(
                            "flex w-fit min-w-0 items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium",
                            meta.badgeClassName
                          )}
                        >
                          <meta.Icon className="size-3.5 shrink-0" />
                          <span className="truncate">
                            {meta.label}
                            {detail && <span className="font-normal"> {detail}</span>}
                          </span>
                        </span>
                      )}
                      {(keluarJalur.get(g.armadaId)?.kali ?? 0) > 0 && (
                        <span
                          className="ml-auto shrink-0 whitespace-nowrap rounded bg-red-500/10 px-1.5 py-0.5 text-[11px] font-medium text-red-600 dark:text-red-400"
                          title="Bagian jejak GPS lebih dari 300 m dari rute rencana — klik armada untuk melihat di peta"
                        >
                          Keluar jalur {keluarJalur.get(g.armadaId)!.kali}×
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {armadaTanpaGps.length > 0 && (
              <>
                <div className="mt-1 flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  Belum ada GPS
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[11px]">{armadaTanpaGps.length}</span>
                  <span className="h-px flex-1 bg-border" />
                </div>
                {armadaTanpaGps.map((a) => (
                  <div
                    key={`tanpa-gps-${a.armadaId}`}
                    className="flex items-center gap-2 rounded-md border border-dashed px-2.5 py-1.5 text-sm"
                  >
                    <span className="mr-auto min-w-0 truncate font-medium">
                      {a.nama}
                      {a.plat && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{a.plat}</span>}
                    </span>
                    {bolehUbah && (
                      <button
                        type="button"
                        onClick={() => bukaPenetapan({ jenis: "armada", armadaId: a.armadaId })}
                        className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-medium hover:bg-accent"
                      >
                        <Link2 className="size-3" />
                        Tetapkan GPS
                      </button>
                    )}
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      </CardContent>
      <DialogPenetapanGps
        target={targetPenetapan}
        onTutup={() => setTargetPenetapan(null)}
        armadaList={armadaNama}
        positions={positions}
        namaUntuk={namaUntuk}
        onTersimpan={() => void segarkanPosisi()}
      />
    </Card>
  );
}
