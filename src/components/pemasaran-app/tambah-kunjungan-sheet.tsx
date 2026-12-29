"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import { Plus, X, Camera, RefreshCw, SwitchCamera, MapPin, Loader2, Search, LocateFixed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { TimeInput } from "@/components/ui/time-input";
import { cn } from "@/lib/utils";
import { WilayahSelect } from "@/components/dashboard/wilayah-select";
import { KecamatanSelect } from "@/components/dashboard/kecamatan-select";
import { KompetitorPicker } from "@/components/dashboard/mitra-form/kompetitor-picker";
import type { Kompetitor } from "@/lib/queries/kompetitor";
import { daftarPinMitra, pinTerdekat } from "@/lib/pin-mitra";
import { AKURASI_MAKS_M, RADIUS_TIBA_M, gpsCukupAkurat } from "@/lib/titik-mitra";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import type { RouteInfo } from "@/components/pemasaran-app/kunjungan-route-map";
import { useWatermarkCameraCapture } from "@/hooks/use-watermark-camera-capture";

// Leaflet/react-leaflet menyentuh `window` saat module dievaluasi -- pecah
// kalau dirender di server (SSR). Komponen lain yang sudah pakai Leaflet di
// codebase ini (mis. mitra-location-field.tsx) selalu memuatnya lewat
// next/dynamic + ssr:false; sheet ini sebelumnya meng-import langsung dan
// baru ketahuan pecah saat uji browser sungguhan (2026-09-23) -- tidak
// pernah terdeteksi lewat tsc/eslint karena itu murni error runtime SSR.
const MitraLocationMap = dynamic(
  () => import("@/components/dashboard/mitra-location-map").then((m) => m.MitraLocationMap),
  { ssr: false, loading: () => <Skeleton className="h-[260px] w-full rounded-lg" /> }
);
const KunjunganRouteMap = dynamic(
  () => import("@/components/pemasaran-app/kunjungan-route-map").then((m) => m.KunjunganRouteMap),
  { ssr: false, loading: () => <Skeleton className="h-[280px] w-full rounded-lg" /> }
);
import {
  getKunjunganMitraOptionsAction,
  setMitraLocationAction,
  confirmKunjunganAction,
  perbaruiTitikKunjunganAction,
  getHargaPesananMitraAction,
  getPriceLevelOptionsAction,
  getKompetitorOpsiAction,
  tambahKompetitorAction,
} from "@/app/mkesindo/pemasaran-app/actions";
import type { MitraRow, PriceLevelOption } from "@/lib/queries/mitra";
import { notifyKunjunganConfirmed } from "@/lib/kunjungan-refresh-bus";
import { subscribeBukaKunjungan } from "@/lib/pemasaran-sheet-bus";
import { formatRupiah } from "@/lib/format";
import { getBusinessDateISO, getWibTimeHHmm, resolveBusinessDateTimeWib, shiftDateISO } from "@/lib/business-date";
import {
  JENIS_KUNJUNGAN,
  PESANAN_MAKS_HARI_KE_DEPAN,
  SUB_JENIS_LAINNYA,
  type JenisKunjungan,
  type MetodeBayar,
  type SubJenisLainnya,
} from "@/lib/kunjungan-terstruktur";
import type { KantongVariant } from "@/lib/queries/sales-order";

const RADIUS_METERS = RADIUS_TIBA_M;

const LABEL_JENIS: Record<JenisKunjungan, string> = {
  PENAGIHAN: "Penagihan",
  PEMESANAN: "Pemesanan",
  LAINNYA: "Lainnya",
};
const LABEL_SUB_JENIS: Record<SubJenisLainnya, string> = {
  PEMBINAAN: "Pembinaan",
  ESKALASI: "Eskalasi",
};
// Calon mitra belum punya BusinessPartnerID; fotonya dikumpulkan di folder ini
// (route upload mewajibkan isian businessPartnerId).
const FOLDER_FOTO_MITRA_BARU = "mitra-baru";
const LABEL_METODE: Record<MetodeBayar, string> = { TUNAI: "Tunai", TRANSFER: "Transfer" };
const VARIAN: { key: KantongVariant; label: string }[] = [
  { key: "10kg", label: "10 KG" },
  { key: "5kg", label: "5 KG" },
];

type Harga = Record<KantongVariant, number | null>;
const HARGA_KOSONG: { untuk: string; data: Harga | null; gagal: boolean } = { untuk: "", data: null, gagal: false };

type PosisiGps = { lat: number; lng: number; akurasiM: number };

// Peta pratinjau titik GPS bersifat readOnly — onChange tidak pernah dipanggil.
function abaikanPerubahanPeta() {}

