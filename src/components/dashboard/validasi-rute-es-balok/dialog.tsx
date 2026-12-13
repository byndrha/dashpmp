"use client";

// Dialog Validasi Rute Es Balok (PMPutra/PMPersada/PMPakis): rute rencana vs
// jejak GPS satu rit, ringkasan, daftar tujuan, dan log pergerakan. Layar
// ≥ lg: peta jadi latar penuh + panel kiri melayang; layar sempit: bertumpuk.
// Semua data lewat `actions` milik PT (server action, sudah dijaga aksesnya).

import dynamic from "next/dynamic";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore, type Ref } from "react";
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
import { masukanAnalisis, teksBagikan } from "@/lib/validasi-rute-es-balok/susun";
import { shareImageBlob, shareTextBlock } from "@/lib/share-image";
import type { PenandaPenjualanEsBalok, TujuanPeta } from "./peta";
import { RingkasanRit } from "./ringkasan";
import { DaftarTujuanEsBalok } from "./daftar-tujuan";
import { LogPergerakanEsBalok, type FokusPeta } from "./log-pergerakan";
import { MenuAksiPesanan, TambahPesanan } from "./aksi-isi";
import { duaBingkai, MenuBagikan, siapkanPetaTangkap, tangkapAkar, tungguSampai, type ModeBagikan } from "./bagikan";
import { CatatanRit } from "./catatan";
import { KesimpulanEsBalok } from "./kesimpulan";
import { PenjualanEsBalok } from "./penjualan";
import { KruRit } from "./kru";
import { TombolSamakanQty } from "./samakan-qty";
import { SelesaiMuatKontrol } from "./selesai-muat";
import type { Tulis } from "./tulis";
import { keadaanDariPesanan, samaUrutanKunci, susunSimpan, TombolOptimalkan, type KeadaanUrutan } from "./urutan";
import { toastUrungkan } from "@/components/ui/toast-urungkan";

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

