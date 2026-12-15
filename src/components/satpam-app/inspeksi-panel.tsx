"use client";

import { Fragment, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { ArrowDownLeft, ArrowUpRight, Ban, Building2, Check, ChevronDown, ChevronRight, Loader2, MapPin, Navigation, User } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatTime } from "@/lib/format";
import type { SatpamInspectionCard, SatpamTimelineEntry } from "@/lib/queries/satpam-inspection";
import { CheckSummary } from "@/components/vehicle-check-summary";
import { getVehicleChecksForJadwalAction } from "@/app/mkesindo/(dashboard)/delivery/actions";
import { getCekBalokSatpamAction, getPosisiArmadaSatpamAction, type PosisiArmadaSatpam } from "@/app/mkesindo/satpam-app/actions";
import { cn } from "@/lib/utils";
import { NAMA_GERBANG_SATPAM } from "@/lib/satpam-lintas-pt";
import type { VehicleCheckRow } from "@/lib/vehicle-check-types";

type Arah = "BERANGKAT" | "DATANG";

const PetaPosisiArmada = dynamic(() => import("@/components/satpam-app/peta-posisi-armada"), {
  ssr: false,
  loading: () => <div className="h-56 w-full animate-pulse rounded-lg bg-muted" />,
});

// ---------------------------------------------------------------------------
// Plat nomor — benda yang dicocokkan satpam di gerbang. Ditampilkan seperti
// plat putih Indonesia (huruf hitam, bingkai hitam) apa pun temanya, supaya
// mata langsung mencocokkan layar dengan truk di depannya. Nama yang bukan
// plat (mis. "Truk 1", "bentor") tampil sebagai teks biasa.
// ---------------------------------------------------------------------------
const POLA_PLAT = /^[A-Z]{1,2}\s*\d{1,4}\s*[A-Z]{0,3}$/i;

function PlatNomor({ teks, kecil }: { teks: string; kecil?: boolean }) {
  const t = teks.trim();
  if (!POLA_PLAT.test(t)) {
    return <span className={cn("font-display font-semibold", kecil ? "text-sm" : "text-base")}>{t}</span>;
  }
  const bagian = t.toUpperCase().match(/^([A-Z]{1,2})\s*(\d{1,4})\s*([A-Z]{0,3})$/)!;
  return (
    <span
      aria-label={`Plat ${bagian.slice(1).filter(Boolean).join(" ")}`}
      className={cn(
        "inline-flex items-center rounded-[5px] border-2 border-black bg-white font-mono font-bold leading-none text-black shadow-[inset_0_0_0_1.5px_white,inset_0_0_0_2.5px_black]",
        kecil ? "gap-1 px-1.5 py-1 text-xs" : "gap-1.5 px-2 py-1 text-base tracking-wide"
      )}
    >
      <span>{bagian[1]}</span>
      <span>{bagian[2]}</span>
      {bagian[3] && <span>{bagian[3]}</span>}
    </span>
  );
}

// Penanda PT: titik warna + nama. PT pemilik akun netral, PT tamu biru.
function PenandaPt({ nama, tamu }: { nama: string; tamu: boolean }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium text-muted-foreground">
      <span className={cn("size-2 rounded-full", tamu ? "bg-sky-500" : "bg-primary")} aria-hidden />
      {nama}
    </span>
  );
}

function hrefInspeksi(card: SatpamInspectionCard): string {
  return card.ritId
    ? `/mkesindo/satpam-app/inspeksi-balok/${card.pt}/${encodeURIComponent(card.ritId)}?tipe=${card.tipe}`
    : `/mkesindo/satpam-app/inspeksi/${card.jadwalId}?tipe=${card.tipe}`;
}

// Perkiraan tiba yang sudah lewat → "lewat 2 jam" (truk belum dicatat tiba).
function lewatDari(iso: string): string | null {
  const menit = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (!(menit >= 15)) return null;
  if (menit < 60) return `lewat ${menit} mnt`;
  if (menit < 48 * 60) return `lewat ${Math.floor(menit / 60)} jam`;
  return `lewat ${Math.floor(menit / 1440)} hari`;
}