// Satu slot foto — kamera + preview + tombol ambil ulang, dipakai untuk
// semua slot (tampak depan, penagihan & bukti transfer).
// `facingMode` sekarang hanya nilai
// AWAL — kalau `allowToggle` true (khusus slot "Tampak Depan", per spec
// Bagian 4: "opsi toggle kamera depan/belakang (untuk selfie)"), slot ini
// punya state lokal sendiri dan menampilkan tombol flip; slot "Penagihan"
// tetap terkunci ke facingMode prop-nya (final review Finding 5).
function PhotoSlot({
  label,
  facingMode,
  allowToggle = false,
  file,
  onCapture,
}: {
  label: string;
  facingMode: "environment" | "user";
  allowToggle?: boolean;
  file: File | null;
  onCapture: (file: File) => void;
}) {
  const [active, setActive] = useState(false);
  const [currentFacingMode, setCurrentFacingMode] = useState(facingMode);
  const { videoRef, error, capturing, retry, handleCapture } = useWatermarkCameraCapture({
    label,
    active,
    facingMode: currentFacingMode,
    onCapture: (result) => {
      onCapture(result.file);
      setActive(false);
    },
  });
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);

  function toggleFacingMode() {
    setCurrentFacingMode((prev) => (prev === "user" ? "environment" : "user"));
  }

  const flipButton = allowToggle && (
    <Button
      type="button"
      size="icon"
      variant="secondary"
      className="absolute top-2 right-2 size-8"
      onClick={toggleFacingMode}
      title="Ganti kamera depan/belakang"
    >
      <SwitchCamera className="size-3.5" />
    </Button>
  );

  // aspect-square (bukan h-40/h-24 tetap) -- supaya kedua slot foto bisa
  // berdampingan 1:1 dalam grid 2 kolom, sesuai permintaan user 2026-09-23.
  if (file && previewUrl) {
    return (
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs">{label}</Label>
        <div className="relative aspect-square w-full">
          <img src={previewUrl} alt={label} className="size-full rounded-md object-cover" />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="absolute right-2 bottom-2 gap-1.5"
            onClick={() => setActive(true)}
          >
            <RefreshCw className="size-3.5" /> Ambil Ulang
          </Button>
        </div>
        {active && (
          <div className="relative aspect-square w-full overflow-hidden rounded-md bg-black">
            <video ref={videoRef} autoPlay playsInline muted className="size-full object-cover" />
            {flipButton}
            {error ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 p-2 text-center text-xs text-white">
                {error}
                <Button type="button" size="sm" onClick={retry}>Coba Lagi</Button>
              </div>
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={capturing}
                onClick={handleCapture}
                className="absolute bottom-2 left-1/2 -translate-x-1/2 gap-1.5"
              >
                <Camera className="size-3.5" /> {capturing ? "Memproses..." : "Ambil Foto"}
              </Button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Label className="text-xs">{label}</Label>
      {!active ? (
        // Button shadcn punya tinggi bawaan sendiri (mis. h-9) yang menimpa
        // aspect-square kalau ditaruh langsung di elemen Button -- dibungkus
        // div aspect-square dulu, Button diisi penuh lewat absolute inset-0,
        // pola sama seperti pratinjau foto/video di bawah.
        <div className="relative aspect-square w-full">
          <Button
            type="button"
            variant="outline"
            className="absolute inset-0"
            onClick={() => setActive(true)}
            title="Ambil Foto"
          >
            <Camera className="size-5 text-muted-foreground" />
          </Button>
        </div>
      ) : (
        <div className="relative aspect-square w-full overflow-hidden rounded-md bg-black">
          <video ref={videoRef} autoPlay playsInline muted className="size-full object-cover" />
          {flipButton}
          {error ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 p-2 text-center text-xs text-white">
              {error}
              <Button type="button" size="sm" onClick={retry}>Coba Lagi</Button>
            </div>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={capturing}
              onClick={handleCapture}
              className="absolute bottom-2 left-1/2 -translate-x-1/2 gap-1.5"
            >
              <Camera className="size-3.5" /> {capturing ? "Memproses..." : "Ambil Foto"}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

// Ganti "Pilih Mitra" (dropdown Select biasa) -- input ketik untuk cari +
// daftar hasil (Nama, Wilayah, Kecamatan), begitu dipilih berubah jadi
// kotak panel detail mitra dengan tombol "Ganti" untuk kembali cari.
// Sesuai permintaan user 2026-09-23.
function MitraSelector({
  mitraOptions,
  selectedMitra,
  onSelect,
  onChangeMitra,
  onMitraBaru,
  pending,
}: {
  mitraOptions: MitraRow[] | null;
  selectedMitra: MitraRow | null;
  onSelect: (id: string) => void;
  onChangeMitra: () => void;
  onMitraBaru?: () => void;
  pending?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = mitraOptions ?? [];
    if (!q) return list;
    return list.filter((m) => m.Name.toLowerCase().includes(q));
  }, [mitraOptions, query]);

  if (selectedMitra) {
    return (
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs">Mitra</Label>
        <div className="rounded-md border border-border p-3 text-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-medium">{selectedMitra.Name}</p>
              <p className="text-xs text-muted-foreground">
                {selectedMitra.Wilayah}
                {selectedMitra.Kecamatan ? ` · ${selectedMitra.Kecamatan}` : ""}
              </p>
              {selectedMitra.Alamat && <p className="mt-1 text-xs text-muted-foreground">{selectedMitra.Alamat}</p>}
            </div>
            <Button type="button" variant="ghost" size="sm" className="shrink-0" onClick={onChangeMitra}>
              Ganti
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="mitra-search" className="text-xs">
        Pilih Mitra
      </Label>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="mitra-search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            placeholder="Ketik nama mitra..."
            className="pl-8"
          />
        </div>
        {onMitraBaru && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onMitraBaru}
            disabled={pending}
            className="shrink-0"
          >
            <Plus className="size-4" />
          </Button>
        )}
      </div>
      {open && (
        <div className="max-h-56 overflow-y-auto rounded-md border border-border bg-card shadow-md">
          {mitraOptions == null ? (
            <p className="p-3 text-center text-xs text-muted-foreground">Memuat mitra...</p>
          ) : filtered.length === 0 ? (
            <p className="p-3 text-center text-xs text-muted-foreground">Tidak ada mitra ditemukan.</p>
          ) : (
            filtered.map((m) => (
              <button
                key={m.BusinessPartnerID}
                type="button"
                // onMouseDown (bukan onClick) supaya event ini terpicu SEBELUM
                // onBlur input menutup daftar -- kalau pakai onClick, blur
                // duluan menutup daftar dan klik kehilangan targetnya.
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelect(m.BusinessPartnerID);
                  setQuery("");
                  setOpen(false);
                }}
                className="flex w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-accent"
              >
                <span className="font-medium">{m.Name}</span>
                <span className="text-xs text-muted-foreground">
                  {m.Wilayah}
                  {m.Kecamatan ? ` · ${m.Kecamatan}` : ""}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function TambahKunjunganSheet() {
  const [open, setOpen] = useState(false);
  const [mitraOptions, setMitraOptions] = useState<MitraRow[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Mode calon mitra yang belum terdaftar — dikirim sebagai pengajuan mitra.
  const [modeMitraBaru, setModeMitraBaru] = useState(false);
  const [namaMitraBaru, setNamaMitraBaru] = useState("");
  const [noHPMitraBaru, setNoHPMitraBaru] = useState("");
  const [namaPJMitraBaru, setNamaPJMitraBaru] = useState("");
  const [nikMitraBaru, setNikMitraBaru] = useState("");
  const [fotoNIK, setFotoNIK] = useState<File | null>(null);
  const [wilayahBaru, setWilayahBaru] = useState("");
  const [regencyCodeBaru, setRegencyCodeBaru] = useState<string | null>(null);
  const [kecamatanBaru, setKecamatanBaru] = useState("");
  const [alamatBaru, setAlamatBaru] = useState("");
  const [priceLevelBaru, setPriceLevelBaru] = useState("");
  const [segmentasiBaru, setSegmentasiBaru] = useState("");
  const [kompetitorOpsiBaru, setKompetitorOpsiBaru] = useState<Kompetitor[]>([]);
  const [kompetitorIdsBaru, setKompetitorIdsBaru] = useState<number[]>([]);
  const [priceLevelOptions, setPriceLevelOptions] = useState<PriceLevelOption[]>([]);
  // Pin utama yang BERHASIL disimpan/diperbarui sesi ini (pasang titik via
  // GPS, atau pembetulan titik saat kunjungan) — belum refresh mitraOptions.
  const [savedPin, setSavedPin] = useState<{ lat: number; lng: number } | null>(null);
  // Lokasi pengiriman tambahan yang titiknya dibetulkan sesi ini, per ID.
  const [koreksiTambahan, setKoreksiTambahan] = useState<Record<number, { lat: number; lng: number }>>({});
  const [savingPin, setSavingPin] = useState(false);
  const [marketingPosition, setMarketingPosition] = useState<[number, number] | null>(null);
  const [marketingAkurasiM, setMarketingAkurasiM] = useState<number | null>(null);
  const [routeInfo, setRouteInfo] = useState<RouteInfo | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [fotoDepan, setFotoDepan] = useState<File | null>(null);
  const [fotoPenagihan, setFotoPenagihan] = useState<File | null>(null);
  const [jenisKunjungan, setJenisKunjungan] = useState<Set<JenisKunjungan>>(new Set());
  const [subJenisLainnya, setSubJenisLainnya] = useState<Set<SubJenisLainnya>>(new Set());
  // Penagihan
  const [hasilPenagihan, setHasilPenagihan] = useState<boolean | null>(null);
  const [jumlahBayar, setJumlahBayar] = useState("");
  const [metodeBayar, setMetodeBayar] = useState<MetodeBayar>("TUNAI");
  const [fotoBuktiTransfer, setFotoBuktiTransfer] = useState<File | null>(null);
  // Pemesanan
  const [variant, setVariant] = useState<KantongVariant>("10kg");
  const [qtyPesanan, setQtyPesanan] = useState("");
  const [tanggalKirim, setTanggalKirim] = useState(() => getBusinessDateISO());
  const [jamKirim, setJamKirim] = useState(() => getWibTimeHHmm());
  // Jam WIB saat mitra dipilih — acuan "jam sudah lewat" (render tetap murni).
  const [jamBuka, setJamBuka] = useState(() => getWibTimeHHmm());
  // Harga per mitra; `untuk` menandai mitra mana yang datanya sudah termuat.
  const [harga, setHarga] = useState(HARGA_KOSONG);
  const [catatan, setCatatan] = useState("");
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [koreksiOpen, setKoreksiOpen] = useState(false);
  const [savingKoreksi, setSavingKoreksi] = useState(false);
  const [pending, startTransition] = useTransition();
  // Pasang titik mitra yang belum punya titik: posisi GPS marketing saat ini
  // (single-shot getCurrentPosition, bukan watchPosition), peta hanya
  // pratinjau — tidak ada geser pin manual (fitur Akurasi Titik Mitra).
  const [gpsPin, setGpsPin] = useState<PosisiGps | null>(null);
  const [gpsPinError, setGpsPinError] = useState<string | null>(null);
  const [mencariGpsPin, setMencariGpsPin] = useState(false);
  const pinGeoRequestedRef = useRef(false);

  // Kosongkan semua state yang terikat pada mitra terpilih.
  function resetStateMitra() {
    setSavedPin(null);
    setKoreksiTambahan({});
    setMarketingPosition(null);
    setMarketingAkurasiM(null);
    setRouteInfo(null);
    setRouteError(null);
    setFotoDepan(null);
    setFotoPenagihan(null);
    setJenisKunjungan(new Set());
    setSubJenisLainnya(new Set());
    setHasilPenagihan(null);
    setJumlahBayar("");
    setMetodeBayar("TUNAI");
    setFotoBuktiTransfer(null);
    setVariant("10kg");
    setQtyPesanan("");
    // Dihitung ulang tiap ganti mitra: sheet ini tetap terpasang (keep-alive),
    // nilai awal useState bisa sudah basi.
    setTanggalKirim(getBusinessDateISO());
    const sekarang = getWibTimeHHmm();
    setJamKirim(sekarang);
    setJamBuka(sekarang);
    setHarga(HARGA_KOSONG);
    setCatatan("");
    setConfirmError(null);
    setKoreksiOpen(false);
    setGpsPin(null);
    setGpsPinError(null);
    setMencariGpsPin(false);
    pinGeoRequestedRef.current = false;
  }

  function resetState() {
    setSelectedId(null);
    setModeMitraBaru(false);
    setNamaMitraBaru("");
    setNoHPMitraBaru("");
    setNamaPJMitraBaru("");
    setNikMitraBaru("");
    setFotoNIK(null);
    setWilayahBaru("");
    setRegencyCodeBaru(null);
    setKecamatanBaru("");
    setAlamatBaru("");
    setPriceLevelBaru("");
    setSegmentasiBaru("");
    setKompetitorIdsBaru([]);
    resetStateMitra();
  }

  // Masuk/keluar mode Mitra Baru selalu mulai dari formulir kosong. Calon mitra
  // hanya bisa berjenis Lainnya (belum ada piutang maupun harga).
  function handleModeMitraBaru(aktif: boolean) {
    resetState();
    if (!aktif) return;
    setModeMitraBaru(true);
    setJenisKunjungan(new Set(["LAINNYA"]));
  }

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next && mitraOptions == null) {
      getKunjunganMitraOptionsAction().then((result) => {
        if (result.success) setMitraOptions(result.data);
      });
    }
    if (next && priceLevelOptions.length === 0) {
      getPriceLevelOptionsAction().then((result) => {
        if (result.success) setPriceLevelOptions(result.data);
      });
    }
    if (next && kompetitorOpsiBaru.length === 0) {
      getKompetitorOpsiAction().then((result) => {
        if (result.success) setKompetitorOpsiBaru(result.data);
      });
    }
    if (!next) resetState();
  }

  const selectedMitra = mitraOptions?.find((m) => m.BusinessPartnerID === selectedId) ?? null;
  // Semua pin mitra: pin utama (DashboardMitraLocation, atau savedPin bila
  // diperbarui sesi ini) + lokasi pengiriman tambahan aktif yang ber-pin
  // (dengan koreksiTambahan sesi ini). Check-in diterima di pin TERDEKAT
  // (spec §9.4); server menghitung ulang dengan aturan yang sama
  // (confirmKunjunganAction / perbaruiTitikKunjunganAction).
  const pins = useMemo(() => {
    if (!selectedMitra) return [];
    const utama = savedPin
      ? { latitude: savedPin.lat, longitude: savedPin.lng }
      : { latitude: selectedMitra.Latitude, longitude: selectedMitra.Longitude };
    return daftarPinMitra(
      utama,
      selectedMitra.LokasiTambahan.map((l) => {
        const koreksi = koreksiTambahan[l.LokasiPengirimanID];
        return {
          label: l.Label,
          latitude: koreksi ? koreksi.lat : l.latitude,
          longitude: koreksi ? koreksi.lng : l.longitude,
          lokasiPengirimanId: l.LokasiPengirimanID,
        };
      })
    );
  }, [selectedMitra, savedPin, koreksiTambahan]);
  // Pasang titik hanya bila mitra belum punya pin sama sekali (utama maupun tambahan).
  const needsPin = selectedMitra != null && pins.length === 0;
  const terdekat = marketingPosition ? pinTerdekat(pins, { lat: marketingPosition[0], lng: marketingPosition[1] }) : null;
  // Pin yang ditampilkan di peta rute: yang terdekat bila posisi marketing
  // sudah diketahui, selain itu pin pertama (utama bila ada).
  const pinTampil = terdekat?.pin ?? pins[0] ?? null;
  const mitraLat = pinTampil?.lat ?? null;
  const mitraLng = pinTampil?.lng ?? null;

  const distanceMeters = terdekat?.jarakMeter ?? null;
  const gpsPinAkurat = gpsPin != null && gpsCukupAkurat(gpsPin.akurasiM);
  // Calon mitra belum punya pin untuk dibandingkan: cukup GPS yang akurat.
  const withinRadius = modeMitraBaru ? gpsPinAkurat : distanceMeters != null && distanceMeters <= RADIUS_METERS;
  const marketingGpsAkurat = gpsCukupAkurat(marketingAkurasiM);
  const gpsTidakDidukung = typeof navigator !== "undefined" && !("geolocation" in navigator);

  function handleSelectMitra(id: string) {
    setSelectedId(id);
    resetStateMitra();
  }

  // Tombol "Ganti" di kotak panel Mitra-Selector -- sama seperti
  // handleSelectMitra tapi mengosongkan pilihan (kembali ke input cari).
  function handleChangeMitra() {
    setSelectedId(null);
    resetStateMitra();
  }

  function mintaPosisiPin() {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsPin({ lat: pos.coords.latitude, lng: pos.coords.longitude, akurasiM: pos.coords.accuracy });
        setGpsPinError(null);
        setMencariGpsPin(false);
      },
      () => {
        setGpsPinError("Gagal mengambil posisi GPS. Pastikan izin lokasi aktif, lalu coba lagi.");
        setMencariGpsPin(false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  }

  // Sekali per mitra terpilih yang butuh titik (atau sekali per mode Mitra
  // Baru): minta GPS marketing saat ini supaya akurasinya langsung tampil.
  // setState hanya di callback geolocation (asinkron).
  const butuhGps = needsPin || modeMitraBaru;
  useEffect(() => {
    if (!butuhGps || pinGeoRequestedRef.current) return;
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return;
    pinGeoRequestedRef.current = true;
    mintaPosisiPin();
  }, [butuhGps]);

  // Harga hanya dimuat bila bagian Pemesanan dibuka.
  const mitraButuhHarga = jenisKunjungan.has("PEMESANAN") ? selectedId : null;
  useEffect(() => {
    if (!mitraButuhHarga || harga.untuk === mitraButuhHarga) return;
    let batal = false;
    getHargaPesananMitraAction(mitraButuhHarga)
      .then((res) => {
        if (!batal) setHarga({ untuk: mitraButuhHarga, data: res.success ? res.data : null, gagal: !res.success });
      })
      .catch(() => {
        if (!batal) setHarga({ untuk: mitraButuhHarga, data: null, gagal: true });
      });
    return () => {
      batal = true;
    };
  }, [mitraButuhHarga, harga.untuk]);

  function toggleJenis(jenis: JenisKunjungan) {
    setJenisKunjungan((prev) => {
      const next = new Set(prev);
      if (!next.delete(jenis)) next.add(jenis);
      return next;
    });
    if (jenis === "LAINNYA" && jenisKunjungan.has(jenis)) setSubJenisLainnya(new Set());
  }

  function toggleSubJenis(subJenis: SubJenisLainnya) {
    setSubJenisLainnya((prev) => {
      const next = new Set(prev);
      if (!next.delete(subJenis)) next.add(subJenis);
      return next;
    });
  }

  function handleAmbilUlangGpsPin() {
    if (gpsTidakDidukung) return;
    setMencariGpsPin(true);
    setGpsPinError(null);
    mintaPosisiPin();
  }

  function handlePakaiPosisiSaya() {
    if (!gpsPin || !selectedMitra || !gpsCukupAkurat(gpsPin.akurasiM)) return;
    const posisi = gpsPin;
    setSavingPin(true);
    startTransition(async () => {
      const result = await setMitraLocationAction({
        businessPartnerId: selectedMitra.BusinessPartnerID,
        latitude: posisi.lat,
        longitude: posisi.lng,
        alamat: selectedMitra.Alamat,
        akurasiM: posisi.akurasiM,
      });
      setSavingPin(false);
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      // savedPin diset SETELAH sukses tersimpan di server — ini yang bikin
      // needsPin jadi false dan mitraLat/Lng ikut pin ini, tanpa perlu
      // refetch getKunjunganMitraOptionsAction.
      setSavedPin({ lat: posisi.lat, lng: posisi.lng });
      toast.success("Titik mitra diajukan, menunggu persetujuan.");
    });
  }

  // Kunjungan di luar radius → marketing mengonfirmasi posisinya sekarang
  // lokasi mitra yang benar; pin TERDEKAT dipindah ke posisi ini (server
  // memvalidasi ulang kepemilikan, akurasi & memilih pin terdekat sendiri).
  function handlePerbaruiTitik() {
    if (!selectedMitra || !marketingPosition || !terdekat || marketingAkurasiM == null) return;
    if (!gpsCukupAkurat(marketingAkurasiM)) return;
    const [lat, lng] = marketingPosition;
    const akurasiM = marketingAkurasiM;
    const pinLama = terdekat.pin;
    setSavingKoreksi(true);
    startTransition(async () => {
      const result = await perbaruiTitikKunjunganAction({
        businessPartnerId: selectedMitra.BusinessPartnerID,
        latitude: lat,
        longitude: lng,
        akurasiM,
      });
      setSavingKoreksi(false);
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      if (pinLama.lokasiPengirimanId == null) {
        setSavedPin({ lat, lng });
      } else {
        const id = pinLama.lokasiPengirimanId;
        setKoreksiTambahan((prev) => ({ ...prev, [id]: { lat, lng } }));
      }
      setRouteInfo(null);
      setRouteError(null);
      setKoreksiOpen(false);
      toast.success("Perubahan titik diajukan, menunggu persetujuan. Silakan lanjutkan kunjungan.");
    });
  }

  function handleKoreksiOpenChange(next: boolean) {
    if (savingKoreksi) return;
    setKoreksiOpen(next);
  }

  function handleLocateMarketing(lat: number, lng: number, akurasiM: number) {
    setMarketingPosition([lat, lng]);
    setMarketingAkurasiM(akurasiM);
    setRouteInfo(null);
    setRouteError(null);
  }

  function handleGenerateRute() {
    if (!marketingPosition || mitraLat == null || mitraLng == null) return;
    setRouteLoading(true);
    setRouteError(null);
    fetch(
      `/api/mkesindo/routing/kunjungan?originLat=${marketingPosition[0]}&originLng=${marketingPosition[1]}&destLat=${mitraLat}&destLng=${mitraLng}`
    )
      .then((r) => r.json())
      .then((data) => {
        if (data.error) {
          setRouteError(data.error);
          return;
        }
        setRouteInfo({ distanceKm: data.distanceKm, durationMinutes: data.durationMinutes });
      })
      .catch(() => setRouteError("Gagal menghitung rute"))
      .finally(() => setRouteLoading(false));
  }

  async function uploadPhoto(file: File, slot: "depan" | "penagihan" | "bukti-transfer" | "nik"): Promise<string> {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("businessPartnerId", modeMitraBaru ? FOLDER_FOTO_MITRA_BARU : selectedMitra!.BusinessPartnerID);
    formData.append("slot", slot);
    const res = await fetch("/api/mkesindo/upload/marketing-kunjungan", { method: "POST", body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Gagal mengunggah foto");
    return data.path as string;
  }

  const adaPenagihan = jenisKunjungan.has("PENAGIHAN");
  const adaPemesanan = jenisKunjungan.has("PEMESANAN");
  const adaLainnya = jenisKunjungan.has("LAINNYA");

  const jumlahAngka = Number(jumlahBayar);
  const jumlahValid = Number.isFinite(jumlahAngka) && jumlahAngka > 0 && jumlahAngka <= 1e12;
  const penagihanValid = hasilPenagihan === false || (hasilPenagihan === true && jumlahValid && !!metodeBayar);

  const hariIni = getBusinessDateISO();
  const tanggalMaks = shiftDateISO(hariIni, PESANAN_MAKS_HARI_KE_DEPAN);
  const qtyAngka = Number(qtyPesanan);
  const qtyValid = Number.isInteger(qtyAngka) && qtyAngka > 0 && qtyAngka <= 100000;
  const hargaSatuan = harga.data?.[variant] ?? null;
  const memuatHarga = !modeMitraBaru && harga.untuk !== selectedId;
  const tanggalLewat = !!tanggalKirim && tanggalKirim < hariIni;
  const tanggalValid = !!tanggalKirim && !tanggalLewat && tanggalKirim <= tanggalMaks;
  const jamValid = /^\d{2}:\d{2}$/.test(jamKirim);
  // Sama dengan buat-pesanan-sheet: jam hari ini yang sudah lewat (toleransi
  // 15 menit) hanya diperingatkan, tidak ditolak.
  const jamLewat =
    tanggalKirim === hariIni &&
    jamValid &&
    resolveBusinessDateTimeWib(tanggalKirim, jamKirim).getTime() <
      resolveBusinessDateTimeWib(hariIni, jamBuka).getTime() - 15 * 60 * 1000;
  const pesananValid = qtyValid && tanggalValid && jamValid;

  const canConfirm =
    withinRadius &&
    (modeMitraBaru ? !!namaMitraBaru.trim() : !!selectedMitra) &&
    !!fotoDepan &&
    !!fotoPenagihan &&
    jenisKunjungan.size > 0 &&
    (!adaPenagihan || penagihanValid) &&
    (!adaPemesanan || pesananValid) &&
    (!adaLainnya || subJenisLainnya.size > 0);

  // Tutup sheet setelah kunjungan tersimpan di server.
  function selesaiKunjungan() {
    // Beritahu Beranda/Kinerja Marketing (mounted sebagai sibling di tab
    // shell, tetap hidup lewat pola keep-alive) supaya refetch data
    // mereka sendiri — lihat kunjungan-refresh-bus.ts (final review
    // Finding 2).
    notifyKunjunganConfirmed();
    handleOpenChange(false);
  }

  function handleConfirm() {
    // Calon mitra memakai GPS single-shot; mitra terdaftar memakai posisi di peta rute.
    const posisi: [number, number] | null = modeMitraBaru ? (gpsPin ? [gpsPin.lat, gpsPin.lng] : null) : marketingPosition;
    if (!canConfirm || !posisi || !fotoDepan || !fotoPenagihan) return;
    setConfirmError(null);
    const berhasilMenagih = adaPenagihan && hasilPenagihan === true;
    const buktiTransfer = berhasilMenagih && metodeBayar === "TRANSFER" ? fotoBuktiTransfer : null;
    startTransition(async () => {
      try {
        const [fotoTampakDepanPath, fotoPenagihanPath, fotoBuktiTransferPath, fotoNIKPath] = await Promise.all([
          uploadPhoto(fotoDepan, "depan"),
          uploadPhoto(fotoPenagihan, "penagihan"),
          buktiTransfer ? uploadPhoto(buktiTransfer, "bukti-transfer") : undefined,
          modeMitraBaru && fotoNIK ? uploadPhoto(fotoNIK, "nik") : undefined,
        ]);
        // dateISO TIDAK dikirim lagi dari sini — dihitung server-side di
        // confirmKunjunganAction lewat getBusinessDateISO() (WIB-aware),
        // bukan dari jam device client (final review Finding 3).
        const result = await confirmKunjunganAction({
          businessPartnerId: modeMitraBaru ? "" : selectedMitra!.BusinessPartnerID,
          mitraBaru: modeMitraBaru
            ? {
                nama: namaMitraBaru.trim(),
                noHP: noHPMitraBaru.trim() || undefined,
                namaPJ: namaPJMitraBaru.trim() || undefined,
                nik: nikMitraBaru.trim() || undefined,
                fotoNIKPath,
                wilayah: wilayahBaru.trim() || undefined,
                kecamatan: kecamatanBaru.trim() || undefined,
                alamat: alamatBaru.trim() || undefined,
                priceLevel: priceLevelBaru ? Number(priceLevelBaru) : undefined,
                segmentasi: segmentasiBaru || undefined,
                kompetitorIds: kompetitorIdsBaru.length > 0 ? kompetitorIdsBaru : undefined,
              }
            : undefined,
          jenisKunjungan: JENIS_KUNJUNGAN.filter((j) => jenisKunjungan.has(j)),
          subJenisLainnya: adaLainnya ? [...subJenisLainnya] : undefined,
          hasilPenagihan: adaPenagihan ? (hasilPenagihan ?? undefined) : undefined,
          jumlahBayar: berhasilMenagih ? jumlahAngka : undefined,
          metodeBayar: berhasilMenagih ? metodeBayar : undefined,
          fotoBuktiTransferPath,
          pemesanan: adaPemesanan ? { variant, qtyKantong: qtyAngka, tanggalKirim, jamKirim } : undefined,
          catatan: catatan.trim() || undefined,
          fotoTampakDepanPath,
          fotoPenagihanPath,
          latitude: posisi[0],
          longitude: posisi[1],
        });
        if (!result.success) {
          // Sukses sebagian: kunjungan sudah tersimpan, hanya pesanannya gagal.
          if (result.error.startsWith("Kunjungan tersimpan")) {
            toast.warning(result.error, { duration: 10000 });
            selesaiKunjungan();
            return;
          }
          setConfirmError(result.error);
          return;
        }
        toast.success(
          modeMitraBaru
            ? adaPemesanan
              ? "Pengajuan mitra baru + pesanan terkirim, menunggu persetujuan admin."
              : "Pengajuan mitra baru terkirim, menunggu persetujuan admin."
            : adaPemesanan
              ? "Kunjungan dikonfirmasi dan pesanan dibuat."
              : "Kunjungan berhasil dikonfirmasi."
        );
        selesaiKunjungan();
      } catch (err) {
        setConfirmError(err instanceof Error ? err.message : "Gagal mengonfirmasi kunjungan");
      }
    });
  }

  useEffect(() => {
    return subscribeBukaKunjungan(() => handleOpenChange(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      {open && (
        // fixed (bukan absolute) inset-0 -- supaya sheet ini menutupi
        // navbar atas (header shell) DAN navbar bawah (bottom nav), bukan
        // cuma area tengah antara keduanya. z-50 di atas header shell
        // (z-20) dan tombol trigger (z-30). Sesuai permintaan user 2026-09-23.
        <div className="fixed inset-0 z-50 flex flex-col bg-background">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 className="font-display text-base font-semibold">Kunjungan</h2>
            <button type="button" onClick={() => handleOpenChange(false)}>
              <X className="size-5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4">
            <div className="flex flex-col gap-4">
              {modeMitraBaru ? (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium">Mitra Baru</p>
                    <Button type="button" variant="ghost" size="sm" onClick={() => handleModeMitraBaru(false)} disabled={pending}>
                      Kembali ke daftar mitra
                    </Button>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="mitra-baru-nama" className="text-xs">
                      Nama calon mitra
                    </Label>
                    <Input
                      id="mitra-baru-nama"
                      value={namaMitraBaru}
                      onChange={(e) => setNamaMitraBaru(e.target.value)}
                      maxLength={128}
                      placeholder="Nama mitra / toko"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="mitra-baru-hp" className="text-xs">
                      No. HP (opsional)
                    </Label>
                    <Input
                      id="mitra-baru-hp"
                      type="tel"
                      inputMode="tel"
                      value={noHPMitraBaru}
                      onChange={(e) => setNoHPMitraBaru(e.target.value)}
                      maxLength={50}
                      placeholder="08..."
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2 flex flex-col gap-2">
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="mitra-baru-pj" className="text-xs">
                          Nama PJ (opsional)
                        </Label>
                        <Input
                          id="mitra-baru-pj"
                          value={namaPJMitraBaru}
                          onChange={(e) => setNamaPJMitraBaru(e.target.value)}
                          maxLength={200}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="mitra-baru-nik" className="text-xs">
                          No. NIK (opsional)
                        </Label>
                        <Input
                          id="mitra-baru-nik"
                          inputMode="numeric"
                          value={nikMitraBaru}
                          onChange={(e) => setNikMitraBaru(e.target.value)}
                          maxLength={20}
                        />
                      </div>
                    </div>
                    <div className="flex flex-col">
                      <PhotoSlot label="Foto KTP" facingMode="environment" file={fotoNIK} onCapture={setFotoNIK} />
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <MitraSelector
                    mitraOptions={mitraOptions}
                    selectedMitra={selectedMitra}
                    onSelect={handleSelectMitra}
                    onChangeMitra={handleChangeMitra}
                    onMitraBaru={() => handleModeMitraBaru(true)}
                    pending={pending}
                  />
                </>
              )}

              {butuhGps && (
                <div className="flex flex-col gap-2">
                  <p className="flex items-center gap-1.5 text-xs text-warning">
                    <MapPin className="size-3.5 shrink-0" />{" "}
                    {modeMitraBaru
                      ? "Berdiri di lokasi calon mitra. Posisi GPS Anda disimpan sebagai titiknya."
                      : "Mitra ini belum punya titik tersimpan. Berdiri di lokasi mitra, lalu pakai posisi GPS Anda."}
                  </p>
                  {gpsPin ? (
                    // key per posisi: peta dipasang ulang supaya terpusat di posisi GPS terbaru.
                    <MitraLocationMap
                      key={`${gpsPin.lat},${gpsPin.lng}`}
                      latitude={gpsPin.lat}
                      longitude={gpsPin.lng}
                      onChange={abaikanPerubahanPeta}
                      recenterKey={0}
                      readOnly
                    />
                  ) : (
                    <div className="flex h-[260px] w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                      {gpsTidakDidukung ? (
                        "Perangkat ini tidak mendukung GPS."
                      ) : gpsPinError ? (
                        <span className="text-destructive">{gpsPinError}</span>
                      ) : (
                        <>
                          <Loader2 className="size-4 animate-spin" /> Mencari posisi GPS...
                        </>
                      )}
                    </div>
                  )}
                  {gpsPin && (
                    <p className={cn("text-xs", gpsPinAkurat ? "text-muted-foreground" : "text-destructive")}>
                      Akurasi GPS ±{Math.round(gpsPin.akurasiM)} m
                      {gpsPinAkurat
                        ? ""
                        : ` — terlalu lebar (maks ±${AKURASI_MAKS_M} m). Pindah ke tempat terbuka lalu ambil ulang GPS.`}
                    </p>
                  )}
                  <div className={cn("grid gap-2", !modeMitraBaru && "grid-cols-2")}>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleAmbilUlangGpsPin}
                      disabled={gpsTidakDidukung || mencariGpsPin || savingPin || pending}
                      className="gap-1.5"
                    >
                      <RefreshCw className={cn("size-3.5", mencariGpsPin && "animate-spin")} /> Ambil ulang GPS
                    </Button>
                    {!modeMitraBaru && (
                      <Button
                        type="button"
                        onClick={handlePakaiPosisiSaya}
                        disabled={!gpsPinAkurat || mencariGpsPin || savingPin || pending}
                        className="gap-1.5"
                      >
                        {savingPin ? <Loader2 className="size-3.5 animate-spin" /> : <LocateFixed className="size-3.5" />}
                        {savingPin ? "Menyimpan..." : "Pakai posisi saya"}
                      </Button>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground">Peta hanya pratinjau — titik diambil dari GPS, tidak bisa digeser manual.</p>
                </div>
              )}

              {modeMitraBaru && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex flex-col gap-1.5">
                      <Label className="text-xs">Kab/Kota</Label>
                      <WilayahSelect
                        value={wilayahBaru}
                        onChange={(name, code) => {
                          if (name !== wilayahBaru) setKecamatanBaru("");
                          setWilayahBaru(name);
                          setRegencyCodeBaru(code);
                        }}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label className="text-xs">Kecamatan</Label>
                      <KecamatanSelect
                        regencyCode={regencyCodeBaru}
                        value={kecamatanBaru}
                        onChange={setKecamatanBaru}
                      />
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="mitra-baru-alamat" className="text-xs">
                      Alamat (opsional)
                    </Label>
                    <Input
                      id="mitra-baru-alamat"
                      value={alamatBaru}
                      onChange={(e) => setAlamatBaru(e.target.value)}
                      maxLength={500}
                      placeholder="Jl. ..."
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex flex-col gap-1.5">
                      <Label className="text-xs">Permintaan Harga</Label>
                      <Select value={priceLevelBaru} onValueChange={(v) => setPriceLevelBaru(v ?? "")}>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="Pilih harga">
                            {(v: string) => {
                              const p = priceLevelOptions.find((pl) => String(pl.Level) === v);
                              return p ? formatRupiah(p.Price) : "Pilih harga";
                            }}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {priceLevelOptions.map((p) => (
                            <SelectItem key={p.Level} value={String(p.Level)}>
                              {formatRupiah(p.Price)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label className="text-xs">Segmentasi</Label>
                      <Select value={segmentasiBaru} onValueChange={(v) => setSegmentasiBaru(v ?? "")}>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="Segmentasi" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Outlet">Outlet</SelectItem>
                          <SelectItem value="Agen">Agen</SelectItem>
                          <SelectItem value="RPA">RPA</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label className="text-xs">Kompetitor</Label>
                    <KompetitorPicker
                      bisnis="es_kristal"
                      opsi={kompetitorOpsiBaru}
                      onOpsiChange={setKompetitorOpsiBaru}
                      value={kompetitorIdsBaru}
                      onChange={setKompetitorIdsBaru}
                      onTambah={tambahKompetitorAction}
                    />
                  </div>
                </>
              )}

              {selectedMitra && !needsPin && mitraLat != null && mitraLng != null && (
                <>
                  <KunjunganRouteMap
                    mitraLat={mitraLat}
                    mitraLng={mitraLng}
                    marketingPosition={marketingPosition}
                    onLocate={handleLocateMarketing}
                    onGenerateRute={handleGenerateRute}
                    routeInfo={routeInfo}
                    routeLoading={routeLoading}
                    routeError={routeError}
                  />

                  {marketingPosition && distanceMeters != null && (
                    <p className={cn("text-center text-sm font-medium", withinRadius ? "text-primary" : "text-destructive")}>
                      Jarak ke mitra{pins.length > 1 && terdekat ? ` (${terdekat.pin.label})` : ""}: {Math.round(distanceMeters)}m{" "}
                      {withinRadius ? "— dalam radius, silakan lanjutkan" : `— di luar radius ${RADIUS_METERS}m`}
                    </p>
                  )}

                  {marketingPosition && distanceMeters != null && !withinRadius && (
                    <div className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning/10 p-3">
                      <p className="text-xs">
                        Kunjungan hanya bisa dikonfirmasi dalam radius {RADIUS_METERS}m. Bila Anda sekarang berada di lokasi mitra yang
                        benar, titik mitra di sistem mungkin salah — perbarui titiknya ke posisi Anda.
                      </p>
                      {marketingAkurasiM != null && (
                        <p className={cn("text-[11px]", marketingGpsAkurat ? "text-muted-foreground" : "text-destructive")}>
                          Akurasi GPS ±{Math.round(marketingAkurasiM)} m
                          {marketingGpsAkurat ? "" : ` — terlalu lebar (maks ±${AKURASI_MAKS_M} m), tekan tombol lokasi di peta untuk ambil ulang.`}
                        </p>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setKoreksiOpen(true)}
                        disabled={pending || !marketingGpsAkurat}
                        className="gap-1.5"
                      >
                        <MapPin className="size-3.5" /> Perbarui titik ke posisi saya
                      </Button>
                    </div>
                  )}
                </>
              )}

              {withinRadius && (
                <div className="flex flex-col gap-4 border-t pt-4">
                  {/* Grid 2 kolom + aspect-square di PhotoSlot -- kedua
                      foto berdampingan 1:1, label dipersingkat sesuai
                      permintaan user 2026-09-23. */}
                  <div className="grid grid-cols-2 gap-3">
                    <PhotoSlot label="Foto Lokasi" facingMode="user" allowToggle file={fotoDepan} onCapture={setFotoDepan} />
                    <PhotoSlot label="Foto Hasil" facingMode="environment" file={fotoPenagihan} onCapture={setFotoPenagihan} />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <Label className="text-xs">Jenis Kunjungan</Label>
                    <div className="grid grid-cols-3 gap-2">
                      {(modeMitraBaru ? JENIS_KUNJUNGAN.filter((j) => j !== "PENAGIHAN") : JENIS_KUNJUNGAN).map((jenis) => (
                        <Button
                          key={jenis}
                          type="button"
                          size="sm"
                          variant={jenisKunjungan.has(jenis) ? "default" : "outline"}
                          onClick={() => toggleJenis(jenis)}
                          aria-pressed={jenisKunjungan.has(jenis)}
                        >
                          {LABEL_JENIS[jenis]}
                        </Button>
                      ))}
                    </div>
                  </div>

                  {adaLainnya && (
                    <div className="flex flex-col gap-3 rounded-md border border-border p-3">
                      <p className="text-sm font-medium">Lainnya</p>
                      <div className="grid grid-cols-2 gap-2">
                        {SUB_JENIS_LAINNYA.map((subJenis) => (
                          <Button
                            key={subJenis}
                            type="button"
                            variant={subJenisLainnya.has(subJenis) ? "default" : "outline"}
                            onClick={() => toggleSubJenis(subJenis)}
                            aria-pressed={subJenisLainnya.has(subJenis)}
                          >
                            {LABEL_SUB_JENIS[subJenis]}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}

                  {adaPenagihan && (
                    <div className="flex flex-col gap-3 rounded-md border border-border p-3">
                      <p className="text-sm font-medium">Penagihan</p>
                      <div className="flex flex-col gap-1.5">
                        <Label className="text-xs">Berhasil menagih?</Label>
                        <div className="grid grid-cols-2 gap-2">
                          {[true, false].map((ya) => (
                            <Button
                              key={String(ya)}
                              type="button"
                              variant={hasilPenagihan === ya ? "default" : "outline"}
                              onClick={() => setHasilPenagihan(ya)}
                              aria-pressed={hasilPenagihan === ya}
                            >
                              {ya ? "Ya" : "Tidak"}
                            </Button>
                          ))}
                        </div>
                      </div>

                      {hasilPenagihan && (
                        <>
                          <div className="flex flex-col gap-1.5">
                            <Label htmlFor="kunjungan-jumlah-bayar" className="text-xs">
                              Jumlah bayar (Rp)
                            </Label>
                            <Input
                              id="kunjungan-jumlah-bayar"
                              type="number"
                              inputMode="numeric"
                              min={1}
                              value={jumlahBayar}
                              onChange={(e) => setJumlahBayar(e.target.value)}
                              placeholder="0"
                            />
                            {jumlahValid && <p className="text-xs text-muted-foreground">{formatRupiah(jumlahAngka)}</p>}
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            {(["TUNAI", "TRANSFER"] as const).map((metode) => (
                              <Button
                                key={metode}
                                type="button"
                                variant={metodeBayar === metode ? "default" : "outline"}
                                onClick={() => setMetodeBayar(metode)}
                                aria-pressed={metodeBayar === metode}
                              >
                                {LABEL_METODE[metode]}
                              </Button>
                            ))}
                          </div>
                          {metodeBayar === "TRANSFER" && (
                            <div className="grid grid-cols-2 gap-3">
                              <PhotoSlot
                                label="Bukti Transfer"
                                facingMode="environment"
                                file={fotoBuktiTransfer}
                                onCapture={setFotoBuktiTransfer}
                              />
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {adaPemesanan && (
                    <div className="flex flex-col gap-3 rounded-md border border-border p-3">
                      <p className="text-sm font-medium">Pemesanan</p>
                      <div className="flex flex-col gap-1.5">
                        <Label className="text-xs">Varian kantong</Label>
                        <div className="grid grid-cols-2 gap-2">
                          {VARIAN.map((v) => (
                            <Button
                              key={v.key}
                              type="button"
                              variant={variant === v.key ? "default" : "outline"}
                              onClick={() => setVariant(v.key)}
                              aria-pressed={variant === v.key}
                            >
                              {v.label}
                            </Button>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="kunjungan-qty" className="text-xs">
                          Jumlah (kantong)
                        </Label>
                        <Input
                          id="kunjungan-qty"
                          type="number"
                          inputMode="numeric"
                          min={1}
                          step={1}
                          value={qtyPesanan}
                          onChange={(e) => setQtyPesanan(e.target.value)}
                          placeholder="0"
                        />
                        <p className="text-xs text-muted-foreground">
                          {modeMitraBaru ? (
                            "Harga ditentukan saat pengajuan disetujui."
                          ) : memuatHarga ? (
                            "Memuat harga…"
                          ) : hargaSatuan != null ? (
                            <>
                              Harga {formatRupiah(hargaSatuan)}/kantong
                              {qtyValid && <> · Total {formatRupiah(hargaSatuan * qtyAngka)}</>}
                            </>
                          ) : harga.gagal ? (
                            "Harga tidak dapat dimuat."
                          ) : (
                            "Harga varian ini untuk mitra belum diatur — hubungi admin."
                          )}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1.5">
                          <Label htmlFor="kunjungan-tanggal" className="text-xs">
                            Tanggal operasional
                          </Label>
                          <Input
                            id="kunjungan-tanggal"
                            type="date"
                            min={hariIni}
                            max={tanggalMaks}
                            value={tanggalKirim}
                            onChange={(e) => setTanggalKirim(e.target.value)}
                          />
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <Label htmlFor="kunjungan-jam" className="text-xs">
                            Jam kirim
                          </Label>
                          <TimeInput id="kunjungan-jam" value={jamKirim} onChange={setJamKirim} />
                        </div>
                      </div>

                      <p className="rounded-md bg-warning/10 px-3 py-2 text-xs text-warning">
                        Jam 14.00 ke atas = tanggal penjualan berikutnya (tutup hari 14.00 WIB). Pastikan tanggal yang
                        dipilih sudah benar.
                      </p>
                      {jamLewat && (
                        <p className="rounded-md bg-warning/10 px-3 py-2 text-xs text-warning">
                          Jam {jamKirim.replace(":", ".")} hari ini sudah lewat. Pesanan tetap bisa dikirim (dianggap
                          secepatnya) — pastikan jamnya benar.
                        </p>
                      )}
                      {tanggalKirim && !tanggalValid && (
                        <p className="rounded-md bg-warning/10 px-3 py-2 text-xs text-warning">
                          {tanggalLewat
                            ? "Tanggal operasional sudah lewat — pilih hari ini atau sesudahnya."
                            : `Tanggal kirim paling jauh ${PESANAN_MAKS_HARI_KE_DEPAN} hari ke depan.`}
                        </p>
                      )}
                    </div>
                  )}

                  <Textarea
                    value={catatan}
                    onChange={(e) => setCatatan(e.target.value)}
                    rows={3}
                    maxLength={500}
                    placeholder="Catatan tambahan (opsional)"
                    aria-label="Catatan tambahan"
                    className="resize-none"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Footer di luar area scroll (bukan class `sticky`) -- flex child
              sesudah area overflow-y-auto di atas, sehingga selalu menempel
              di bawah tanpa ikut ter-scroll, sesuai permintaan user
              2026-09-23. */}
          {withinRadius && (
            <div className="flex flex-col gap-2 border-t bg-background p-4">
              {confirmError && <p className="text-xs text-destructive">{confirmError}</p>}
              <Button type="button" disabled={!canConfirm || pending} onClick={handleConfirm} className="w-full gap-1.5">
                {pending ? <Loader2 className="size-4 animate-spin" /> : null}
                {modeMitraBaru ? "Kirim Pengajuan" : "Konfirmasi Kunjungan"}
              </Button>
            </div>
          )}
        </div>
      )}

      <Dialog open={koreksiOpen} onOpenChange={handleKoreksiOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Perbarui titik mitra?</DialogTitle>
            <DialogDescription>
              {`Titik mitra di sistem berjarak ${Math.round(distanceMeters ?? 0)} m dari posisi Anda. Apakah posisi Anda sekarang lokasi mitra yang benar?`}
            </DialogDescription>
          </DialogHeader>
          {!marketingGpsAkurat && (
            <p className="text-xs text-destructive">
              Akurasi GPS Anda terlalu lebar (maks ±{AKURASI_MAKS_M} m). Ambil ulang posisi lewat tombol lokasi di peta.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" className="w-full" disabled={savingKoreksi} onClick={() => handleKoreksiOpenChange(false)}>
              Batal
            </Button>
            <Button className="w-full" disabled={savingKoreksi || pending || !marketingGpsAkurat} onClick={handlePerbaruiTitik}>
              {savingKoreksi ? "Menyimpan..." : "Ya, perbarui titik mitra"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
