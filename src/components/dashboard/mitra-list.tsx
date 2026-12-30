"use client";

import { konfirmasi } from "@/components/konfirmasi";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, Phone, MapPin, Package, Filter, Ban, RotateCcw, LayoutGrid, List, FileSpreadsheet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectLabel,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Card, CardContent } from "@/components/ui/card";
import { MitraIdentitasSection } from "@/components/dashboard/mitra-form/mitra-identitas-section";
import {
  AlamatBaris,
  LokasiPengirimanSection,
  type RenderWilayahKecamatan,
} from "@/components/dashboard/mitra-form/lokasi-pengiriman-section";
import { KompetitorPicker } from "@/components/dashboard/mitra-form/kompetitor-picker";
import { WilayahKecamatanField } from "@/components/dashboard/mitra-form/wilayah-kecamatan-field";
import type { BerkasIdentitasNilai } from "@/components/dashboard/mitra-form/berkas-identitas-field";
import type { MitraLocationPoint } from "@/components/dashboard/mitra-locations-map";
import { exportRowsToXlsx, type XlsxColumn } from "@/lib/export-xlsx";
import { formatRupiah } from "@/lib/format";
import { cn } from "@/lib/utils";
import { KepalaKolomUrut, urutanBerikutnya, urutkan, type Urutan } from "@/components/dashboard/kepala-kolom-urut";
import { PESAN_SIMPAN_SEBAGIAN, type LokasiTambahanInput, type MitraAlamatForm } from "@/lib/mitra-lokasi";
import { mitraKeAlamatForm } from "@/lib/mitra-form";
import type { MitraRow, TermOfPaymentOption, PriceLevelOption } from "@/lib/queries/mitra";
import type { Kompetitor } from "@/lib/queries/kompetitor";
import {
  deleteMitraAction,
  setMitraSuspendedAction,
  setMitraCadanganAction,
  setMitraPemilikAction,
  simpanMitraLengkapAction,
  jadikanLokasiUtamaAction,
  tambahKompetitorAction,
  getMitraFormKonteksAction,
  getMitraDetailAction,
  getRiwayatTitikAction,
  getStatusTitikMitraAction,
  hitungPengajuanMenungguAction,
} from "@/app/mkesindo/(dashboard)/mitra/actions";
import { ChipStatusTitik, RiwayatTitikMitra } from "@/components/riwayat-titik-mitra";
import { MitraPengajuanTitik } from "@/components/dashboard/mitra-pengajuan-titik";
import type { StatusTitik } from "@/lib/titik-mitra";
// Tipe diimpor langsung dari modulnya, bukan diekspor ulang lewat actions.ts:
// file "use server" yang mengekspor ulang tipe membuat seluruh modul action
// gagal dimuat saat runtime (ReferenceError MitraLengkapInput).
import type { MitraLengkapInput } from "@/lib/queries/mitra-lengkap";
import type { MarketingUserOption } from "@/lib/queries/marketing-wilayah";

// Leaflet menyentuh global browser saat impor — sama dengan mitra-locations-panel.tsx.
const MitraLocationsMap = dynamic(
  () => import("@/components/dashboard/mitra-locations-map").then((m) => m.MitraLocationsMap),
  { ssr: false, loading: () => <Skeleton className="h-[220px] w-full rounded-lg" /> }
);

const PEMILIK_NONE = "__none__";

// Shared by both the initial page load and every subsequent auto-load
// triggered by the scroll sentinel — see the IntersectionObserver effect
// in MitraList below.
const BATCH_SIZE = 12;

const MITRA_EXPORT_COLUMNS: XlsxColumn[] = [
  { header: "Nama Mitra", key: "nama", width: 28 },
  { header: "Tipe", key: "tipe", width: 12 },
  { header: "Wilayah", key: "wilayah", width: 16 },
  { header: "Kecamatan", key: "kecamatan", width: 16 },
  { header: "Marketing", key: "marketing", width: 16 },
  { header: "Kontak", key: "kontak", type: "text", width: 16 },
  { header: "Alamat", key: "alamat", width: 30 },
  { header: "Harga", key: "harga", type: "number", numFmt: "#,##0", width: 12 },
  { header: "Kapasitas", key: "kapasitas", type: "number", width: 10 },
  { header: "Kompetitor", key: "kompetitor", width: 20 },
  { header: "Latitude", key: "lat", type: "number", numFmt: "0.000000", width: 12 },
  { header: "Longitude", key: "lng", type: "number", numFmt: "0.000000", width: 12 },
  { header: "Status", key: "status", width: 12 },
  { header: "Tanggal Bergabung", key: "joinDate", type: "text", width: 14 },
];

// Per-browser only (not synced anywhere) — remembers grid vs baris across
// visits/reloads for this viewer. Confirmed with user 2026-09-24.
const VIEW_MODE_STORAGE_KEY = "mitra-view-mode";
type ViewMode = "grid" | "baris";

const CAPACITY_BUCKETS = [
  { value: "all", label: "Kapasitas" },
  { value: "unset", label: "Belum Diisi" },
  { value: "0-50", label: "1 - 50 /hari" },
  { value: "50-100", label: "51 - 100 /hari" },
  { value: "100-250", label: "101 - 250 /hari" },
  { value: "250-500", label: "251 - 500 /hari" },
  { value: "500-999999", label: "> 500 /hari" },
] as const;

function matchesCapacityBucket(capacity: number | null, bucket: string): boolean {
  if (bucket === "all") return true;
  if (bucket === "unset") return capacity == null;
  if (capacity == null) return false;
  const [min, max] = bucket.split("-").map(Number);
  return capacity > min && capacity <= max;
}

// Titik peta satu mitra: utama + lokasi tambahan yang punya koordinat.
export function titikLokasiMitra(nama: string, bpId: string, alamat: MitraAlamatForm): MitraLocationPoint[] {
  const utama = alamat.lokasiBerbeda ? alamat.lokasiUtama : alamat.alamatMitra;
  const hasil: MitraLocationPoint[] = [];
  if (utama.latitude != null && utama.longitude != null) {
    hasil.push({
      Key: `${bpId}:utama`,
      BusinessPartnerID: bpId,
      Name: nama,
      Label: "Utama",
      Wilayah: utama.wilayah,
      Latitude: utama.latitude,
      Longitude: utama.longitude,
    });
  }
  if (alamat.lokasiBerbeda) {
    alamat.lokasiTambahan.forEach((l, i) => {
      if (l.latitude == null || l.longitude == null) return;
      hasil.push({
        Key: `${bpId}:${l.lokasiPengirimanId ?? `baru-${i}`}`,
        BusinessPartnerID: bpId,
        Name: nama,
        Label: l.label?.trim() || `Lokasi ${i + 2}`,
        Wilayah: l.wilayah,
        Latitude: l.latitude,
        Longitude: l.longitude,
      });
    });
  }
  return hasil;
}