// Tanggal ringkas di bawah jam kartu: "Hari ini" / "Kemarin" / "Besok",
// selain itu "Sen, 14 Des". Zona waktu perangkat (HP satpam = WIB), sama
// dengan formatTime.
function tanggalRingkas(iso: string): string {
  const d = new Date(iso);
  const awal = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const selisih = Math.round((awal(d) - awal(new Date())) / 86_400_000);
  if (selisih === 0) return "Hari ini";
  if (selisih === -1) return "Kemarin";
  if (selisih === 1) return "Besok";
  return new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short" }).format(d);
}

// Chip qty per jenis (seperti Papan Kendaraan/Pemesanan): [10KG 340] atau
// [Balok Kecil 130]. Jenis bernilai 0 tidak ditampilkan.
function chipMuatan(card: SatpamInspectionCard): { label: string; nilai: number }[] {
  if (card.chipQty) return card.chipQty;
  const daftar =
    card.tipe === "DATANG"
      ? [
          { label: "Retur 10KG", nilai: card.qtyRetur10KG },
          { label: "Retur 5KG", nilai: card.qtyRetur5KG },
        ]
      : [
          { label: "10KG", nilai: card.qty10KG },
          { label: "5KG", nilai: card.qty5KG },
        ];
  return daftar.filter((c) => c.nilai > 0);
}

function teksTanpaChip(card: SatpamInspectionCard): string {
  if (card.teksQty) return card.teksQty;
  return card.tipe === "DATANG" ? "Tanpa retur" : "Tanpa muatan";
}

function ChipQty({ label, nilai }: { label: string; nilai: number }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-foreground/10 px-1.5 py-0.5 text-xs tabular-nums text-foreground/75">
      {label}
      <span className="font-semibold text-foreground">{nilai.toLocaleString("id-ID")}</span>
    </span>
  );
}

// Waktu relatif posisi GPS: "baru saja", "5 mnt lalu", "2 jam lalu".
function relatif(iso: string): string {
  const menit = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  if (menit < 1) return "baru saja";
  if (menit < 60) return `${menit} mnt lalu`;
  if (menit < 48 * 60) return `${Math.floor(menit / 60)} jam lalu`;
  return `${Math.floor(menit / 1440)} hari lalu`;
}

