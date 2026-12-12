"use client";

// Dialog Validasi Rute Es Balok (PMPutra/PMPersada/PMPakis): rute rencana vs
// jejak GPS satu rit, ringkasan, daftar tujuan, dan log pergerakan. Layar
// ≥ lg: peta jadi latar penuh + panel kiri melayang; layar sempit: bertumpuk.
// Semua data lewat `actions` milik PT (server action, sudah dijaga aksesnya).

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AlertTriangle, ClipboardCheck, Loader2, RotateCw, TrendingUp, Truck, UserRound, X } from "lucide-react";
import { toast } from "sonner";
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
import { bolehUbahIsi, type UrutanSimpan } from "@/lib/validasi-rute-es-balok/aturan";
import type { AmbangKesimpulan } from "@/lib/kesimpulan/ambang";
import { jalurPenjualanEsBalok, masukanKesimpulanEsBalok } from "@/lib/validasi-rute-es-balok/kesimpulan";
import { masukanAnalisis } from "@/lib/validasi-rute-es-balok/susun";
import type { PenandaPenjualanEsBalok, TujuanPeta } from "./peta";
import { RingkasanRit } from "./ringkasan";
import { DaftarTujuanEsBalok } from "./daftar-tujuan";
import { LogPergerakanEsBalok, type FokusPeta } from "./log-pergerakan";
import { MenuAksiPesanan, TambahPesanan } from "./aksi-isi";
import { CatatanRit } from "./catatan";
import { KesimpulanEsBalok } from "./kesimpulan";
import { PenjualanEsBalok } from "./penjualan";
import { KruRit } from "./kru";
import { TombolSamakanQty } from "./samakan-qty";
import { SelesaiMuatKontrol } from "./selesai-muat";
import type { Tulis } from "./tulis";
import { keadaanDariPesanan, susunSimpan, TombolOptimalkan, type KeadaanUrutan } from "./urutan";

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

const tanggalPendek = (ymd: string) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });

function Judul({ children }: { children: string }) {
  return <h3 className="px-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{children}</h3>;
}

