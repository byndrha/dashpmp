"use client";

// Dialog Validasi Rute Es Balok (PMPutra/PMPersada/PMPakis): rute rencana vs
// jejak GPS satu rit, ringkasan, daftar tujuan, dan log pergerakan. Layar
// ≥ lg: peta jadi latar penuh + panel kiri melayang; layar sempit: bertumpuk.
// Semua data lewat `actions` milik PT (server action, sudah dijaga aksesnya).

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { CheckCircle2, RotateCw, Truck, UserRound } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/lib/action-result";
import { analisisJejak } from "@/lib/analisis-jejak";
import type { Perjalanan } from "@/lib/pengiriman-es-balok/deteksi-perjalanan";
import type { PesananValidasi } from "@/lib/queries/validasi-rute-es-balok";
import type {
  DataPenjualanEsBalok,
  DataValidasiEsBalok,
  usulanUrutanEsBalok,
} from "@/lib/validasi-rute-es-balok-handlers";
import type { UrutanSimpan } from "@/lib/validasi-rute-es-balok/aturan";
import { masukanAnalisis } from "@/lib/validasi-rute-es-balok/susun";
import type { TujuanPeta } from "./peta";
import { RingkasanRit } from "./ringkasan";
import { DaftarTujuanEsBalok } from "./daftar-tujuan";
import { LogPergerakanEsBalok, type FokusPeta } from "./log-pergerakan";

// Leaflet membuat ikon di tingkat modul → hanya dimuat di klien.
const PetaValidasiEsBalok = dynamic(() => import("./peta").then((m) => m.PetaValidasiEsBalok), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full rounded-none" />,
});

type Hasil<T> = Promise<ActionResult<T>>;

/** Server action Validasi Rute Es Balok milik satu PT (actions.ts PT itu). */
export interface ActionsValidasiEsBalok {
  muatValidasiEsBalokAction: (ritId: string) => Hasil<DataValidasiEsBalok>;
  usulanUrutanEsBalokAction: (ritId: string, kunciIds: string[]) => Hasil<Awaited<ReturnType<typeof usulanUrutanEsBalok>>>;
  muatPenjualanEsBalokAction: (ritId: string, jalur: { lat: number; lng: number }[]) => Hasil<DataPenjualanEsBalok>;
  muatPesananBelumTerjadwalEsBalokAction: (ritId: string) => Hasil<PesananValidasi[]>;
  ubahKruRitEsBalokAction: (
    ritId: string,
    versi: string,
    data: { sopirId: string | null; kernetId: string | null; catatanErp: string | null }
  ) => Hasil<void>;
  keluarkanPesananEsBalokAction: (ritId: string, versi: string, pemesananId: string) => Hasil<void>;
  pindahPesananEsBalokAction: (ritAsal: string, versiAsal: string, ritTujuan: string, pemesananId: string) => Hasil<void>;
  tambahPesananEsBalokAction: (ritId: string, versi: string, pemesananId: string) => Hasil<void>;
  samakanQtyPesananEsBalokAction: (
    pemesananId: string,
    versi: string,
    alasan: { kategori: string; teks: string | null }
  ) => Hasil<void>;
  simpanUrutanEsBalokAction: (ritId: string, urutan: UrutanSimpan[]) => Hasil<void>;
  simpanCatatanRitEsBalokAction: (ritId: string, teks: string) => Hasil<void>;
  tandaiSelesaiMuatEsBalokAction: (ritId: string) => Hasil<void>;
  batalSelesaiMuatEsBalokAction: (ritId: string) => Hasil<void>;
  simpanAmbangEsBalokAction: (ambang: unknown) => Hasil<void>;
}

export interface DialogValidasiEsBalokProps {
  buka: boolean;
  onTutup: () => void;
  ritId: string;
  // Tanggal (YYYY-MM-DD) rit asal bila kartu ini perjalanan lanjutan lintas tengah malam.
  lanjutanDari?: string;
  actions: ActionsValidasiEsBalok;
  // Minta Papan muat ulang setelah data rit berubah.
  onBerubah: () => void;
  // Pill status dari Papan (keadaanRit); tanpa ini diturunkan dari GPS.
  keadaan?: { label: string; kelas: string };
}

// Lebar panel melayang (layar ≥ lg); peta memberi ruang sebesar ini di kiri.
const LEBAR_PANEL = 440;
const KUERI_LEBAR = "(min-width: 1024px)";

function langgananLebar(cb: () => void) {
  const mql = window.matchMedia(KUERI_LEBAR);
  mql.addEventListener("change", cb);
  return () => mql.removeEventListener("change", cb);
}
const useLayarLebar = () =>
  useSyncExternalStore(
    langgananLebar,
    () => window.matchMedia(KUERI_LEBAR).matches,
    () => false
  );