// Tombol + dialog posisi armada saat ini (GPS SoloFleet/Hino, dicocokkan
// lewat plat). Diambil saat dibuka, bukan saat antrean dimuat.
function TombolPosisi({ card, plat }: { card: SatpamInspectionCard; plat: string }) {
  const [open, setOpen] = useState(false);
  const [memuat, setMemuat] = useState(false);
  const [posisi, setPosisi] = useState<PosisiArmadaSatpam | null>(null);
  const [pesan, setPesan] = useState<string | null>(null);

  function buka() {
    setOpen(true);
    setMemuat(true);
    setPesan(null);
    getPosisiArmadaSatpamAction(card.pt, plat)
      .then((r) => {
        if (!r.success) setPesan(r.error);
        else if (!r.data) setPesan("Posisi armada ini tidak ditemukan di GPS (alat GPS belum terpasang atau plat berbeda).");
        else setPosisi(r.data);
      })
      .catch(() => setPesan("Gagal mengambil posisi armada."))
      .finally(() => setMemuat(false));
  }

  return (
    <>
      <button
        type="button"
        onClick={buka}
        className="relative z-10 flex min-h-10 shrink-0 touch-manipulation items-center gap-1 rounded-full border bg-card px-3 text-xs font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Navigation className="size-3.5" />
        Posisi
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Posisi {plat}</DialogTitle>
          </DialogHeader>
          {memuat && !posisi && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Mengambil posisi terbaru…
            </p>
          )}
          {pesan && <p className="text-sm text-muted-foreground">{pesan}</p>}
          {posisi && (
            <div className="flex flex-col gap-3">
              <PetaPosisiArmada
                lat={posisi.latitude}
                lng={posisi.longitude}
                heading={posisi.heading}
                usang={posisi.usang}
              />
              <div className="space-y-1 text-sm">
                <p className="font-medium">{posisi.lokasi ?? `${posisi.latitude.toFixed(5)}, ${posisi.longitude.toFixed(5)}`}</p>
                <p className="text-muted-foreground">
                  Diperbarui {relatif(posisi.recordedAt)} ({formatTime(posisi.recordedAt)})
                  {posisi.speedKmh != null && ` · ${Math.round(posisi.speedKmh)} km/jam`}
                  {posisi.mesin != null && ` · mesin ${posisi.mesin ? "hidup" : "mati"}`}
                </p>
              </div>
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${posisi.latitude},${posisi.longitude}`}
                target="_blank"
                rel="noreferrer"
                className="self-start text-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                Buka di Google Maps
              </a>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

// Satu kendaraan di antrean, dibuat ringkas (4 baris): plat + waktu, PT +
// sopir, drop terjauh, lalu chip qty dengan tombol Posisi & Periksa. Area
// kartu = tombol ke form inspeksi (lapisan penuh di belakang), tombol Posisi
// & Periksa berada di atasnya. Periksa HARUS tombol sungguhan: wadahnya
// pointer-events-auto (demi Posisi), jadi pil non-tombol di dalamnya
// menelan ketukan tanpa aksi (keluhan "Periksa sulit diklik", 2026-12-14).
function KartuKendaraan({ card, tamu }: { card: SatpamInspectionCard; tamu: boolean }) {
  const router = useRouter();
  const [membuka, setMembuka] = useState(false);
  const siap = card.status === "Terbit" && !card.hangus;
  const plat = card.vehicleNo && card.vehicleNo !== card.armadaNama ? card.vehicleNo : card.armadaNama;
  const julukan = plat !== card.armadaNama ? card.armadaNama : null;
  const waktu = card.tipe === "DATANG" && card.jamEstimasiKedatangan ? card.jamEstimasiKedatangan : card.jamJadwal;
  const labelWaktu = card.tipe === "DATANG" ? (card.ritId ? "Berangkat" : "Tiba") : "Jadwal";
  const telat = card.tipe === "DATANG" && card.jamEstimasiKedatangan ? lewatDari(card.jamEstimasiKedatangan) : null;
  const chip = chipMuatan(card);

  function periksa() {
    setMembuka(true);
    router.push(hrefInspeksi(card));
  }

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-xl border bg-card px-3.5 py-3 pl-4.5 transition-colors",
        siap ? "hover:bg-muted/40" : "opacity-70"
      )}
    >
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", !siap ? "bg-border" : tamu ? "bg-sky-500" : "bg-primary")} />
      {siap && (
        <button
          type="button"
          aria-hidden
          tabIndex={-1}
          disabled={membuka}
          onClick={periksa}
          className="absolute inset-0 rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        />
      )}
      <div className="pointer-events-none relative flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <PlatNomor teks={plat} />
            {julukan && <span className="truncate text-xs text-muted-foreground">{julukan}</span>}
          </div>
          <div className="shrink-0 text-right leading-tight">
            {card.tanpaJam ? (
              <>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Pengiriman</p>
                <p className="font-mono text-sm font-semibold tabular-nums">{card.nomorRit}</p>
              </>
            ) : (
              <>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  {labelWaktu}
                  {card.nomorRit && ` · ${card.nomorRit}`}
                </p>
                <p className="font-mono text-base font-semibold tabular-nums">{formatTime(waktu)}</p>
                <p suppressHydrationWarning className="text-[11px] text-muted-foreground">
                  {tanggalRingkas(waktu)}
                  {telat && <span className="ml-1 font-medium text-amber-600 dark:text-amber-400">· {telat}</span>}
                </p>
              </>
            )}
          </div>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <PenandaPt nama={card.ptNama} tamu={tamu} />
          <span>·</span>
          <User className="size-3 shrink-0" />
          <span className="truncate text-foreground">{card.driverName ?? "Belum ada sopir"}</span>
        </div>
        {card.lokasiTerjauh && (
          <p className="flex min-w-0 items-center gap-1.5 text-xs">
            <MapPin className="size-3 shrink-0 text-muted-foreground" />
            <span className="shrink-0 text-muted-foreground">Drop Terjauh</span>
            <span className="truncate font-medium" title={card.lokasiTerjauh.label}>
              {card.lokasiTerjauh.label}
            </span>
          </p>
        )}
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            {chip.length > 0 ? (
              chip.map((c) => <ChipQty key={c.label} label={c.label} nilai={c.nilai} />)
            ) : (
              <span className="text-xs text-muted-foreground">{teksTanpaChip(card)}</span>
            )}
          </div>
          <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
            {card.adaGps && <TombolPosisi card={card} plat={plat} />}
            {siap ? (
              <button
                type="button"
                aria-label={`Periksa ${plat}`}
                disabled={membuka}
                onClick={periksa}
                className="flex min-h-10 touch-manipulation items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-80"
              >
                {membuka ? <Loader2 className="size-4 animate-spin" /> : "Periksa"}
                {!membuka && <ChevronRight className="-mr-1 size-4" />}
              </button>
            ) : card.hangus ? (
              <span className="flex items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-1.5 text-xs font-medium text-destructive">
                <Ban className="size-3.5" />
                Hangus
              </span>
            ) : (
              <span className="rounded-full border px-2.5 py-1.5 text-xs font-medium text-muted-foreground">Masih dimuat</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// Riwayat Hari Ini: baris ringkas, diketuk untuk melihat hasil cek yang
// tercatat (foto, odometer, BBM, muatan).
function BarisRiwayat({ entry, tamu }: { entry: SatpamTimelineEntry; tamu: boolean }) {
  const [open, setOpen] = useState(false);
  const [check, setCheck] = useState<VehicleCheckRow | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const berangkat = entry.tipe === "BERANGKAT";
  const plat = entry.vehicleNo && entry.vehicleNo !== entry.armadaNama ? entry.vehicleNo : entry.armadaNama;

  function handleOpen() {
    setOpen(true);
    if (check) return;
    setLoading(true);
    setError(null);
    const muat: Promise<VehicleCheckRow[]> = entry.ritId
      ? getCekBalokSatpamAction(entry.pt, entry.vehicleCheckId).then((r) => {
          if (!r.success) throw new Error(r.error);
          return r.data ? [r.data] : [];
        })
      : getVehicleChecksForJadwalAction(entry.jadwalId);
    muat
      .then((checks) => {
        const found = checks.find((c) => c.vehicleCheckId === entry.vehicleCheckId);
        if (!found) {
          setError("Data cek kendaraan tidak ditemukan.");
          return;
        }
        setCheck(found);
      })
      .catch(() => setError("Gagal memuat data cek kendaraan."))
      .finally(() => setLoading(false));
  }

  return (
    <li>
      <button
        type="button"
        onClick={handleOpen}
        className="flex w-full items-center gap-3 px-1 py-2.5 text-left transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span className="w-11 shrink-0 font-mono text-sm tabular-nums text-muted-foreground">{formatTime(entry.checkedAt)}</span>
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-full",
            berangkat ? "bg-primary/10 text-primary" : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          )}
          title={berangkat ? "Cek Berangkat" : "Cek Datang"}
        >
          {berangkat ? <ArrowUpRight className="size-4" /> : <ArrowDownLeft className="size-4" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-center gap-2">
            <PlatNomor teks={plat} kecil />
            <span className="truncate text-sm">{entry.driverName ?? "Tanpa sopir"}</span>
          </span>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <PenandaPt nama={entry.ptNama} tamu={tamu} />
            <span>· {berangkat ? "Berangkat" : "Tiba"}</span>
            <span className="font-mono tabular-nums">· {entry.odometerKM.toLocaleString("id-ID")} km</span>
          </span>
        </span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {berangkat ? "Cek Berangkat" : "Cek Datang"} — {plat}
            </DialogTitle>
          </DialogHeader>
          {loading && <p className="text-sm text-muted-foreground">Memuat…</p>}
          {error && <p className="text-sm text-destructive">{error}</p>}
          {check && <CheckSummary check={check} />}
        </DialogContent>
      </Dialog>
    </li>
  );
}

// Pemilih arah: dua tombol besar berangka, menggantikan tab teks biasa —
// satpam langsung melihat berapa kendaraan menunggu di tiap arah.
function PilihArah({ arah, onChange, jumlah }: { arah: Arah; onChange: (a: Arah) => void; jumlah: Record<Arah, number> }) {
  const opsi: { nilai: Arah; label: string; ikon: typeof ArrowUpRight }[] = [
    { nilai: "BERANGKAT", label: "Berangkat", ikon: ArrowUpRight },
    { nilai: "DATANG", label: "Tiba", ikon: ArrowDownLeft },
  ];
  return (
    <div role="tablist" aria-label="Arah kendaraan" className="grid grid-cols-2 gap-2">
      {opsi.map(({ nilai, label, ikon: Ikon }) => {
        const aktif = arah === nilai;
        return (
          <button
            key={nilai}
            type="button"
            role="tab"
            aria-selected={aktif}
            onClick={() => onChange(nilai)}
            className={cn(
              "flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              aktif ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted/50"
            )}
          >
            <span className="flex items-center gap-1.5 text-sm font-semibold">
              <Ikon className="size-4" />
              {label}
            </span>
            <span className={cn("font-mono text-2xl font-semibold tabular-nums leading-none", !aktif && jumlah[nilai] === 0 && "text-muted-foreground")}>
              {jumlah[nilai]}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// Pemilih PT antrean: tombol pil (titik warna + nama) dan menu berisi
// semua PT dengan jumlah kendaraan yang menunggu diperiksa. Pilihan pertama =
// lokasi gerbang (semua PT).
function PilihPt({
  nilai,
  onChange,
  semua,
  daftar,
}: {
  nilai: string;
  onChange: (kode: string) => void;
  semua: string;
  daftar: { kode: string; nama: string; tamu: boolean; menunggu: number }[];
}) {
  const aktif = daftar.find((d) => d.kode === nilai);
  const opsi = [
    { kode: "", nama: semua, sub: `${daftar.length} PT`, warna: "bg-foreground", menunggu: daftar.reduce((n, d) => n + d.menunggu, 0) },
    ...daftar.map((d) => ({ kode: d.kode, nama: d.nama, sub: null, warna: d.tamu ? "bg-sky-500" : "bg-primary", menunggu: d.menunggu })),
  ];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label="Saring PT"
            className="group flex h-9 min-w-0 max-w-full items-center gap-2 rounded-full border bg-card pr-2.5 pl-3 text-sm font-medium shadow-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-expanded:bg-muted"
          />
        }
      >
        {aktif ? (
          <span className={cn("size-2 shrink-0 rounded-full", aktif.tamu ? "bg-sky-500" : "bg-primary")} aria-hidden />
        ) : (
          <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <span className="truncate">{aktif?.nama ?? semua}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-aria-expanded:rotate-180 motion-reduce:transition-none" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={6} className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Tampilkan antrean</DropdownMenuLabel>
          {opsi.map((o, i) => (
            <Fragment key={o.kode || "semua"}>
              {i === 1 && <DropdownMenuSeparator />}
              <DropdownMenuItem onClick={() => onChange(o.kode)} className="gap-2.5 py-2">
                {o.kode ? (
                  <span className={cn("ml-1 size-2 shrink-0 rounded-full", o.warna)} aria-hidden />
                ) : (
                  <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                )}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{o.nama}</span>
                  {o.sub && <span className="text-xs text-muted-foreground">Semua PT · {o.sub}</span>}
                </span>
                <span className="rounded-full bg-muted px-1.5 font-mono text-xs tabular-nums text-muted-foreground" title="Menunggu diperiksa">
                  {o.menunggu}
                </span>
                <Check className={cn("size-4 shrink-0 text-primary", nilai !== o.kode && "invisible")} />
              </DropdownMenuItem>
            </Fragment>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function JudulBagian({ children, jumlah }: { children: React.ReactNode; jumlah: number }) {
  return (
    <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
      {children}
      <span className="font-mono tabular-nums">{jumlah}</span>
      <span className="h-px flex-1 bg-border" aria-hidden />
    </h3>
  );
}

// Konten tab "Inspeksi" Aplikasi Satpam — antrean gabungan semua PT di
// gerbang (lihat satpam-antrean-gabungan.ts). Header milik SatpamTabShell.
export function InspeksiPanel({
  cards,
  timeline,
  galat,
  active,
}: {
  cards: SatpamInspectionCard[];
  timeline: SatpamTimelineEntry[];
  galat: string[];
  active: boolean;
}) {
  const [arah, setArah] = useState<Arah>("BERANGKAT");
  const [ptSaring, setPtSaring] = useState("");
  const router = useRouter();

  // Polling hanya saat panel ini tab aktif — refresh saat tersembunyi di
  // balik Patroli/Tamu membuat router me-remount route lain (lihat riwayat
  // komentar lama di satpam-tab-shell).
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => router.refresh(), 30000);
    return () => clearInterval(id);
  }, [router, active]);

  const daftarPt = [...new Map([...cards, ...timeline].map((c) => [c.pt, c.ptNama])).entries()];
  // PT pemilik akun = entri tanpa ritId; PT lain = tamu (berwarna).
  const ptUtama = [...cards, ...timeline].find((c) => !c.ritId)?.pt ?? "";
  const cocokPt = (pt: string) => !ptSaring || pt === ptSaring;
  const tampil = cards.filter((c) => cocokPt(c.pt));
  const jumlah: Record<Arah, number> = {
    BERANGKAT: tampil.filter((c) => c.tipe === "BERANGKAT" && !c.hangus).length,
    DATANG: tampil.filter((c) => c.tipe === "DATANG" && !c.hangus).length,
  };
  const diArah = tampil.filter((c) => c.tipe === arah);
  const siap = diArah.filter((c) => c.status === "Terbit" && !c.hangus);
  const dimuat = diArah.filter((c) => c.status !== "Terbit" && !c.hangus);
  const hangus = diArah.filter((c) => c.hangus);
  const riwayat = timeline.filter((t) => cocokPt(t.pt));

  return (
    <div className="flex flex-col gap-5 bg-background px-4 pb-6">
      {/* Panel kontrol menempel di atas saat digulir. Baris pertama memberi
          ruang kanan untuk tombol Tampilan & Akun yang melayang. */}
      <div className="sticky top-0 z-20 -mx-4 flex flex-col gap-2.5 border-b bg-background/95 px-4 pt-3 pb-3 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="flex h-9 items-center pr-[6.25rem]">
          {daftarPt.length > 1 ? (
            <PilihPt
              nilai={ptSaring}
              onChange={setPtSaring}
              semua={NAMA_GERBANG_SATPAM[ptUtama] ?? "Semua PT"}
              daftar={daftarPt.map(([kode, nama]) => ({
                kode,
                nama,
                tamu: kode !== ptUtama,
                menunggu: cards.filter((c) => c.pt === kode && !c.hangus).length,
              }))}
            />
          ) : (
            <span className="truncate text-sm font-medium">{NAMA_GERBANG_SATPAM[ptUtama] ?? daftarPt[0]?.[1] ?? ""}</span>
          )}
        </div>
        <PilihArah arah={arah} onChange={setArah} jumlah={jumlah} />
      </div>

      {galat.map((g) => (
        <p key={g} role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {g} Daftar diperbarui otomatis tiap 30 detik.
        </p>
      ))}

      <section className="flex flex-col gap-2.5" aria-label="Menunggu diperiksa">
        <JudulBagian jumlah={siap.length}>Menunggu diperiksa</JudulBagian>
        {siap.map((c) => (
          <KartuKendaraan key={`${c.pt}-${c.ritId ?? c.jadwalId}-${c.tipe}`} card={c} tamu={c.pt !== ptUtama} />
        ))}
        {siap.length === 0 && (
          <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            {arah === "BERANGKAT" ? "Belum ada kendaraan yang siap berangkat." : "Belum ada kendaraan yang ditunggu kembali."}
          </p>
        )}
      </section>

      {dimuat.length > 0 && (
        <section className="flex flex-col gap-2.5" aria-label="Masih dimuat">
          <JudulBagian jumlah={dimuat.length}>Masih dimuat</JudulBagian>
          {dimuat.map((c) => (
            <KartuKendaraan key={`${c.pt}-${c.ritId ?? c.jadwalId}-${c.tipe}`} card={c} tamu={c.pt !== ptUtama} />
          ))}
        </section>
      )}

      {hangus.length > 0 && (
        // Berangkat tanpa Cek Berangkat: tetap terlihat, dilipat secara bawaan.
        <details className="group flex flex-col">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md text-xs font-semibold uppercase tracking-wider text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-3.5 -rotate-90 transition-transform group-open:rotate-0 motion-reduce:transition-none" />
            Hangus · berangkat tanpa inspeksi
            <span className="font-mono tabular-nums">{hangus.length}</span>
            <span className="h-px flex-1 bg-border" aria-hidden />
          </summary>
          <div className="mt-2.5 flex flex-col gap-2.5">
            {hangus.map((c) => (
              <KartuKendaraan key={`${c.pt}-${c.ritId ?? c.jadwalId}-${c.tipe}`} card={c} tamu={c.pt !== ptUtama} />
            ))}
          </div>
        </details>
      )}

      <section className="flex flex-col gap-1" aria-label="Riwayat hari ini">
        <JudulBagian jumlah={riwayat.length}>Riwayat hari ini</JudulBagian>
        {riwayat.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Belum ada kendaraan yang diperiksa hari ini.</p>
        ) : (
          <ul className="divide-y">
            {riwayat.map((entry) => (
              <BarisRiwayat key={`${entry.pt}-${entry.vehicleCheckId}`} entry={entry} tamu={entry.pt !== ptUtama} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