export function DialogValidasiEsBalok({ buka, onTutup, ritId, lanjutanDari, actions, onBerubah, keadaan }: DialogValidasiEsBalokProps) {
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
  const [sibuk, setSibuk] = useState(false);
  const sibukRef = useRef(false);
  // Peringatan menetap setelah isi rit berubah (per rit; hilang saat dialog dibuka ulang).
  const [uangJalanRit, setUangJalanRit] = useState<string | null>(null);
  // Urutan/gembok hasil sunting lokal, berlaku sampai data dimuat ulang.
  const [sunting, setSunting] = useState<{ dasar: unknown; k: KeadaanUrutan } | null>(null);

  // Dibuka ulang: muat ulang agar galat/data lama tidak tampil tanpa dimuat.
  const [bukaSebelum, setBukaSebelum] = useState(buka);
  if (buka !== bukaSebelum) {
    setBukaSebelum(buka);
    if (buka) {
      setPercobaan((n) => n + 1);
      setUangJalanRit(null);
      setSunting(null);
    }
  }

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

  const tulis = useCallback<Tulis>(
    async (jalankan, opsi) => {
      if (sibukRef.current) return false;
      sibukRef.current = true;
      setSibuk(true);
      try {
        const r = await jalankan().catch(
          (): ActionResult<never> => ({ success: false, error: "Gagal menyimpan — periksa koneksi lalu coba lagi." })
        );
        if (!r.success) {
          toast.error(r.error);
          // Versi mungkin sudah usang (mis. rit diubah di ERP): muat ulang agar bisa dicoba lagi.
          muatUlang();
          return false;
        }
        if (opsi?.sukses) toast.success(opsi.sukses);
        if (opsi?.uangJalan) setUangJalanRit(ritId);
        muatUlang();
        onBerubah();
        return true;
      } finally {
        sibukRef.current = false;
        setSibuk(false);
      }
    },
    [ritId, muatUlang, onBerubah]
  );

  const hitung = useMemo(() => {
    if (!data) return null;
    const m = masukanAnalisis({
      pesanan: data.rit.pesanan,
      pin: data.pin,
      jejak: data.jejak,
      perjalanan: data.perjalanan,
      pabrik: data.pabrik,
      rencana: data.rencana?.geometry ?? null,
    });
    return { m, analisis: m ? analisisJejak(m) : null };
  }, [data]);
  const analisis = hitung?.analisis ?? null;
  const maAnalisis = hitung?.m ?? null;

  // Laci kanan di atas peta: satu aktif (Kesimpulan atau Penjualan), tertutup awalnya.
  const [laci, setLaci] = useState<"kesimpulan" | "penjualan" | null>(null);
  // Penjualan dipasang sejak pertama dibuka agar data & filternya tidak hilang saat berganti laci.
  const [penjualanDibuka, setPenjualanDibuka] = useState(false);
  const [penandaJual, setPenandaJual] = useState<PenandaPenjualanEsBalok[]>([]);
  const bukaLaci = (l: "kesimpulan" | "penjualan") => {
    setLaci((s) => (s === l ? null : l));
    if (l === "penjualan") setPenjualanDibuka(true);
  };
  // Jam sekarang untuk penilaian (tidak ikut waktu muat); diperbarui tiap menit saat dialog terbuka.
  const [sekarang, setSekarang] = useState(() => Date.now());
  useEffect(() => {
    if (!buka) return;
    const t = setInterval(() => setSekarang(Date.now()), 60_000);
    return () => clearInterval(t);
  }, [buka]);
  const masukanKesimpulan = useMemo(
    () =>
      data && milikRit
        ? masukanKesimpulanEsBalok({
            rit: data.rit,
            perjalanan: data.perjalanan,
            analisis,
            masukanAnalisis: maAnalisis,
            rencana: data.rencana,
            sekarang: new Date(sekarang).toISOString(),
          })
        : null,
    [data, milikRit, analisis, maAnalisis, sekarang]
  );
  const jalurJual = useMemo(() => jalurPenjualanEsBalok(maAnalisis, data?.rencana?.geometry ?? null), [maAnalisis, data]);

  // Urutan tampil: sunting lokal bila masih berlaku, kalau tidak dari data.
  const keadaanUrutan = useMemo<KeadaanUrutan | null>(() => {
    if (!data) return null;
    return sunting?.dasar === milikRit ? sunting.k : keadaanDariPesanan(data.rit.pesanan);
  }, [data, milikRit, sunting]);
  const pesananTampil = useMemo(() => {
    if (!data || !keadaanUrutan) return [];
    const peta = new Map(data.rit.pesanan.map((p) => [p.id, p]));
    const urut = keadaanUrutan.ids.flatMap((id) => (peta.has(id) ? [peta.get(id)!] : []));
    return urut.length === peta.size ? urut : data.rit.pesanan;
  }, [data, keadaanUrutan]);

  const tujuanPeta = useMemo<TujuanPeta[]>(() => {
    if (!data) return [];
    return pesananTampil.flatMap((p, i) => {
      const t = p.agenId ? data.pin[p.agenId] : undefined;
      return t
        ? [{ id: p.id, nomor: i + 1, nama: p.agen, lat: t.lat, lng: t.lng, tiba: !!analisis?.kunjungan.has(Number(p.id)) }]
        : [];
    });
  }, [data, pesananTampil, analisis]);

  const onFokus = useCallback((f: FokusPeta) => setFokus((s) => ({ lat: f.lat, lng: f.lng, n: (s?.n ?? 0) + 1 })), []);

  const rit = data?.rit ?? null;
  const urutan = rit ? rit.urutanRit.indexOf(rit.id) + 1 : 0;
  const pill = keadaan ?? keadaanDariGps(data?.perjalanan ?? null);
  const posisiTruk =
    data?.posisi && data.perjalanan && data.perjalanan.kembali == null
      ? { lat: data.posisi.latitude, lng: data.posisi.longitude, heading: data.posisi.heading }
      : null;
  const bolehIsi = rit ? bolehUbahIsi(rit.selesaiMuat != null) : false;
  const jumlahBerpin = rit && data ? rit.pesanan.length - rit.pesanan.filter((p) => !p.agenId || !data.pin[p.agenId]).length : 0;
  const memuatUlang = memuat && !!data;
  const terkunciTulis = sibuk || memuatUlang;
  const simpanUrutan = (k: KeadaanUrutan) => {
    setSunting({ dasar: milikRit, k });
    void tulis(() => actions.simpanUrutanEsBalokAction(ritId, susunSimpan(k))).then((ok) => {
      if (!ok) setSunting(null);
    });
  };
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
              <SelesaiMuatKontrol
                rit={rit}
                sudahKeluarPabrik={data!.sudahKeluarPabrik}
                sibuk={terkunciTulis}
                tulis={tulis}
                tandai={() => actions.tandaiSelesaiMuatEsBalokAction(ritId)}
                batal={() => actions.batalSelesaiMuatEsBalokAction(ritId)}
              />
              {memuatUlang && (
                <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Loader2 className="size-3 animate-spin" />
                  memuat ulang…
                </span>
              )}
              {/* Slot aksi header: tombol Bagikan (Task 10) dan laci Kesimpulan/Penjualan (Task 9). */}
              <div data-slot="aksi-header" className="ml-auto flex items-center gap-1">
                <Button size="xs" variant={laci === "kesimpulan" ? "secondary" : "outline"} aria-pressed={laci === "kesimpulan"} onClick={() => bukaLaci("kesimpulan")}>
                  <ClipboardCheck /> Kesimpulan
                </Button>
                <Button size="xs" variant={laci === "penjualan" ? "secondary" : "outline"} aria-pressed={laci === "penjualan"} onClick={() => bukaLaci("penjualan")}>
                  <TrendingUp /> Penjualan
                </Button>
              </div>
              <CatatanRit
                key={`${rit.id}:${rit.catatan?.pada ?? ""}`}
                awal={rit.catatan?.teks ?? ""}
                sibuk={terkunciTulis}
                tulis={tulis}
                simpan={(teks) => actions.simpanCatatanRitEsBalokAction(ritId, teks)}
              />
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
                penanda={laci === "penjualan" ? penandaJual : []}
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
                {uangJalanRit === ritId && (
                  <p className="flex items-start gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="mt-px size-3.5 shrink-0" />
                    Periksa uang jalan rit ini di ERP desktop.
                  </p>
                )}
                <section className="flex flex-col gap-1.5">
                  <Judul>Kru</Judul>
                  <KruRit
                    key={`${rit.id}:${rit.versi}`}
                    rit={rit}
                    sopirPilihan={data.sopirPilihan}
                    sibuk={terkunciTulis}
                    tulis={tulis}
                    simpan={(d) => actions.ubahKruRitEsBalokAction(ritId, rit.versi, d)}
                  />
                </section>
                <section className="flex flex-col gap-1.5">
                  <Judul>{`Tujuan · ${rit.pesanan.length}`}</Judul>
                  <div className="flex flex-wrap items-center gap-1.5 px-1">
                    {bolehIsi && (
                      <TambahPesanan
                        rit={rit}
                        sibuk={terkunciTulis}
                        tulis={tulis}
                        muat={actions.muatPesananBelumTerjadwalEsBalokAction}
                        tambah={actions.tambahPesananEsBalokAction}
                      />
                    )}
                    <TombolOptimalkan
                      keadaan={keadaanUrutan!}
                      jumlahBerpin={jumlahBerpin}
                      terkunciOlehMuat={!bolehIsi}
                      sibuk={terkunciTulis}
                      tulis={tulis}
                      usulan={(kunciIds) => actions.usulanUrutanEsBalokAction(ritId, kunciIds)}
                      simpan={(u) => actions.simpanUrutanEsBalokAction(ritId, u)}
                      terapkan={(k) => setSunting(k ? { dasar: milikRit, k } : null)}
                    />
                  </div>
                  {!bolehIsi && (
                    <p className="px-1 text-[11px] text-muted-foreground">Selesai Muat: isi dan urutan rit terkunci.</p>
                  )}
                  {tanpaPin > 0 && rit.pesanan.length > 0 && (
                    <p className="px-1 text-[11px] text-muted-foreground">
                      {tanpaPin === rit.pesanan.length
                        ? "Belum ada pin lokasi mitra — rute rencana tidak dibuat, kunjungan tidak dinilai."
                        : `${tanpaPin} tujuan tanpa pin lokasi — tidak dinilai.`}
                    </p>
                  )}
                  <DaftarTujuanEsBalok
                    pesanan={pesananTampil}
                    pin={data.pin}
                    analisis={analisis}
                    onFokus={onFokus}
                    urutan={{
                      keadaan: keadaanUrutan!,
                      aktif: bolehIsi && !terkunciTulis,
                      onGeser: (ids) => simpanUrutan({ ...keadaanUrutan!, ids, sebelum: new Map() }),
                      onKunci: (id) => {
                        const kunci = new Set(keadaanUrutan!.kunci);
                        if (!kunci.delete(id)) kunci.add(id);
                        simpanUrutan({ ...keadaanUrutan!, kunci });
                      },
                    }}
                    aksi={(p) => (
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {bolehIsi && (
                          <MenuAksiPesanan
                            p={p}
                            rit={rit}
                            sibuk={terkunciTulis}
                            tulis={tulis}
                            keluarkan={actions.keluarkanPesananEsBalokAction}
                            pindah={actions.pindahPesananEsBalokAction}
                          />
                        )}
                        <TombolSamakanQty p={p} sibuk={terkunciTulis} tulis={tulis} samakan={(id, versi, alasan) => actions.samakanQtyPesananEsBalokAction(id, versi, alasan)} />
                      </div>
                    )}
                  />
                </section>
                <section className="flex flex-col gap-1.5">
                  <Judul>Log pergerakan</Judul>
                  <LogPergerakanEsBalok analisis={analisis} adaGps={data.posisi != null} onFokus={onFokus} />
                </section>
              </div>
            </div>
            {/* Laci kanan: meluncur di atas peta; yang tidak aktif disembunyikan (tetap terpasang). */}
            <div
              inert={laci === null}
              className={cn(
                "absolute inset-y-2 right-2 z-20 flex w-[min(380px,calc(100%-1rem))] flex-col overflow-hidden rounded-xl border bg-card/95 shadow-2xl backdrop-blur transition-transform duration-200",
                laci === null && "pointer-events-none translate-x-[calc(100%+1rem)]"
              )}
            >
              <div className="flex items-center justify-between border-b px-3 py-1.5">
                <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                  {laci === "penjualan" ? "Penjualan" : "Kesimpulan"}
                </span>
                <Button size="icon-xs" variant="ghost" aria-label="Tutup laci" onClick={() => setLaci(null)}>
                  <X />
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                <div hidden={laci !== "kesimpulan"}>
                  {masukanKesimpulan && (
                    <KesimpulanEsBalok
                      masukan={masukanKesimpulan}
                      ambang={data.ambang}
                      sibuk={terkunciTulis}
                      simpanAmbang={(a: AmbangKesimpulan) => tulis(() => actions.simpanAmbangEsBalokAction(a), { sukses: "Ambang disimpan" })}
                      onFokus={onFokus}
                    />
                  )}
                </div>
                <div hidden={laci !== "penjualan"}>
                  {penjualanDibuka && (
                    <PenjualanEsBalok
                      key={ritId}
                      aktif={laci === "penjualan"}
                      ritId={ritId}
                      tanggal={rit.tanggal}
                      jalur={jalurJual.jalur}
                      waktuJalur={jalurJual.waktu}
                      kapasitas={rit.kapasitas}
                      muatan={rit.pesanan.reduce((n, p) => n + p.setara, 0)}
                      ambang={data.ambang}
                      muat={actions.muatPenjualanEsBalokAction}
                      onFokus={onFokus}
                      onPenanda={setPenandaJual}
                    />
                  )}
                </div>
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