function keadaanDariGps(p: Perjalanan | null): { label: string; kelas: string } {
  if (!p) return { label: "Belum berangkat", kelas: "bg-amber-600 text-white" };
  if (p.kembali == null) return { label: "Di jalan", kelas: "bg-primary text-primary-foreground" };
  return { label: "Kembali", kelas: "bg-emerald-600 text-white" };
}

// `pada` tabel dashboard = waktu lokal server (WIB) berlabel "Z" → format UTC.
const jamPada = (isoStr: string) =>
  new Date(isoStr).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });

const tanggalPendek = (ymd: string) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });

function Judul({ children }: { children: string }) {
  return <h3 className="px-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{children}</h3>;
}

export function DialogValidasiEsBalok({ buka, onTutup, ritId, lanjutanDari, actions, keadaan }: DialogValidasiEsBalokProps) {
  const muat = actions.muatValidasiEsBalokAction;
  const [percobaan, setPercobaan] = useState(0);
  const [hasil, setHasil] = useState<{
    ritId: string;
    percobaan: number;
    r: ActionResult<DataValidasiEsBalok>;
    pada: number;
  } | null>(null);
  const [fokus, setFokus] = useState<{ lat: number; lng: number; n: number } | null>(null);
  const layarLebar = useLayarLebar();

  useEffect(() => {
    if (!buka) return;
    let batal = false;
    muat(ritId)
      .catch((): ActionResult<DataValidasiEsBalok> => ({ success: false, error: "Gagal memuat data rit — periksa koneksi." }))
      .then((r) => {
        if (!batal) setHasil({ ritId, percobaan, r, pada: Date.now() });
      });
    return () => {
      batal = true;
    };
  }, [buka, ritId, percobaan, muat]);

  // Data lama rit yang sama tetap tampil selama muat ulang; skeleton hanya bila belum ada data.
  const milikRit = hasil?.ritId === ritId ? hasil : null;
  const memuat = !milikRit || milikRit.percobaan !== percobaan;
  const data = milikRit?.r.success ? milikRit.r.data : null;
  const galat = !memuat && milikRit && !milikRit.r.success ? milikRit.r.error : null;
  const muatUlang = useCallback(() => setPercobaan((n) => n + 1), []);

  const analisis = useMemo(() => {
    if (!data) return null;
    const m = masukanAnalisis({
      pesanan: data.rit.pesanan,
      pin: data.pin,
      jejak: data.jejak,
      perjalanan: data.perjalanan,
      pabrik: data.pabrik,
      rencana: data.rencana?.geometry ?? null,
    });
    return m ? analisisJejak(m) : null;
  }, [data]);

  const tujuanPeta = useMemo<TujuanPeta[]>(() => {
    if (!data) return [];
    return data.rit.pesanan.flatMap((p, i) => {
      const t = p.agenId ? data.pin[p.agenId] : undefined;
      return t
        ? [{ id: p.id, nomor: i + 1, nama: p.agen, lat: t.lat, lng: t.lng, tiba: !!analisis?.kunjungan.has(Number(p.id)) }]
        : [];
    });
  }, [data, analisis]);

  const onFokus = useCallback((f: FokusPeta) => setFokus((s) => ({ lat: f.lat, lng: f.lng, n: (s?.n ?? 0) + 1 })), []);

  const rit = data?.rit ?? null;
  const urutan = rit ? rit.urutanRit.indexOf(rit.id) + 1 : 0;
  const pill = keadaan ?? keadaanDariGps(data?.perjalanan ?? null);
  const posisiTruk =
    data?.posisi && data.perjalanan && data.perjalanan.kembali == null
      ? { lat: data.posisi.latitude, lng: data.posisi.longitude, heading: data.posisi.heading }
      : null;
  const tanpaPin = rit ? rit.pesanan.filter((p) => !p.agenId || !data?.pin[p.agenId]).length : 0;

  return (
    <Dialog open={buka} onOpenChange={(o) => !o && onTutup()}>
      <DialogContent className="flex h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2.5 pr-12">
          {rit ? (
            <>
              <span className={cn("rounded-[4px] px-1.5 py-px text-[10px] font-extrabold tracking-wide uppercase", pill.kelas)}>
                {pill.label}
              </span>
              <DialogTitle className="font-display text-lg">
                {urutan > 0 ? `Rit ${urutan}` : "Rit"} <span className="font-normal text-muted-foreground">· DO {rit.nomor}</span>
                {lanjutanDari && (
                  <span className="ml-2 rounded-[4px] bg-muted px-1.5 py-px align-middle text-xs font-medium text-muted-foreground">
                    Lanjutan {tanggalPendek(lanjutanDari)}
                  </span>
                )}
              </DialogTitle>
              <span className="flex items-center gap-1 text-sm">
                <Truck className="size-3.5 text-muted-foreground" />
                <span className="font-mono font-semibold">{rit.kendaraanNama}</span>
              </span>
              <span className="flex items-center gap-1 text-sm">
                <UserRound className="size-3.5 text-muted-foreground" />
                {rit.sopir ?? "Tanpa sopir"}
                {rit.kernet && <span className="text-muted-foreground">· {rit.kernet}</span>}
              </span>
              <span className="font-mono text-xs text-muted-foreground">{rit.noDokumen}</span>
              {rit.selesaiMuat && (
                <span
                  className="flex items-center gap-1 rounded-full bg-emerald-600/15 px-2 py-px text-[11px] font-semibold text-emerald-700 dark:text-emerald-400"
                  title={`Ditandai ${rit.selesaiMuat.olehNama ?? "-"} · ${jamPada(rit.selesaiMuat.pada)}`}
                >
                  <CheckCircle2 className="size-3" />
                  Selesai Muat
                </span>
              )}
              {/* Slot aksi header: tombol Bagikan (Task 10) dan laci Kesimpulan/Penjualan (Task 9). */}
              <div data-slot="aksi-header" className="ml-auto flex items-center gap-1" />
            </>
          ) : (
            <>
              <DialogTitle className="sr-only">Validasi Rute</DialogTitle>
              <Skeleton className="h-6 w-72" />
            </>
          )}
          <DialogDescription className="sr-only">
            Periksa rute rencana dan jejak GPS rit, muatan, tujuan, dan log pergerakan.
          </DialogDescription>
        </div>

        {/* Isi */}
        {data && rit ? (
          <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
            <div className="h-[45dvh] shrink-0 lg:absolute lg:inset-0 lg:h-auto">
              <PetaValidasiEsBalok
                pabrik={data.pabrik}
                tujuan={tujuanPeta}
                rencana={data.rencana?.geometry ?? null}
                jejak={data.jejak}
                analisis={analisis}
                posisiTruk={posisiTruk}
                fokus={fokus}
                penanda={[]}
                ruangKiri={layarLebar ? LEBAR_PANEL + 12 : 0}
                refit={0}
              />
            </div>
            {/* Panel: bertumpuk di bawah peta; ≥ lg melayang di kiri (kaca buram). */}
            <div
              className="flex flex-col lg:absolute lg:top-3 lg:bottom-3 lg:left-3 lg:z-10 lg:overflow-hidden lg:rounded-xl lg:border lg:bg-card/85 lg:shadow-2xl lg:backdrop-blur"
              style={layarLebar ? { width: LEBAR_PANEL } : undefined}
            >
              <div className="border-b p-3">
                <RingkasanRit rit={rit} perjalanan={data.perjalanan} rencanaKm={data.rencana?.jarakKm ?? null} sekarang={milikRit!.pada} />
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-3 p-2 lg:overflow-y-auto">
                <section className="flex flex-col gap-1.5">
                  <Judul>{`Tujuan · ${rit.pesanan.length}`}</Judul>
                  {tanpaPin > 0 && rit.pesanan.length > 0 && (
                    <p className="px-1 text-[11px] text-muted-foreground">
                      {tanpaPin === rit.pesanan.length
                        ? "Belum ada pin lokasi mitra — rute rencana tidak dibuat, kunjungan tidak dinilai."
                        : `${tanpaPin} tujuan tanpa pin lokasi — tidak dinilai.`}
                    </p>
                  )}
                  <DaftarTujuanEsBalok pesanan={rit.pesanan} pin={data.pin} analisis={analisis} onFokus={onFokus} />
                </section>
                <section className="flex flex-col gap-1.5">
                  <Judul>Log pergerakan</Judul>
                  <LogPergerakanEsBalok analisis={analisis} adaGps={data.posisi != null} onFokus={onFokus} />
                </section>
              </div>
            </div>
          </div>
        ) : galat ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="text-sm text-destructive">{galat}</p>
            <Button variant="outline" size="sm" onClick={muatUlang}>
              <RotateCw />
              Coba lagi
            </Button>
          </div>
        ) : (
          <div className="relative flex min-h-0 flex-1 flex-col gap-3 p-3 lg:block">
            <Skeleton className="h-[45dvh] w-full lg:absolute lg:inset-0 lg:h-auto lg:rounded-none" />
            <div className="flex flex-col gap-2 lg:absolute lg:top-3 lg:bottom-3 lg:left-3 lg:w-[440px]">
              <Skeleton className="h-24 w-full bg-muted-foreground/15" />
              <Skeleton className="h-16 w-full bg-muted-foreground/15" />
              <Skeleton className="h-16 w-full bg-muted-foreground/15" />
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