const renderWilayahKecamatan: RenderWilayahKecamatan = (p) => <WilayahKecamatanField {...p} />;

const BERKAS_KOSONG: BerkasIdentitasNilai = { ada: false, namaFile: null, mime: null };

// Form Tambah/Edit Mitra Es Kristal (spec §2). Diekspor agar MitraEditDialog
// (mitra-edit-dialog.tsx, Transaksi "Mitra DO") memakai form yang sama.
// Dialog ini memuat sendiri konteks yang tidak ada di MitraRow (identitas,
// kompetitor, hak akses) lewat getMitraFormKonteksAction saat dipasang —
// NIK tidak pernah lewat props halaman — lalu menyimpan lewat
// simpanMitraLengkapAction (+ setMitraPemilikAction bila berubah). Induk
// memasang komponen ini hanya selagi dialog terbuka (state selalu segar).
export function MitraFormDialog({
  open,
  onOpenChange,
  mitra,
  title,
  termOptions,
  priceLevels,
  onSelesai,
  canEditPemilik = false,
  pemilikOptions = { marketing: [], driver: [] },
  initialPemilik = null,
  statusTitik = null,
  canApprove = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // null = Tambah Mitra.
  mitra: MitraRow | null;
  title: string;
  termOptions: TermOfPaymentOption[];
  priceLevels: PriceLevelOption[];
  // Dipanggil setelah simpan selesai (induk menutup dialog / refresh).
  onSelesai: () => void;
  // Only ever true for an edit dialog on a session allowed to change it
  // (see MitraPage's canEditPemilik) — omitted for the create dialog and
  // for every other reuse of this component.
  canEditPemilik?: boolean;
  pemilikOptions?: { marketing: MarketingUserOption[]; driver: MarketingUserOption[] };
  initialPemilik?: string | null;
  // Status titik utama (dari daftar Mitra); null = belum dimuat / tidak ada.
  statusTitik?: StatusTitik | null;
  canApprove?: boolean;
}) {
  const bpId = mitra?.BusinessPartnerID ?? null;
  const [nama, setNama] = useState(mitra?.Name ?? "");
  const [penanggungJawab, setPenanggungJawab] = useState("");
  const [nik, setNik] = useState("");
  const [berkasNik, setBerkasNik] = useState<BerkasIdentitasNilai>(BERKAS_KOSONG);
  const [berkasSk, setBerkasSk] = useState<BerkasIdentitasNilai>(BERKAS_KOSONG);
  const [alamat, setAlamat] = useState<MitraAlamatForm>(() => mitraKeAlamatForm(mitra));
  // Naik setiap isian alamat diganti data server → baris alamat/lokasi
  // dipasang ulang (peta yang terbuka tertutup).
  const [versiAlamat, setVersiAlamat] = useState(0);
  const [gender, setGender] = useState(mitra?.Gender ?? "Male");
  const [pemilik, setPemilik] = useState(initialPemilik ?? PEMILIK_NONE);
  const [priceLevel, setPriceLevel] = useState(mitra?.PriceLevel != null ? String(mitra.PriceLevel) : "");
  const [termOfPaymentId, setTermOfPaymentId] = useState(mitra?.TermOfPaymentID ?? "");
  const [capacity, setCapacity] = useState(mitra?.Capacity != null ? String(mitra.Capacity) : "");
  const [marketingNama, setMarketingNama] = useState(mitra?.MarketingNama ?? null);
  const [kompetitorOpsi, setKompetitorOpsi] = useState<Kompetitor[]>([]);
  const [kompetitorIds, setKompetitorIds] = useState<number[]>([]);
  const [konteks, setKonteks] = useState<{ akses: { lihat: boolean; ubah: boolean }; perusahaanKode: string } | null>(null);
  const [galatKonteks, setGalatKonteks] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [sedangJadikan, startJadikan] = useTransition();
  // Mitra Cadangan (stok es gratis, mis. "Complimentary"): bukan tujuan
  // antar — tanpa titik lokasi. Diterapkan langsung saat dicentang.
  const [cadangan, setCadangan] = useState(mitra?.IsCadangan ?? false);
  const [sedangCadangan, startCadangan] = useTransition();

  // Muat identitas + kompetitor + hak akses + alamat/lokasi SEGAR saat
  // dialog dipasang. Isian identitas & alamat dikunci (dan Simpan nonaktif)
  // sampai selesai, supaya nilai kosong/basi tidak tersimpan menimpa data
  // lama (props `mitra` bisa sudah berjam-jam).
  useEffect(() => {
    let batal = false;
    getMitraFormKonteksAction(bpId, true).then((r) => {
      if (batal) return;
      if (!r.success) {
        setGalatKonteks(r.error);
        return;
      }
      const d = r.data;
      if (d.alamat) {
        setAlamat(d.alamat);
        setVersiAlamat((v) => v + 1);
      }
      setKonteks({ akses: d.akses, perusahaanKode: d.perusahaanKode });
      setKompetitorOpsi(d.kompetitorOpsi);
      setKompetitorIds(d.kompetitorDipilih);
      if (d.identitas) {
        setPenanggungJawab(d.identitas.namaPenanggungJawab ?? "");
        setNik(d.identitas.nik ?? "");
        setBerkasNik({ ada: d.identitas.punyaBerkasNik, namaFile: d.identitas.nikNamaFile, mime: d.identitas.nikMime });
        setBerkasSk({ ada: d.identitas.punyaBerkasSk, namaFile: d.identitas.skNamaFile, mime: d.identitas.skMime });
      }
    });
    return () => {
      batal = true;
    };
  }, [bpId]);

  const memuat = konteks === null;
  const akses = konteks?.akses ?? { lihat: false, ubah: false };

  function handleSubmit() {
    if (memuat) return;
    setError(null);
    const input: MitraLengkapInput = {
      ...alamat,
      mitra: {
        name: nama,
        gender,
        priceLevel: priceLevel ? Number(priceLevel) : null,
        termOfPaymentId: termOfPaymentId || null,
        capacity: capacity !== "" ? Number(capacity) : null,
      },
      namaPenanggungJawab: penanggungJawab.trim() || null,
      kompetitorIds,
      // NIK hanya dikirim bila boleh mengubah (server juga membuangnya).
      ...(akses.ubah ? { nik: nik.trim() || null } : {}),
    };
    startTransition(async () => {
      const r = await simpanMitraLengkapAction(bpId, input);
      if (!r.success) {
        if (!bpId && r.error === PESAN_SIMPAN_SEBAGIAN) {
          // Mitra baru SUDAH dibuat — tutup form agar "simpan ulang" tidak
          // membuat mitra ganda; lanjutkan lewat Edit.
          toast.warning("Mitra baru tersimpan, tetapi identitas/kompetitor gagal disimpan. Buka Edit mitra ini lalu simpan ulang.");
          onSelesai();
          return;
        }
        setError(r.error);
        return;
      }
      // Only sent when this session can actually edit it (canEditPemilik) —
      // for anyone else the field never rendered, and re-sending null here
      // would silently WIPE an existing override.
      if (bpId && canEditPemilik) {
        const pemilikAkunId = pemilik === PEMILIK_NONE ? null : pemilik;
        if (pemilikAkunId !== (initialPemilik ?? null)) {
          const p = await setMitraPemilikAction(bpId, pemilikAkunId);
          if (!p.success) {
            setError(p.error);
            return;
          }
        }
      }
      onSelesai();
    });
  }

  async function handleJadikanUtama(l: LokasiTambahanInput) {
    if (!bpId || l.lokasiPengirimanId == null) return;
    const lokasiId = l.lokasiPengirimanId;
    const wilayahLama = alamat.lokasiUtama.wilayah?.trim() || null;
    const wilayahBaru = l.wilayah?.trim() || null;
    const beda = (wilayahLama ?? "").toLowerCase() !== (wilayahBaru ?? "").toLowerCase();
    const namaLokasi = l.label?.trim() || "lokasi ini";
    const pesan =
      `Jadikan ${namaLokasi} sebagai Lokasi Utama? Lokasi Utama saat ini akan menjadi lokasi tambahan.\n` +
      `Daftar lokasi di form ini akan dimuat ulang dari data tersimpan (perubahan lokasi yang belum disimpan hilang).` +
      (beda
        ? `\n\nPERINGATAN: Wilayah utama berubah dari "${wilayahLama ?? "-"}" ke "${wilayahBaru ?? "-"}". ` +
          `Marketing penanggung jawab dan laporan per wilayah untuk mitra ini ikut pindah.`
        : "");
    if (!(await konfirmasi(pesan))) return;
    setError(null);
    startJadikan(async () => {
      const r = await jadikanLokasiUtamaAction(bpId, lokasiId);
      if (!r.success) {
        setError(r.error);
        return;
      }
      const d = await getMitraDetailAction(bpId);
      if (d.success && d.data) {
        const segar = mitraKeAlamatForm(d.data);
        // Alamat mitra (Identitas) tidak disentuh Jadikan Utama — pertahankan isian.
        setAlamat((prev) => ({ ...segar, alamatMitra: prev.alamatMitra }));
        setVersiAlamat((v) => v + 1);
        setMarketingNama(d.data.MarketingNama);
      }
      if ((r.data.wilayahLama ?? "") !== (r.data.wilayahBaru ?? "")) {
        toast.warning(
          `Lokasi utama diganti. Wilayah pindah dari ${r.data.wilayahLama ?? "-"} ke ${r.data.wilayahBaru ?? "-"} — marketing penanggung jawab & laporan wilayah ikut pindah.`
        );
      } else {
        toast.success("Lokasi utama diganti.");
      }
    });
  }

  async function handleCadangan(next: boolean) {
    if (!bpId) return;
    const ok = await konfirmasi(
      next
        ? "Tandai sebagai Stok Cadangan? Titik lokasi mitra ini akan DIHAPUS dan pesanannya tidak lagi menjadi titik drop di rute maupun Aplikasi Driver (DO/SI tetap dibuat)."
        : "Lepas tanda Stok Cadangan? Pesanan mitra ini kembali menjadi tujuan antar dan wajib punya titik lokasi. Pin lama dipulihkan bila tersimpan.",
      { judul: next ? "Tandai Stok Cadangan" : "Lepas Stok Cadangan", tombol: next ? "Tandai" : "Lepas", bahaya: next }
    );
    if (!ok) return;
    setError(null);
    startCadangan(async () => {
      const r = await setMitraCadanganAction(bpId, next);
      if (!r.success) {
        setError(r.error);
        return;
      }
      setCadangan(next);
      // Pin/lokasi berubah di server — muat ulang isian alamat supaya
      // "Simpan" berikutnya tidak menulis ulang pin lama.
      const d = await getMitraDetailAction(bpId);
      if (d.success && d.data) {
        const segar = mitraKeAlamatForm(d.data);
        // Teks alamat mitra (Identitas) yang sedang diisi dipertahankan; pin
        // (alamatMitra & lokasiUtama) serta lokasi tambahan ikut data server.
        setAlamat((prev) => ({
          ...segar,
          alamatMitra: {
            ...prev.alamatMitra,
            latitude: segar.alamatMitra.latitude,
            longitude: segar.alamatMitra.longitude,
            geoAlamat: segar.alamatMitra.geoAlamat,
          },
        }));
        setVersiAlamat((v) => v + 1);
      }
      toast.success(next ? "Ditandai Stok Cadangan — titik lokasi dihapus." : "Tanda Stok Cadangan dilepas.");
    });
  }

  const titikPeta = useMemo(
    () => (cadangan ? [] : titikLokasiMitra(nama || "Mitra", bpId ?? "baru", alamat)),
    [cadangan, nama, bpId, alamat]
  );
  // Peta dipasang ulang saat titik berubah agar tampilan menyesuaikan semua pin.
  const kunciPeta = titikPeta.map((t) => `${t.Key}@${t.Latitude},${t.Longitude}`).join("|");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Data mitra tersimpan langsung ke database perusahaan.</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit();
          }}
          className="grid grid-cols-2 gap-3 sm:grid-cols-4"
        >
          <h4 className="col-span-full text-sm font-medium">Identitas</h4>
          <MitraIdentitasSection
            nama={nama}
            onNamaChange={setNama}
            namaPenanggungJawab={penanggungJawab}
            onNamaPenanggungJawabChange={setPenanggungJawab}
            nik={nik}
            onNikChange={setNik}
            tanggalPendaftaran={mitra?.JoinDate ?? null}
            bolehLihat={akses.lihat}
            bolehUbah={akses.ubah}
            memuat={memuat}
            berkas={{
              kode: konteks?.perusahaanKode ?? "",
              sumber: "utama",
              partnerId: bpId,
              nik: berkasNik,
              sk: berkasSk,
              onBerubah: (jenis, v) => (jenis === "nik" ? setBerkasNik(v) : setBerkasSk(v)),
            }}
          />
          <AlamatBaris
            key={`alamat-${versiAlamat}`}
            value={alamat.alamatMitra}
            onChange={(fn) => setAlamat((a) => ({ ...a, alamatMitra: fn(a.alamatMitra) }))}
            renderWilayahKecamatan={renderWilayahKecamatan}
            tampilkanPin={!alamat.lokasiBerbeda && !cadangan}
            disabled={memuat}
          />

          <div className="flex flex-col gap-1.5">
            <Label className="sr-only">Segmentasi</Label>
            <Select value={gender} onValueChange={(v) => setGender(v ?? "Male")}>
              <SelectTrigger className="w-full">
                <SelectValue>{(v: string) => (v === "Female" ? "Outlet" : v === "Other" ? "RPA" : "Agen")}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Male">Agen</SelectItem>
                <SelectItem value="Female">Outlet</SelectItem>
                <SelectItem value="Other">RPA</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="sr-only">Marketing</Label>
            {canEditPemilik ? (
              <Select value={pemilik} onValueChange={(v) => setPemilik(v ?? PEMILIK_NONE)}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Marketing">
                    {(v: string) =>
                      v === PEMILIK_NONE
                        ? "Ikuti Wilayah"
                        : ([...pemilikOptions.marketing, ...pemilikOptions.driver].find((o) => o.UserID === v)?.Nama ?? "Marketing")
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={PEMILIK_NONE}>Ikuti Wilayah (tidak ditentukan)</SelectItem>
                  {pemilikOptions.marketing.length > 0 && (
                    <SelectGroup>
                      <SelectLabel>Marketing</SelectLabel>
                      {pemilikOptions.marketing.map((m) => (
                        <SelectItem key={m.UserID} value={m.UserID}>
                          {m.Nama}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                  {pemilikOptions.driver.length > 0 && (
                    <SelectGroup>
                      <SelectLabel>Driver</SelectLabel>
                      {pemilikOptions.driver.map((d) => (
                        <SelectItem key={d.UserID} value={d.UserID}>
                          {d.Nama}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                </SelectContent>
              </Select>
            ) : (
              <Input
                value={mitra ? (marketingNama ?? "Marketing belum ditentukan") : "Marketing mengikuti Wilayah"}
                disabled
                readOnly
                title="Marketing penanggung jawab mengikuti Wilayah/Kecamatan lokasi utama"
              />
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="sr-only">Harga</Label>
            <Select value={priceLevel} onValueChange={(v) => setPriceLevel(v ?? "")}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Harga">
                  {(v: string) => {
                    const p = priceLevels.find((pl) => String(pl.Level) === v);
                    return p ? `Harga ${formatRupiah(p.Price)}` : "Harga";
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {priceLevels.map((p) => (
                  <SelectItem key={p.Level} value={String(p.Level)}>
                    Harga {formatRupiah(p.Price)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="sr-only">Tenggat Bayar</Label>
            <Select value={termOfPaymentId} onValueChange={(v) => setTermOfPaymentId(v ?? "")}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Tenggat Bayar">
                  {(v: string) => termOptions.find((t) => t.TermOfPaymentID === v)?.TermOfPaymentName ?? "Tenggat Bayar"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {termOptions.map((t) => (
                  <SelectItem key={t.TermOfPaymentID} value={t.TermOfPaymentID}>
                    {t.TermOfPaymentName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {bpId && (
            <label
              className={cn(
                "col-span-full flex cursor-pointer items-center gap-2.5 rounded-lg border p-3 text-sm",
                cadangan ? "border-sky-400/50 bg-sky-500/5" : "border-border"
              )}
            >
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-sky-600"
                checked={cadangan}
                disabled={memuat || sedangCadangan}
                onChange={(e) => handleCadangan(e.target.checked)}
              />
              <span className="font-medium">Stok Cadangan</span>
            </label>
          )}

          {!cadangan && (
            <LokasiPengirimanSection
              key={`lokasi-${versiAlamat}`}
              value={alamat}
              onChange={setAlamat}
              renderWilayahKecamatan={renderWilayahKecamatan}
              onJadikanUtama={bpId ? handleJadikanUtama : undefined}
              sedangJadikanUtama={sedangJadikan}
              disabled={memuat}
            />
          )}

          <div className="col-span-2 flex flex-col gap-1 sm:col-span-3">
            <Label className="text-xs text-muted-foreground">Daftar Kompetitor</Label>
            <KompetitorPicker
              bisnis="es_kristal"
              opsi={kompetitorOpsi}
              onOpsiChange={setKompetitorOpsi}
              value={kompetitorIds}
              onChange={setKompetitorIds}
              onTambah={tambahKompetitorAction}
              disabled={memuat}
            />
            {mitra?.Kompetitor && kompetitorIds.length === 0 && (
              <p className="text-[11px] text-muted-foreground">Catatan lama: {mitra.Kompetitor}</p>
            )}
          </div>
          <div className="col-span-2 flex flex-col gap-1 sm:col-span-1">
            <Label htmlFor="mitra-capacity" className="text-xs text-muted-foreground">
              Kapasitas Harian
            </Label>
            <Input
              id="mitra-capacity"
              type="number"
              placeholder="Kapasitas Harian"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            />
          </div>

          {titikPeta.length > 0 && (
            <div className="col-span-full overflow-hidden rounded-lg ring-1 ring-foreground/10">
              <MitraLocationsMap key={kunciPeta} points={titikPeta} growthRows={[]} ringkas />
            </div>
          )}

          {bpId && (
            <div className="col-span-full flex flex-col gap-2 rounded-lg border p-3">
              {statusTitik && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  Status titik utama: <ChipStatusTitik status={statusTitik} />
                </div>
              )}
              <MitraPengajuanTitik
                businessPartnerId={bpId}
                canApprove={canApprove}
                onBerubah={async () => {
                  const d = await getMitraDetailAction(bpId);
                  if (d.success && d.data) {
                    const segar = mitraKeAlamatForm(d.data);
                    setAlamat((prev) => ({
                      ...segar,
                      alamatMitra: {
                        ...prev.alamatMitra,
                        latitude: segar.alamatMitra.latitude,
                        longitude: segar.alamatMitra.longitude,
                        geoAlamat: segar.alamatMitra.geoAlamat,
                      },
                    }));
                    setVersiAlamat((v) => v + 1);
                  }
                }}
              />
              <RiwayatTitikMitra businessPartnerId={bpId} muat={getRiwayatTitikAction} />
            </div>
          )}

          {(error || galatKonteks) && <p className="col-span-full text-xs text-destructive">{error ?? galatKonteks}</p>}
          <DialogFooter className="col-span-full">
            <Button type="submit" disabled={pending || memuat || sedangJadikan || sedangCadangan} className="ml-auto">
              {pending ? "Menyimpan..." : memuat ? "Memuat..." : "Simpan"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const PARTNER_TYPES = ["Agen", "Outlet", "RPA", "TakeAway", "Lainnya"] as const;
const WILAYAH_UNKNOWN = "__unknown__";
const PIN_OPTIONS = [
  { value: "all", label: "Pin" },
  { value: "yes", label: "Sudah Pin" },
  { value: "no", label: "Belum Pin" },
] as const;
const STATUS_OPTIONS = [
  { value: "all", label: "Status" },
  { value: "active", label: "Aktif" },
  { value: "suspended", label: "Nonaktif" },
] as const;

// Mode "baris" — tabel berkolom sejajar (bukan deretan teks yang meloncat
// lebarnya per baris). Di kontainer lebar (@5xl) tiap atribut punya kolom
// tetap + kepala kolom; di kontainer sempit tiap mitra jadi baris ringkas
// dua tingkat (nama + lencana, lalu kontak/lokasi/harga/kapasitas).
const KOLOM_BARIS =
  "@5xl/dashboard-main:grid @5xl/dashboard-main:grid-cols-[minmax(0,2.3fr)_minmax(0,1.15fr)_minmax(0,1.5fr)_minmax(0,1fr)_6.5rem_5.5rem_7.5rem_6.5rem] @5xl/dashboard-main:items-center @5xl/dashboard-main:gap-x-4";

type KolomUrutMitra = "nama" | "kontak" | "wilayah" | "marketing" | "harga" | "tenggat" | "kapasitas";

function nilaiUrutMitra(m: MitraRow, kolom: KolomUrutMitra, priceByLevel: Map<number, number>) {
  switch (kolom) {
    case "nama":
      return m.Name;
    case "kontak":
      return m.Kontak;
    case "wilayah":
      return [m.Wilayah, m.Kecamatan].filter(Boolean).join(" ");
    case "marketing":
      return m.MarketingNama;
    case "harga":
      return m.PriceLevel != null ? (priceByLevel.get(m.PriceLevel) ?? null) : null;
    case "tenggat":
      return m.TermOfPaymentDays;
    case "kapasitas":
      return m.Capacity;
  }
}

function inisial(nama: string): string {
  const kata = nama.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (kata.length === 0) return "?";
  return (kata[0][0] + (kata[1]?.[0] ?? "")).toUpperCase();
}

const WARNA_TIPE: Record<string, string> = {
  Agen: "bg-primary/12 text-primary",
  Outlet: "bg-chart-2/15 text-chart-2",
};

function DaftarMitraBaris({
  rows,
  statusTitik,
  pengajuanMenunggu,
  priceByLevel,
  onEdit,
  onToggleSuspend,
  onDelete,
  urut,
  onUrut,
}: {
  rows: MitraRow[];
  statusTitik: Record<string, StatusTitik>;
  pengajuanMenunggu: Record<string, number>;
  priceByLevel: Map<number, number>;
  urut: Urutan<KolomUrutMitra> | null;
  onUrut: (kolom: KolomUrutMitra) => void;
  onEdit: (m: MitraRow) => void;
  onToggleSuspend: (m: MitraRow) => void;
  onDelete: (m: MitraRow) => void;
}) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <div
        className={`${KOLOM_BARIS} ${cn(
          "hidden border-b bg-muted/40 px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
        )}`}
      >
        <KepalaKolomUrut label="Mitra" kolom="nama" urut={urut} onUrut={onUrut} />
        <KepalaKolomUrut label="Kontak" kolom="kontak" urut={urut} onUrut={onUrut} />
        <KepalaKolomUrut label="Wilayah" kolom="wilayah" urut={urut} onUrut={onUrut} />
        <KepalaKolomUrut label="Marketing" kolom="marketing" urut={urut} onUrut={onUrut} />
        <KepalaKolomUrut label="Harga" kolom="harga" urut={urut} onUrut={onUrut} kanan />
        <KepalaKolomUrut label="Tenggat" kolom="tenggat" urut={urut} onUrut={onUrut} />
        <KepalaKolomUrut label="Kapasitas" kolom="kapasitas" urut={urut} onUrut={onUrut} kanan />
        <span className="sr-only">Aksi</span>
      </div>
      <ul className="divide-y">
        {rows.map((m) => {
          const harga =
            m.PriceLevel != null && priceByLevel.has(m.PriceLevel) ? formatRupiah(priceByLevel.get(m.PriceLevel)!) : null;
          const lokasi = [m.Wilayah, m.Kecamatan].filter(Boolean).join(" · ");
          return (
            <li
              key={m.BusinessPartnerID}
              className={`${KOLOM_BARIS} ${cn(
                "flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2.5 text-sm transition-colors hover:bg-muted/40",
                m.IsSuspended && "bg-muted/30"
              )}`}
            >
              {/* Mitra: avatar inisial + nama + lencana */}
              <div className="flex min-w-0 flex-1 basis-full items-center gap-3 @5xl/dashboard-main:basis-auto">
                <span
                  aria-hidden
                  className={cn(
                    "flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                    m.IsSuspended
                      ? "bg-muted text-muted-foreground"
                      : (WARNA_TIPE[m.PartnerType] ?? "bg-secondary text-secondary-foreground")
                  )}
                >
                  {inisial(m.Name ?? "")}
                </span>
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => onEdit(m)}
                    className={cn(
                      "block max-w-full truncate rounded-sm text-left font-medium hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      m.IsSuspended && "text-muted-foreground"
                    )}
                    title={`Ubah ${m.Name}`}
                  >
                    {m.Name}
                  </button>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1">
                    <Badge variant="outline" className="h-[18px] px-1.5 text-[10px]">
                      {m.PartnerType}
                    </Badge>
                    {m.LokasiTambahan.length > 0 && (
                      <Badge variant="outline" className="h-[18px] px-1.5 text-[10px]" title="Jumlah lokasi pengiriman">
                        {m.LokasiTambahan.length + 1} lokasi
                      </Badge>
                    )}
                    {statusTitik[m.BusinessPartnerID] && <ChipStatusTitik status={statusTitik[m.BusinessPartnerID]} />}
                    {pengajuanMenunggu[m.BusinessPartnerID] > 0 && (
                      <Badge variant="outline" className="h-[18px] px-1.5 text-[10px] border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400" title="Pengajuan titik menunggu">
                        {pengajuanMenunggu[m.BusinessPartnerID]} titik
                      </Badge>
                    )}
                    {m.IsSuspended && (
                      <Badge variant="destructive" className="h-[18px] px-1.5 text-[10px]">
                        Nonaktif
                      </Badge>
                    )}
                    {/* Di layar sempit Marketing ikut lencana (kolomnya sendiri hanya di layar lebar). */}
                    <Badge
                      variant={m.MarketingNama ? "secondary" : "outline"}
                      className="h-[18px] px-1.5 text-[10px] @5xl/dashboard-main:hidden"
                    >
                      {m.MarketingNama ?? "Belum Ditentukan"}
                    </Badge>
                  </div>
                </div>
              </div>

              <span className="inline-flex min-w-0 items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
                <Phone className="size-3 shrink-0" />
                {m.Kontak ? (
                  <a href={`tel:${m.Kontak.replace(/[^\d+]/g, "")}`} className="truncate hover:text-foreground hover:underline">
                    {m.Kontak}
                  </a>
                ) : (
                  <span>—</span>
                )}
              </span>

              <span className="inline-flex min-w-0 items-start gap-1.5 text-xs" title={m.Alamat ?? undefined}>
                <MapPin className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
                <span className="min-w-0">
                  <span className={cn("block truncate", !lokasi && "text-muted-foreground")}>
                    {lokasi || "Wilayah belum diisi"}
                  </span>
                  {m.Alamat && (
                    <span className="hidden truncate text-[11px] text-muted-foreground @5xl/dashboard-main:block">
                      {m.Alamat}
                    </span>
                  )}
                </span>
              </span>

              <span className="hidden min-w-0 truncate text-xs @5xl/dashboard-main:block">
                {m.MarketingNama ?? <span className="text-muted-foreground">Belum ditentukan</span>}
              </span>

              <span className="text-xs tabular-nums @5xl/dashboard-main:text-right">
                <span className="text-muted-foreground @5xl/dashboard-main:hidden">Harga </span>
                {harga ?? <span className="text-muted-foreground">—</span>}
              </span>

              <span className="text-xs">
                <span className="text-muted-foreground @5xl/dashboard-main:hidden">Tenggat </span>
                {m.TermOfPaymentName ?? <span className="text-muted-foreground">—</span>}
              </span>

              <span className="inline-flex items-center gap-1 text-xs tabular-nums @5xl/dashboard-main:justify-end">
                <Package className="size-3 text-muted-foreground @5xl/dashboard-main:hidden" />
                {m.Capacity != null ? (
                  <>
                    <span className="font-medium">{m.Capacity.toLocaleString("id-ID")}</span>
                    <span className="text-muted-foreground">kantong/hari</span>
                  </>
                ) : (
                  <span className="text-muted-foreground">Kapasitas belum diisi</span>
                )}
              </span>

              <div className="ml-auto flex shrink-0 items-center justify-end gap-0.5 @5xl/dashboard-main:ml-0">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  title={m.IsSuspended ? "Aktifkan" : "Nonaktifkan"}
                  aria-label={m.IsSuspended ? `Aktifkan ${m.Name}` : `Nonaktifkan ${m.Name}`}
                  onClick={() => onToggleSuspend(m)}
                >
                  {m.IsSuspended ? <RotateCcw className="size-3.5" /> : <Ban className="size-3.5 text-muted-foreground" />}
                </Button>
                <Button variant="ghost" size="icon" className="size-7" title="Ubah" aria-label={`Ubah ${m.Name}`} onClick={() => onEdit(m)}>
                  <Pencil className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  title="Hapus"
                  aria-label={`Hapus ${m.Name}`}
                  onClick={() => onDelete(m)}
                >
                  <Trash2 className="size-3.5 text-destructive" />
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {rows.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">Tidak ada mitra ditemukan.</p>}
    </div>
  );
}

export function MitraList({
  mitra,
  termOptions,
  priceLevels,
  canEditPemilik = false,
  canApprove = false,
  pemilikOptions = { marketing: [], driver: [] },
  currentPemilikMap = {},
}: {
  mitra: MitraRow[];
  termOptions: TermOfPaymentOption[];
  priceLevels: PriceLevelOption[];
  canEditPemilik?: boolean;
  canApprove?: boolean;
  pemilikOptions?: { marketing: MarketingUserOption[]; driver: MarketingUserOption[] };
  currentPemilikMap?: Record<string, string>;
}) {
  const [search, setSearch] = useState("");
  const [tipe, setTipe] = useState("all");
  const [wilayah, setWilayah] = useState("all");
  const [kecamatan, setKecamatan] = useState("all");
  const [harga, setHarga] = useState("all");
  const [kapasitas, setKapasitas] = useState("all");
  const [pin, setPin] = useState("all");
  const [status, setStatus] = useState("all");
  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE);
  // Starts at "grid" for both SSR and the first client render (avoids a
  // hydration mismatch), then reads the stored preference once on mount —
  // deliberately NOT mirrored by a reactive write-effect (that races with
  // this same read-on-mount effect: the write-effect would fire during the
  // same mount commit with the stale "grid" closure and clobber whatever
  // was just read from storage). setViewModePersisted below is the only
  // place that writes, and only in response to an actual user click.
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  useEffect(() => {
    const stored = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    if (stored === "grid" || stored === "baris") setViewMode(stored);
  }, []);
  function setViewModePersisted(mode: ViewMode) {
    setViewMode(mode);
    localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  }
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<MitraRow | null>(null);
  const [, startTransition] = useTransition();
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  // Galat daftar (hapus/nonaktifkan) terpisah dari galat form — form
  // menyimpan galatnya sendiri di MitraFormDialog, jadi tidak pernah bocor
  // ke daftar atau ke dialog mitra lain.
  const [listError, setListError] = useState<string | null>(null);

  const priceByLevel = useMemo(() => new Map(priceLevels.map((p) => [p.Level, p.Price])), [priceLevels]);

  // Status titik dimuat sesudah daftar tampil (satu kueri agregat di server);
  // dimuat ulang tiap data halaman segar (props `mitra` baru setelah
  // revalidate, mis. sesudah titik diubah).
  const [statusTitik, setStatusTitik] = useState<Record<string, StatusTitik>>({});
  useEffect(() => {
    let batal = false;
    const ids = mitra.map((m) => m.BusinessPartnerID);
    if (ids.length === 0) return;
    getStatusTitikMitraAction(ids)
      .then((r) => {
        if (!batal && r.success) setStatusTitik(r.data);
      })
      .catch(() => {
        // Status titik hanya pelengkap — daftar tetap tampil tanpa chip.
      });
    return () => {
      batal = true;
    };
  }, [mitra]);

  // Jumlah pengajuan MENUNGGU per mitra — dimuat setelah daftar tampil.
  const [pengajuanMenunggu, setPengajuanMenunggu] = useState<Record<string, number>>({});
  useEffect(() => {
    let batal = false;
    const ids = mitra.map((m) => m.BusinessPartnerID);
    if (ids.length === 0) return;
    hitungPengajuanMenungguAction(ids)
      .then((r) => {
        if (!batal && r.success) setPengajuanMenunggu(r.data);
      })
      .catch(() => {});
    return () => { batal = true; };
  }, [mitra]);

  const wilayahOptions = useMemo(
    () => [...new Set(mitra.map((m) => m.Wilayah).filter((w): w is string => !!w))].sort(),
    [mitra]
  );
  const kecamatanOptions = useMemo(() => {
    const pool = wilayah === "all" ? mitra : mitra.filter((m) => m.Wilayah === wilayah);
    return [...new Set(pool.map((m) => m.Kecamatan).filter((k): k is string => !!k))].sort();
  }, [mitra, wilayah]);

  const filtered = useMemo(() => {
    return mitra.filter((m) => {
      if (search && !m.Name?.toLowerCase().includes(search.toLowerCase())) return false;
      if (tipe !== "all" && m.PartnerType !== tipe) return false;
      if (wilayah === WILAYAH_UNKNOWN) {
        if (m.Wilayah) return false;
      } else if (wilayah !== "all" && m.Wilayah !== wilayah) return false;
      if (kecamatan !== "all" && m.Kecamatan !== kecamatan) return false;
      if (harga !== "all" && String(m.PriceLevel ?? "") !== harga) return false;
      if (!matchesCapacityBucket(m.Capacity, kapasitas)) return false;
      const hasPin = m.Latitude != null && m.Longitude != null;
      if (pin === "yes" && !hasPin) return false;
      if (pin === "no" && hasPin) return false;
      if (status === "active" && m.IsSuspended) return false;
      if (status === "suspended" && !m.IsSuspended) return false;
      return true;
    });
  }, [mitra, search, tipe, wilayah, kecamatan, harga, kapasitas, pin, status]);

  // Urutan dari kepala kolom mode daftar; berlaku juga di mode grid.
  const [urut, setUrut] = useState<Urutan<KolomUrutMitra> | null>(null);
  const filterKey = `${search}|${tipe}|${wilayah}|${kecamatan}|${harga}|${kapasitas}|${pin}|${status}|${urut?.kolom ?? ""}:${urut?.arah ?? ""}`;
  const [prevFilterKey, setPrevFilterKey] = useState(filterKey);
  if (filterKey !== prevFilterKey) {
    setPrevFilterKey(filterKey);
    setVisibleCount(BATCH_SIZE);
  }

  const sorted = useMemo(
    () => urutkan(filtered, urut, (m, k) => nilaiUrutMitra(m, k, priceByLevel)),
    [filtered, urut, priceByLevel]
  );

  const visibleRows = sorted.slice(0, visibleCount);
  const hasMore = visibleCount < filtered.length;

  // Lazy-load sentinel: an empty div at the bottom of the list. Once it
  // scrolls into view, grow visibleCount by one more batch — repeats until
  // every filtered mitra is shown. rootMargin gives it a head start so the
  // next batch is already loading before the user hits the literal bottom.
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((c) => Math.min(c + BATCH_SIZE, filtered.length));
        }
      },
      { rootMargin: "200px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [filtered.length]);

  // Background auto-load: independent of the scroll sentinel above — keeps
  // growing visibleCount on a timer even while the user isn't scrolling, so
  // more of the (already client-side) filtered list is ready to render the
  // moment they do scroll. Confirmed with user 2026-09-24. Stops scheduling
  // once everything filtered is already visible (hasMore false); restarts
  // automatically whenever a filter change makes hasMore true again, since
  // the effect re-runs on every hasMore/filtered.length change.
  useEffect(() => {
    if (!hasMore) return;
    const timer = setInterval(() => {
      setVisibleCount((c) => Math.min(c + BATCH_SIZE, filtered.length));
    }, 4000);
    return () => clearInterval(timer);
  }, [hasMore, filtered.length]);

  async function handleDelete(row: MitraRow) {
    if (!(await konfirmasi(`Hapus mitra "${row.Name}"? Data akan disembunyikan (bisa dipulihkan lewat database).`))) return;
    setListError(null);
    startTransition(async () => {
      const result = await deleteMitraAction(row.BusinessPartnerID);
      if (!result.success) setListError(result.error);
    });
  }

  async function handleToggleSuspend(row: MitraRow) {
    const next = !row.IsSuspended;
    if (
      next &&
      !(await konfirmasi(`Nonaktifkan mitra "${row.Name}"? Mitra ini tidak akan bisa dipilih untuk Pemesanan baru sampai diaktifkan kembali.`))
    )
      return;
    setListError(null);
    startTransition(async () => {
      const result = await setMitraSuspendedAction(row.BusinessPartnerID, next);
      if (!result.success) setListError(result.error);
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="sm:hidden"
            onClick={() => setMobileFilterOpen((v) => !v)}
          >
            <Filter className="size-4" />
            Filter
          </Button>
          <div className={cn("flex-wrap items-center gap-2 sm:flex", mobileFilterOpen ? "flex" : "hidden")}>
          <Input
            placeholder="Cari nama mitra..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-44"
          />
          <Select value={tipe} onValueChange={(v) => setTipe(v ?? "all")}>
            <SelectTrigger className="max-w-44">
              <SelectValue placeholder="Tipe Mitra">
                {(v: string) => (v === "all" ? "Tipe" : v)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="w-auto min-w-(--anchor-width)">
              <SelectItem value="all">Tipe</SelectItem>
              {PARTNER_TYPES.map((t) => (
                <SelectItem key={t} value={t}>
                  {t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={wilayah} onValueChange={(v) => { setWilayah(v ?? "all"); setKecamatan("all"); }}>
            <SelectTrigger className="max-w-44">
              <SelectValue placeholder="Wilayah">
                {(v: string) => (v === "all" ? "Wilayah" : v === WILAYAH_UNKNOWN ? "Tidak Diketahui" : v)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="w-auto min-w-(--anchor-width)">
              <SelectItem value="all">Wilayah</SelectItem>
              <SelectItem value={WILAYAH_UNKNOWN}>Tidak Diketahui</SelectItem>
              {wilayahOptions.map((w) => (
                <SelectItem key={w} value={w}>
                  {w}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={kecamatan} onValueChange={(v) => setKecamatan(v ?? "all")}>
            <SelectTrigger className="max-w-44">
              <SelectValue placeholder="Kecamatan">
                {(v: string) => (v === "all" ? "Kecamatan" : v)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="w-auto min-w-(--anchor-width)">
              <SelectItem value="all">Kecamatan</SelectItem>
              {kecamatanOptions.map((k) => (
                <SelectItem key={k} value={k}>
                  {k}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={harga} onValueChange={(v) => setHarga(v ?? "all")}>
            <SelectTrigger className="max-w-44">
              <SelectValue placeholder="Harga">
                {(v: string) => {
                  if (v === "all") return "Harga";
                  const p = priceLevels.find((pl) => String(pl.Level) === v);
                  return p ? formatRupiah(p.Price) : "Harga";
                }}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="w-auto min-w-(--anchor-width)">
              <SelectItem value="all">Harga</SelectItem>
              {priceLevels.map((p) => (
                <SelectItem key={p.Level} value={String(p.Level)}>
                  {formatRupiah(p.Price)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={kapasitas} onValueChange={(v) => setKapasitas(v ?? "all")}>
            <SelectTrigger className="max-w-44">
              <SelectValue placeholder="Kapasitas">
                {(v: string) => CAPACITY_BUCKETS.find((b) => b.value === v)?.label ?? "Kapasitas"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="w-auto min-w-(--anchor-width)">
              {CAPACITY_BUCKETS.map((b) => (
                <SelectItem key={b.value} value={b.value}>
                  {b.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={pin} onValueChange={(v) => setPin(v ?? "all")}>
            <SelectTrigger className="max-w-44">
              <SelectValue placeholder="Pin">
                {(v: string) => PIN_OPTIONS.find((p) => p.value === v)?.label ?? "Pin"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="w-auto min-w-(--anchor-width)">
              {PIN_OPTIONS.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={(v) => setStatus(v ?? "all")}>
            <SelectTrigger className="max-w-44">
              <SelectValue placeholder="Status">
                {(v: string) => STATUS_OPTIONS.find((s) => s.value === v)?.label ?? "Status"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="w-auto min-w-(--anchor-width)">
              {STATUS_OPTIONS.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={filtered.length === 0}
            onClick={async () => {
              try {
                await exportRowsToXlsx({
                  filename: "daftar-mitra",
                  sheetName: "Daftar Mitra",
                  columns: MITRA_EXPORT_COLUMNS,
                  rows: filtered.map((m) => ({
                    nama: m.Name,
                    tipe: m.PartnerType,
                    wilayah: m.Wilayah ?? "",
                    kecamatan: m.Kecamatan ?? "",
                    marketing: m.MarketingNama ?? "",
                    kontak: m.Kontak ?? "",
                    alamat: m.Alamat ?? "",
                    harga: m.PriceLevel != null ? priceByLevel.get(m.PriceLevel) ?? null : null,
                    kapasitas: m.Capacity,
                    kompetitor: m.Kompetitor ?? "",
                    lat: m.Latitude,
                    lng: m.Longitude,
                    status: m.IsSuspended ? "Nonaktif" : "Aktif",
                    joinDate: m.JoinDate ? new Date(m.JoinDate).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) : "",
                  })),
                });
              } catch { toast.error("Gagal membuat file .xlsx."); }
            }}
          >
            <FileSpreadsheet className="size-3.5" />
            Export .xlsx
          </Button>
          <div className="flex items-center gap-0.5 rounded-md border p-0.5">
            <Button
              variant={viewMode === "grid" ? "secondary" : "ghost"}
              size="icon"
              className="size-7"
              title="Tampilan grid"
              onClick={() => setViewModePersisted("grid")}
            >
              <LayoutGrid className="size-3.5" />
            </Button>
            <Button
              variant={viewMode === "baris" ? "secondary" : "ghost"}
              size="icon"
              className="size-7"
              title="Tampilan baris"
              onClick={() => setViewModePersisted("baris")}
            >
              <List className="size-3.5" />
            </Button>
          </div>
          <Button
            onClick={() => setCreating(true)}
          >
            <Plus className="size-4" />
            Tambah Mitra
          </Button>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        Menampilkan {visibleRows.length} dari {filtered.length} mitra.
      </p>

      {listError && <p className="text-xs text-destructive">{listError}</p>}

      {viewMode === "grid" ? (
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {visibleRows.map((m) => (
          <Card key={m.BusinessPartnerID} className={cn("py-3.5", m.IsSuspended && "opacity-60")}>
            <CardContent className="flex flex-col gap-2 px-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{m.Name}</p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1">
                    <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                      {m.PartnerType}
                    </Badge>
                    {m.LokasiTambahan.length > 0 && (
                      <Badge variant="outline" className="h-5 px-1.5 text-[10px]" title="Jumlah lokasi pengiriman">
                        {m.LokasiTambahan.length + 1} lokasi
                      </Badge>
                    )}
                    {statusTitik[m.BusinessPartnerID] && (
                      <ChipStatusTitik status={statusTitik[m.BusinessPartnerID]} className="h-5" />
                    )}
                    {pengajuanMenunggu[m.BusinessPartnerID] > 0 && (
                      <Badge variant="outline" className="h-5 px-1.5 text-[10px] border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400" title="Pengajuan titik menunggu">
                        {pengajuanMenunggu[m.BusinessPartnerID]} titik
                      </Badge>
                    )}
                    <Badge variant={m.MarketingNama ? "secondary" : "outline"} className="h-5 px-1.5 text-[10px]">
                      {m.MarketingNama ?? "Belum Ditentukan"}
                    </Badge>
                    {m.IsSuspended && (
                      <Badge variant="destructive" className="h-5 px-1.5 text-[10px]">
                        Nonaktif
                      </Badge>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    title={m.IsSuspended ? "Aktifkan" : "Nonaktifkan"}
                    onClick={() => handleToggleSuspend(m)}
                  >
                    {m.IsSuspended ? (
                      <RotateCcw className="size-3.5" />
                    ) : (
                      <Ban className="size-3.5 text-muted-foreground" />
                    )}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    onClick={() => setEditing(m)}
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="size-7" onClick={() => handleDelete(m)}>
                    <Trash2 className="size-3.5 text-destructive" />
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-1 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="size-3" /> {m.Kontak || "-"}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="size-3" />
                  {m.Wilayah || "-"}
                  {m.Kecamatan ? ` | ${m.Kecamatan}` : ""}
                </span>
                {m.Alamat && <span className="truncate pl-[18px]">{m.Alamat}</span>}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-2 text-xs">
                <span className="text-muted-foreground">
                  Harga:{" "}
                  <span className="text-foreground">
                    {m.PriceLevel != null && priceByLevel.has(m.PriceLevel)
                      ? formatRupiah(priceByLevel.get(m.PriceLevel)!)
                      : "-"}
                  </span>
                </span>
                <span className="text-muted-foreground">
                  Tenggat: <span className="text-foreground">{m.TermOfPaymentName ?? "-"}</span>
                </span>
                <span className={cn("inline-flex items-center gap-1", m.Capacity == null && "text-muted-foreground")}>
                  <Package className="size-3" />
                  {m.Capacity != null ? `${m.Capacity.toLocaleString("id-ID")} kantong/hari` : "Kapasitas belum diisi"}
                </span>
              </div>
            </CardContent>
          </Card>
        ))}
        {visibleRows.length === 0 && (
          <p className="col-span-full py-8 text-center text-sm text-muted-foreground">Tidak ada mitra ditemukan.</p>
        )}
      </div>
      ) : (
      <DaftarMitraBaris
        rows={visibleRows}
        statusTitik={statusTitik}
        pengajuanMenunggu={pengajuanMenunggu}
        priceByLevel={priceByLevel}
        onEdit={setEditing}
        onToggleSuspend={handleToggleSuspend}
        onDelete={handleDelete}
        urut={urut}
        onUrut={(k) => setUrut((u) => urutanBerikutnya(u, k))}
      />
      )}

      <div ref={sentinelRef} className="h-1" />
      {hasMore && <p className="py-2 text-center text-xs text-muted-foreground">Memuat lagi...</p>}

      {creating && (
        <MitraFormDialog
          open
          onOpenChange={(open) => !open && setCreating(false)}
          mitra={null}
          title="Tambah Mitra"
          termOptions={termOptions}
          priceLevels={priceLevels}
          onSelesai={() => setCreating(false)}
        />
      )}
      {editing && (
        <MitraFormDialog
          key={editing.BusinessPartnerID}
          open
          onOpenChange={(open) => !open && setEditing(null)}
          mitra={editing}
          title={`Edit Mitra — ${editing.Name}`}
          termOptions={termOptions}
          priceLevels={priceLevels}
          onSelesai={() => setEditing(null)}
          canEditPemilik={canEditPemilik}
          pemilikOptions={pemilikOptions}
          initialPemilik={currentPemilikMap[editing.BusinessPartnerID] ?? null}
          statusTitik={statusTitik[editing.BusinessPartnerID] ?? null}
          canApprove={canApprove}
        />
      )}
    </div>
  );
}