/** Dipakai "Bagikan Semua Rute" (Papan): satu dialog potret digilir per rit. */
export interface HandleDialogValidasiEsBalok {
  /** Tunggu data `ritId` termuat, lalu tangkap gambar ("seluruhnya" | "data"); null bila gagal/habis waktu. */
  tangkapUntukBatch(ritId: string, mode: "seluruhnya" | "data", batal?: () => boolean): Promise<Blob | null>;
  /** Tunggu data `ritId` termuat, lalu kembalikan teks Detail Rute. */
  teksUntukBatch(ritId: string, batal?: () => boolean): Promise<string | null>;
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
  // Paksa tata letak bertumpuk (potret) walau layar lebar — untuk tangkapan gambar massal.
  paksaTumpuk?: boolean;
  // Progres tangkapan massal + pembatalan; bilah tampil di dalam dialog (di luar gambar).
  progresBatch?: { n: number; total: number; onBatal: () => void };
  ref?: Ref<HandleDialogValidasiEsBalok>;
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

export function DialogValidasiEsBalok({ buka, onTutup, ritId, lanjutanDari, actions, onBerubah, keadaan, paksaTumpuk = false, progresBatch, ref }: DialogValidasiEsBalokProps) {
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
  // Sedang ditangkap jadi gambar: tata letak bertumpuk, kontrol/laci/tombol tulis disembunyikan.
  const [menangkap, setMenangkap] = useState<"seluruhnya" | "data" | null>(null);
  const [refit, setRefit] = useState(0);
  const akarRef = useRef<HTMLDivElement>(null);
  const tumpuk = paksaTumpuk || menangkap != null;
  const tumpukRef = useRef(false);
  useEffect(() => {
    tumpukRef.current = tumpuk;
  });
  const melayang = layarLebar && !tumpuk;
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
  // Kesiapan data untuk tangkapan massal dibaca lewat ref (selalu terbaru walau closure usang).
  const siapRef = useRef<{ ritId: string; siap: boolean; teks: string | null }>({ ritId: "", siap: false, teks: null });

  const tulis = useCallback<Tulis>(
    async (jalankan, opsi) => {
      if (sibukRef.current || tumpukRef.current) return false;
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
  const terkunciTulis = sibuk || memuatUlang || tumpuk;
  const simpanUrutan = (k: KeadaanUrutan): Promise<boolean> => {
    setSunting({ dasar: milikRit, k });
    return tulis(() => actions.simpanUrutanEsBalokAction(ritId, susunSimpan(k))).then((ok) => {
      if (!ok) setSunting(null);
      return ok;
    });
  };
  // Urungkan urutan: satu slot per rit. Perubahan urutan/gembok yang lebih baru
  // menutup toast lama; saat diklik, Urungkan hanya jalan bila urutan & gembok
  // sekarang masih sama dengan hasil perubahan yang dibuat toast itu.
  const urutanTerbaruRef = useRef<{ ritId: string; k: KeadaanUrutan | null; simpan: typeof simpanUrutan }>({
    ritId,
    k: keadaanUrutan,
    simpan: simpanUrutan,
  });
  useEffect(() => {
    urutanTerbaruRef.current = { ritId, k: keadaanUrutan, simpan: simpanUrutan };
  });
  const slotUrungkanRef = useRef(new Map<string, string | number>());
  const buangUrungkan = (rit: string) => {
    const id = slotUrungkanRef.current.get(rit);
    if (id == null) return;
    toast.dismiss(id);
    slotUrungkanRef.current.delete(rit);
  };
  const tawarkanUrungkan = (pesan: string, lama: KeadaanUrutan, setelah: KeadaanUrutan) => {
    const rit = ritId;
    buangUrungkan(rit);
    const id = toastUrungkan(pesan, async () => {
      if (slotUrungkanRef.current.get(rit) === id) slotUrungkanRef.current.delete(rit);
      const kini = urutanTerbaruRef.current;
      if (kini.ritId !== rit || !kini.k || !samaUrutanKunci(kini.k, setelah)) {
        toast.error("Urutan sudah berubah, tidak bisa diurungkan");
        return false;
      }
      if (sibukRef.current || tumpukRef.current) {
        toast.error("Gagal mengurungkan");
        return false;
      }
      return kini.simpan(lama);
    });
    slotUrungkanRef.current.set(rit, id);
  };
  const tanpaPin = rit ? rit.pesanan.filter((p) => !p.agenId || !data?.pin[p.agenId]).length : 0;

  const teksRit = useMemo(
    () => (data ? teksBagikan({ rit: data.rit, perjalanan: data.perjalanan, rencanaKm: data.rencana?.jarakKm ?? null }) : null),
    [data]
  );
  useEffect(() => {
    siapRef.current = { ritId, siap: !!data && !memuat, teks: teksRit };
  });

  // Tangkap dialog jadi PNG: pasang mode tangkap (tumpuk + sembunyikan kontrol), tunggu
  // tata letak, bingkai ulang peta di ukuran akhir, tunggu tile, baru render.
  async function tangkap(mode: "seluruhnya" | "data", batal?: () => boolean): Promise<Blob | null> {
    const akar = akarRef.current;
    if (!akar) return null;
    setMenangkap(mode);
    try {
      await duaBingkai();
      await new Promise((r) => setTimeout(r, 150));
      if (batal?.()) return null;
      if (mode === "seluruhnya") {
        setRefit((n) => n + 1);
        await siapkanPetaTangkap(akar, () => setRefit((n) => n + 1), batal);
        if (batal?.()) return null;
      }
      return await tangkapAkar(akar);
    } finally {
      setMenangkap(null);
    }
  }

  async function bagikan(mode: ModeBagikan) {
    if (!rit) return;
    try {
      if (mode === "detail") {
        if (teksRit) await shareTextBlock(teksRit, "Detail Rute");
        return;
      }
      const blob = await tangkap(mode);
      if (!blob) {
        toast.error("Gagal membuat gambar.");
        return;
      }
      await shareImageBlob(blob, `validasi-rute-${rit.nomor}.png`, mode === "data" ? "Data Rute" : "Validasi Rute");
    } catch {
      toast.error("Gagal membagikan.");
    }
  }

  // No deps (sengaja): metode harus memakai closure render terbaru; kesiapan data lewat siapRef.
  useImperativeHandle(ref, () => ({
    async tangkapUntukBatch(id, mode, batal) {
      if (!(await tungguSampai(() => siapRef.current.ritId === id && siapRef.current.siap, 10000, batal))) return null;
      return tangkap(mode, batal);
    },
    async teksUntukBatch(id, batal) {
      if (!(await tungguSampai(() => siapRef.current.ritId === id && siapRef.current.siap, 10000, batal))) return null;
      return siapRef.current.teks;
    },
  }));

  return (
    <Dialog open={buka} onOpenChange={(o) => !o && onTutup()}>
      <DialogContent
        className={cn(
          "flex max-w-none flex-col gap-0 p-0 sm:max-w-none",
          // Tangkapan/massal: potret selebar kartu dan setinggi isinya (tanpa gulir).
          tumpuk
            ? cn("h-auto max-h-none overflow-visible", menangkap === "data" ? "w-[600px] max-w-full sm:max-w-full" : "w-[480px] max-w-full sm:max-w-[480px]")
            : "h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] overflow-hidden"
        )}
      >
        {progresBatch && (
          <div className="flex items-center gap-2 border-b bg-muted px-4 py-2 text-xs">
            <Loader2 className="size-3.5 animate-spin" />
            <span className="tabular-nums">{`Menangkap rit ${progresBatch.n} / ${progresBatch.total}`}</span>
            <Button size="xs" variant="outline" className="ml-auto" onClick={progresBatch.onBatal}>
              Batal
            </Button>
          </div>
        )}
        <div ref={akarRef} className="flex min-h-0 flex-1 flex-col bg-popover">
        {/* Header */}
        <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2.5", tumpuk ? "pr-4" : "pr-12")}>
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
              {/* Slot aksi header: Bagikan dan laci Kesimpulan/Penjualan (dibuang dari gambar). */}
              <div data-slot="aksi-header" data-capture-hide="true" className={cn("ml-auto flex items-center gap-1", tumpuk && "hidden")}>
                <MenuBagikan onPilih={(m) => void bagikan(m)} sibuk={tumpuk} />
                <Button size="xs" variant={laci === "kesimpulan" ? "secondary" : "outline"} aria-pressed={laci === "kesimpulan"} onClick={() => bukaLaci("kesimpulan")}>
                  <ClipboardCheck /> Kesimpulan
                </Button>
                <Button size="xs" variant={laci === "penjualan" ? "secondary" : "outline"} aria-pressed={laci === "penjualan"} onClick={() => bukaLaci("penjualan")}>
                  <TrendingUp /> Penjualan
                </Button>
              </div>
              {/* Tanpa catatan, kolom isian tidak ikut gambar. */}
              <div className={cn("contents", tumpuk && !rit.catatan?.teks && "hidden")} data-capture-hide={rit.catatan?.teks ? undefined : "true"}>
                <CatatanRit
                  key={`${rit.id}:${rit.catatan?.pada ?? ""}`}
                  awal={rit.catatan?.teks ?? ""}
                  sibuk={terkunciTulis}
                  tulis={tulis}
                  simpan={(teks) => actions.simpanCatatanRitEsBalokAction(ritId, teks)}
                />
              </div>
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
          <div className={cn("relative flex min-h-0 flex-1 flex-col", melayang ? "overflow-hidden" : tumpuk ? "overflow-visible" : "overflow-y-auto")}>
            {menangkap !== "data" && (
            <div className={cn("shrink-0", melayang ? "absolute inset-0" : tumpuk ? "h-[300px]" : "h-[45dvh]")}>
              <PetaValidasiEsBalok
                pabrik={data.pabrik}
                tujuan={tujuanPeta}
                rencana={data.rencana?.geometry ?? null}
                jejak={data.jejak}
                analisis={analisis}
                posisiTruk={posisiTruk}
                fokus={fokus}
                penanda={laci === "penjualan" ? penandaJual : []}
                ruangKiri={melayang ? LEBAR_PANEL + 12 : 0}
                refit={refit}
                sembunyiKontrol={tumpuk}
              />
            </div>
            )}
            {/* Panel: bertumpuk di bawah peta; ≥ lg melayang di kiri (kaca buram). */}
            <div
              className={cn(
                "flex flex-col",
                melayang && "absolute top-3 bottom-3 left-3 z-10 overflow-hidden rounded-xl border bg-card/85 shadow-2xl backdrop-blur"
              )}
              style={melayang ? { width: LEBAR_PANEL } : undefined}
            >
              <div className="border-b p-3">
                <RingkasanRit rit={rit} perjalanan={data.perjalanan} rencanaKm={data.rencana?.jarakKm ?? null} sekarang={milikRit!.pada} />
              </div>
              <div className={cn("flex min-h-0 flex-1 flex-col gap-3 p-2", melayang && "overflow-y-auto")}>
                {uangJalanRit === ritId && (
                  <p className="flex items-start gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="mt-px size-3.5 shrink-0" />
                    Periksa uang jalan rit ini di ERP desktop.
                  </p>
                )}
                <section className={cn("flex flex-col gap-1.5", tumpuk && "hidden")} data-capture-hide="true">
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
                  <div className={cn("flex flex-wrap items-center gap-1.5 px-1", tumpuk && "hidden")} data-capture-hide="true">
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
                      tawarkanUrungkan={tawarkanUrungkan}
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
                      onGeser: (ids) => {
                        const lama = keadaanUrutan!;
                        const setelah: KeadaanUrutan = { ...lama, ids, sebelum: new Map() };
                        buangUrungkan(ritId);
                        void simpanUrutan(setelah).then((ok) => {
                          if (ok) tawarkanUrungkan("Urutan tujuan diubah", lama, setelah);
                        });
                      },
                      onKunci: (id) => {
                        buangUrungkan(ritId);
                        const kunci = new Set(keadaanUrutan!.kunci);
                        if (!kunci.delete(id)) kunci.add(id);
                        simpanUrutan({ ...keadaanUrutan!, kunci });
                      },
                    }}
                    aksi={(p) => (
                      <div className={cn("flex shrink-0 flex-col items-end gap-1", tumpuk && "hidden")} data-capture-hide="true">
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
              data-capture-hide="true"
              className={cn(
                "absolute inset-y-2 right-2 z-20 flex w-[min(380px,calc(100%-1rem))] flex-col overflow-hidden rounded-xl border bg-card/95 shadow-2xl backdrop-blur transition-transform duration-200",
                laci === null && "pointer-events-none translate-x-[calc(100%+1rem)]",
                tumpuk && "hidden"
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
        </div>
      </DialogContent>
    </Dialog>
  );
}
