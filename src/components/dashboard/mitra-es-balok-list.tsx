"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Phone, MapPin, Package, Ban, MoreVertical, Pencil, RotateCcw, Trash2, LayoutGrid, List, Wand2, X, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { formatRupiah } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { MitraCard, SumberAgen } from "@/lib/queries/mitra-es-balok";
import { SEGMENTASI_OPTIONS, type Segmentasi } from "@/lib/segmentasi-mitra";
import { kunciKartu } from "@/lib/mitra-es-balok-form";
import { KepalaKolomUrut, urutanBerikutnya, urutkan, type Urutan } from "@/components/dashboard/kepala-kolom-urut";
import type { AksiBatchMitra } from "@/lib/mitra-es-balok-aksi";

// Kotak centang pilih mitra (kartu & baris). Klik tidak membuka detail.
function CentangMitra({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      className="size-4 shrink-0 cursor-pointer accent-primary"
      checked={checked}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

// Lazy load (sama dengan daftar Mitra Es Kristal): tampil BATCH_SIZE dulu,
// tambah satu batch tiap kali penanda di bawah daftar mendekati layar.
const BATCH_SIZE = 36;

// Per-browser only (not synced anywhere), same pattern as MKEsindo's own
// mitra-list.tsx VIEW_MODE_STORAGE_KEY.
const VIEW_MODE_STORAGE_KEY = "mitra-es-balok-view-mode";
type ViewMode = "grid" | "baris";

const PIN_OPTIONS = [
  { value: "all", label: "Pin" },
  { value: "yes", label: "Sudah Pin" },
  { value: "no", label: "Belum Pin" },
] as const;

// Bucketed on (kapasitasBalokKecil + kapasitasBalokBesar) -- for PMPakis
// BalokBesar is always null, so this reduces to Kapasitas Kecil alone with
// no special-casing needed.
const CAPACITY_BUCKETS = [
  { value: "all", label: "Kapasitas" },
  { value: "unset", label: "Belum Diisi" },
  { value: "0-50", label: "1 - 50 /hari" },
  { value: "50-100", label: "51 - 100 /hari" },
  { value: "100-250", label: "101 - 250 /hari" },
  { value: "250-500", label: "251 - 500 /hari" },
  { value: "500-999999", label: "> 500 /hari" },
] as const;

// Mode baris — tabel berkolom sejajar di kontainer lebar (@5xl), baris
// ringkas dua tingkat di kontainer sempit; sama dengan daftar Mitra Es Kristal
// (DaftarMitraBaris di mitra-list.tsx). PMPakis hanya menjual balok kecil.
const KOLOM_BALOK_DASAR =
  "@5xl/dashboard-main:grid @5xl/dashboard-main:items-center @5xl/dashboard-main:gap-x-4";
const KOLOM_BALOK_DUA = `${KOLOM_BALOK_DASAR} @5xl/dashboard-main:grid-cols-[minmax(0,2.4fr)_minmax(0,1.1fr)_minmax(0,1.6fr)_7.5rem_7.5rem_7rem_2rem]`;
const KOLOM_BALOK_SATU = `${KOLOM_BALOK_DASAR} @5xl/dashboard-main:grid-cols-[minmax(0,2.4fr)_minmax(0,1.1fr)_minmax(0,1.6fr)_7.5rem_7rem_2rem]`;

type KolomUrutBalok = "nama" | "kontak" | "wilayah" | "kecil" | "besar" | "hutang";

function nilaiUrutBalok(c: MitraCard, kolom: KolomUrutBalok) {
  switch (kolom) {
    case "nama":
      return c.nama;
    case "kontak":
      return c.telepon;
    case "wilayah":
      return c.wilayah;
    case "kecil":
      return c.hargaBalokKecil;
    case "besar":
      return c.hargaBalokBesar;
    case "hutang":
      return c.maksimumHutang > 0 ? c.maksimumHutang : null;
  }
}

function inisialNama(nama: string): string {
  const kata = nama.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (kata.length === 0) return "?";
  return (kata[0][0] + (kata[1]?.[0] ?? "")).toUpperCase();
}

function matchesCapacityBucket(totalCapacity: number | null, bucket: string): boolean {
  if (bucket === "all") return true;
  if (bucket === "unset") return totalCapacity == null;
  if (totalCapacity == null) return false;
  const [min, max] = bucket.split("-").map(Number);
  return totalCapacity > min && totalCapacity <= max;
}

function sumberLabel(sumber: SumberAgen, kode: string): string | null {
  if (kode === "pmputra") return null; // always merged, no badge needed
  if (sumber === "logistik") return "Logistik (Bersama)";
  return "Utama";
}

function segmentasiLabel(value: MitraCard["segmentasi"]): string | null {
  if (!value) return null;
  return SEGMENTASI_OPTIONS.find((s) => s.value === value)?.label ?? null;
}

function formatKapasitas(value: number | null): string {
  return value != null ? `${value.toLocaleString("id-ID")} /hari` : "Belum diisi";
}

export function MitraEsBalokList({
  kode,
  cards,
  onSelect,
  onAddNew,
  onEdit,
  onPerbaikiAlamat,
  onSuspendToggle,
  onDelete,
  onBatch,
}: {
  kode: string;
  cards: MitraCard[];
  onBatch: (cards: MitraCard[], aksi: AksiBatchMitra) => Promise<boolean>;
  onSelect: (card: MitraCard) => void;
  onAddNew: () => void;
  onEdit: (card: MitraCard) => void;
  onPerbaikiAlamat: (card: MitraCard) => void;
  onSuspendToggle: (card: MitraCard) => void;
  onDelete: (card: MitraCard) => void;
}) {
  const [search, setSearch] = useState("");
  const [sumberFilter, setSumberFilter] = useState<"all" | SumberAgen>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "aktif" | "nonaktif">("all");
  const [wilayahFilter, setWilayahFilter] = useState("all");
  const [segmentasiFilter, setSegmentasiFilter] = useState<"all" | Segmentasi>("all");
  const [kapasitasFilter, setKapasitasFilter] = useState("all");
  const [pinFilter, setPinFilter] = useState<"all" | "yes" | "no">("all");
  const [jumlahTampil, setJumlahTampil] = useState(BATCH_SIZE);
  // Starts "grid" for SSR/first render (avoids hydration mismatch), then
  // reads the stored per-viewer preference once on mount -- same reasoning
  // as MKEsindo's mitra-list.tsx.
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  useEffect(() => {
    try {
      const stored = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      // Reads a per-viewer preference once on mount, not derivable from render.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (stored === "grid" || stored === "baris") setViewMode(stored);
    } catch {
      // Private-window/blocked storage -- stay on the SSR default.
    }
  }, []);
  function setViewModePersisted(mode: ViewMode) {
    setViewMode(mode);
    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore -- per-viewer convenience only, never required to work.
    }
  }

  // Derived from already-fetched cards rather than a separate query -- this
  // filter only needs the DISTINCT Wilayah values actually present in the
  // current list, not the full PMP_Wilayah master list (that's what
  // getWilayahOptions/the form Select is for).
  const wilayahOptionsFromCards = useMemo(() => {
    const set = new Set(cards.map((c) => c.wilayah).filter((w): w is string => !!w));
    return Array.from(set).sort();
  }, [cards]);

  const filtered = useMemo(() => {
    return cards.filter((c) => {
      if (search && !c.nama.toLowerCase().includes(search.toLowerCase())) return false;
      if (sumberFilter !== "all" && c.sumber !== sumberFilter) return false;
      if (statusFilter === "aktif" && !c.isActive) return false;
      if (statusFilter === "nonaktif" && c.isActive) return false;
      if (wilayahFilter !== "all" && c.wilayah !== wilayahFilter) return false;
      if (segmentasiFilter !== "all" && c.segmentasi !== segmentasiFilter) return false;
      const totalCapacity = c.kapasitasBalokKecil == null && c.kapasitasBalokBesar == null
        ? null
        : (c.kapasitasBalokKecil ?? 0) + (c.kapasitasBalokBesar ?? 0);
      if (!matchesCapacityBucket(totalCapacity, kapasitasFilter)) return false;
      const hasPin = c.latitude != null && c.longitude != null;
      if (pinFilter === "yes" && !hasPin) return false;
      if (pinFilter === "no" && hasPin) return false;
      return true;
    });
  }, [cards, search, sumberFilter, statusFilter, wilayahFilter, segmentasiFilter, kapasitasFilter, pinFilter]);

  // Urutan dari kepala kolom mode daftar; berlaku juga di mode grid.
  const [urut, setUrut] = useState<Urutan<KolomUrutBalok> | null>(null);
  const sorted = useMemo(() => urutkan(filtered, urut, nilaiUrutBalok), [filtered, urut]);
  function gantiUrut(kolom: KolomUrutBalok) {
    setUrut((u) => urutanBerikutnya(u, kolom));
    setJumlahTampil(BATCH_SIZE);
  }

  // Pilihan batch = kunci kartu. Kartu yang hilang setelah refresh (mis.
  // terhapus) otomatis tidak ikut karena pilihan dibaca lewat `cards`.
  const [dipilih, setDipilih] = useState<Set<string>>(new Set());
  const [prosesBatch, setProsesBatch] = useState<AksiBatchMitra | null>(null);
  const kartuDipilih = useMemo(() => cards.filter((c) => dipilih.has(kunciKartu(c))), [cards, dipilih]);
  const jumlahDipilihTampil = useMemo(() => filtered.filter((c) => dipilih.has(kunciKartu(c))).length, [filtered, dipilih]);
  const semuaTerpilih = filtered.length > 0 && jumlahDipilihTampil === filtered.length;
  const sebagianTerpilih = jumlahDipilihTampil > 0 && !semuaTerpilih;
  const centangSemuaRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (centangSemuaRef.current) centangSemuaRef.current.indeterminate = sebagianTerpilih;
  }, [sebagianTerpilih]);
  function ubahPilih(c: MitraCard, v: boolean) {
    setDipilih((s) => {
      const n = new Set(s);
      if (v) n.add(kunciKartu(c));
      else n.delete(kunciKartu(c));
      return n;
    });
  }
  // Pilih semua = semua mitra yang lolos filter (bukan hanya yang sudah
  // dimuat di layar); hapus centang = lepas yang lolos filter saja.
  function pilihSemua(v: boolean) {
    setDipilih((s) => {
      const n = new Set(s);
      for (const c of filtered) {
        if (v) n.add(kunciKartu(c));
        else n.delete(kunciKartu(c));
      }
      return n;
    });
  }
  async function jalankanBatch(aksi: AksiBatchMitra) {
    if (prosesBatch || kartuDipilih.length === 0) return;
    setProsesBatch(aksi);
    try {
      if (await onBatch(kartuDipilih, aksi)) setDipilih(new Set());
    } finally {
      setProsesBatch(null);
    }
  }
  const adaAktifDipilih = kartuDipilih.some((c) => c.isActive);
  const adaNonaktifDipilih = kartuDipilih.some((c) => !c.isActive);

  const visible = sorted.slice(0, jumlahTampil);
  const masihAda = jumlahTampil < sorted.length;

  // Penanda kosong di bawah daftar: begitu mendekati layar (rootMargin
  // 200px), batch berikutnya ditampilkan — berulang sampai semua tampil.
  // Observer dibuat ulang tiap batch supaya penanda yang masih terlihat
  // setelah batch dimuat langsung memicu batch berikutnya.
  const penandaRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = penandaRef.current;
    if (!el || !masihAda) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) setJumlahTampil((n) => Math.min(n + BATCH_SIZE, sorted.length));
      },
      { rootMargin: "200px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [masihAda, sorted.length, jumlahTampil]);
  const showSumberFilter = kode !== "pmputra";
  // PMPakis only sells Balok Kecil -- Balok Besar is never shown here.
  // User decision 2026-09-24.
  const isPmpakis = kode === "pmpakis";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setJumlahTampil(BATCH_SIZE);
          }}
          placeholder="Cari nama Mitra..."
          className="max-w-64"
        />
        {showSumberFilter && (
          <Select
            value={sumberFilter}
            onValueChange={(v) => {
              setSumberFilter(v as "all" | SumberAgen);
              setJumlahTampil(BATCH_SIZE);
            }}
          >
            <SelectTrigger className="max-w-44">
              <SelectValue>
                {() => (sumberFilter === "all" ? "Semua Sumber" : sumberFilter === "utama" ? "Utama" : "Logistik (Bersama)")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="w-auto min-w-(--anchor-width)">
              <SelectItem value="all">Semua Sumber</SelectItem>
              <SelectItem value="utama">Utama</SelectItem>
              <SelectItem value="logistik">Logistik (Bersama)</SelectItem>
            </SelectContent>
          </Select>
        )}
        <Select
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter(v as "all" | "aktif" | "nonaktif");
            setJumlahTampil(BATCH_SIZE);
          }}
        >
          <SelectTrigger className="max-w-44">
            <SelectValue>
              {() => (statusFilter === "all" ? "Semua Status" : statusFilter === "aktif" ? "Aktif" : "Nonaktif")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent className="w-auto min-w-(--anchor-width)">
            <SelectItem value="all">Semua Status</SelectItem>
            <SelectItem value="aktif">Aktif</SelectItem>
            <SelectItem value="nonaktif">Nonaktif</SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={wilayahFilter}
          onValueChange={(v) => {
            setWilayahFilter(v ?? "all");
            setJumlahTampil(BATCH_SIZE);
          }}
        >
          <SelectTrigger className="max-w-44">
            <SelectValue>{() => (wilayahFilter === "all" ? "Semua Wilayah" : wilayahFilter)}</SelectValue>
          </SelectTrigger>
          <SelectContent className="w-auto min-w-(--anchor-width)">
            <SelectItem value="all">Semua Wilayah</SelectItem>
            {wilayahOptionsFromCards.map((w) => (
              <SelectItem key={w} value={w}>
                {w}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={segmentasiFilter}
          onValueChange={(v) => {
            setSegmentasiFilter(v as "all" | Segmentasi);
            setJumlahTampil(BATCH_SIZE);
          }}
        >
          <SelectTrigger className="max-w-44">
            <SelectValue>
              {() => (segmentasiFilter === "all" ? "Segmentasi" : SEGMENTASI_OPTIONS.find((s) => s.value === segmentasiFilter)?.label)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent className="w-auto min-w-(--anchor-width)">
            <SelectItem value="all">Segmentasi</SelectItem>
            {SEGMENTASI_OPTIONS.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={kapasitasFilter}
          onValueChange={(v) => {
            setKapasitasFilter(v ?? "all");
            setJumlahTampil(BATCH_SIZE);
          }}
        >
          <SelectTrigger className="max-w-44">
            <SelectValue>{() => CAPACITY_BUCKETS.find((b) => b.value === kapasitasFilter)?.label ?? "Kapasitas"}</SelectValue>
          </SelectTrigger>
          <SelectContent className="w-auto min-w-(--anchor-width)">
            {CAPACITY_BUCKETS.map((b) => (
              <SelectItem key={b.value} value={b.value}>
                {b.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={pinFilter}
          onValueChange={(v) => {
            setPinFilter(v as "all" | "yes" | "no");
            setJumlahTampil(BATCH_SIZE);
          }}
        >
          <SelectTrigger className="max-w-44">
            <SelectValue>{() => PIN_OPTIONS.find((p) => p.value === pinFilter)?.label ?? "Pin"}</SelectValue>
          </SelectTrigger>
          <SelectContent className="w-auto min-w-(--anchor-width)">
            {PIN_OPTIONS.map((p) => (
              <SelectItem key={p.value} value={p.value}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="ml-auto flex items-center gap-2">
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
          <Button onClick={onAddNew}>
            <Plus className="size-4" />
            Tambah Mitra
          </Button>
        </div>
      </div>

      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <input
            ref={centangSemuaRef}
            type="checkbox"
            className="size-4 cursor-pointer accent-primary"
            checked={semuaTerpilih}
            disabled={filtered.length === 0}
            onChange={(e) => pilihSemua(e.target.checked)}
          />
          Pilih semua ({filtered.length})
        </label>
        {kartuDipilih.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 py-0.5 pr-1 pl-2.5">
            <span className="text-xs font-medium">{kartuDipilih.length} dipilih</span>
            {jumlahDipilihTampil < kartuDipilih.length && (
              <span className="text-[11px] text-muted-foreground">({kartuDipilih.length - jumlahDipilihTampil} di luar filter)</span>
            )}
            {adaNonaktifDipilih && (
              <Button size="sm" variant="outline" className="h-7" disabled={prosesBatch != null} onClick={() => jalankanBatch("aktifkan")}>
                {prosesBatch === "aktifkan" ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
                Aktifkan
              </Button>
            )}
            {adaAktifDipilih && (
              <Button size="sm" variant="outline" className="h-7" disabled={prosesBatch != null} onClick={() => jalankanBatch("nonaktifkan")}>
                {prosesBatch === "nonaktifkan" ? <Loader2 className="size-3.5 animate-spin" /> : <Ban className="size-3.5" />}
                Nonaktifkan
              </Button>
            )}
            <Button size="sm" variant="destructive" className="h-7" disabled={prosesBatch != null} onClick={() => jalankanBatch("hapus")}>
              {prosesBatch === "hapus" ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
              Hapus
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              title="Batalkan pilihan"
              disabled={prosesBatch != null}
              onClick={() => setDipilih(new Set())}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Menampilkan {visible.length} dari {filtered.length} Mitra.
        </p>
      </div>

      {viewMode === "grid" ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((c) => (
            <Card
              key={kunciKartu(c)}
              className={cn(
                "cursor-pointer py-3.5 transition-colors hover:bg-accent/50",
                !c.isActive && "opacity-60",
                dipilih.has(kunciKartu(c)) && "ring-2 ring-primary"
              )}
              onClick={() => onSelect(c)}
            >
              <CardContent className="flex flex-col gap-2 px-4">
                <div className="flex items-start justify-between gap-2">
                  <span className="mt-0.5 flex">
                    <CentangMitra checked={dipilih.has(kunciKartu(c))} onChange={(v) => ubahPilih(c, v)} label={`Pilih ${c.nama}`} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{c.nama}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1">
                      {sumberLabel(c.sumber, kode) && (
                        <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                          {sumberLabel(c.sumber, kode)}
                        </Badge>
                      )}
                      <Badge variant={c.segmentasi ? "secondary" : "outline"} className="h-5 px-1.5 text-[10px]">
                        {segmentasiLabel(c.segmentasi) ?? "Belum Ditentukan"}
                      </Badge>
                      {c.lokasiTambahan.length > 0 && (
                        <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                          {c.lokasiTambahan.length + 1} lokasi
                        </Badge>
                      )}
                      {!c.isActive && (
                        <Badge variant="destructive" className="h-5 px-1.5 text-[10px]">
                          Nonaktif
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <MitraActionsMenu card={c} onEdit={onEdit} onPerbaikiAlamat={onPerbaikiAlamat} onSuspendToggle={onSuspendToggle} onDelete={onDelete} />
                  </div>
                </div>

                <div className="flex flex-col gap-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Phone className="size-3" /> {c.telepon || "-"}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="size-3" /> {c.wilayah || "-"}
                  </span>
                  {c.alamat && <span className="truncate pl-[18px]">{c.alamat}</span>}
                </div>

                <div className="flex flex-col gap-1 border-t pt-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      Balok Kecil: <span className="text-foreground">{formatRupiah(c.hargaBalokKecil)}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 text-muted-foreground">
                      <Package className="size-3" />
                      {formatKapasitas(c.kapasitasBalokKecil)}
                    </span>
                  </div>
                  {!isPmpakis && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">
                        Balok Besar: <span className="text-foreground">{formatRupiah(c.hargaBalokBesar)}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <Package className="size-3" />
                        {formatKapasitas(c.kapasitasBalokBesar)}
                      </span>
                    </div>
                  )}
                  {c.maksimumHutang > 0 && <span className="text-muted-foreground">Maks. Hutang: {formatRupiah(c.maksimumHutang)}</span>}
                </div>
              </CardContent>
            </Card>
          ))}
          {visible.length === 0 && (
            <p className="col-span-full py-8 text-center text-sm text-muted-foreground">Tidak ada Mitra yang cocok.</p>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
          <div
            className={`${isPmpakis ? KOLOM_BALOK_SATU : KOLOM_BALOK_DUA} hidden border-b bg-muted/40 px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground`}
          >
            <KepalaKolomUrut label="Mitra" kolom="nama" urut={urut} onUrut={gantiUrut} />
            <KepalaKolomUrut label="Kontak" kolom="kontak" urut={urut} onUrut={gantiUrut} />
            <KepalaKolomUrut label="Wilayah" kolom="wilayah" urut={urut} onUrut={gantiUrut} />
            <KepalaKolomUrut label="Balok Kecil" kolom="kecil" urut={urut} onUrut={gantiUrut} kanan />
            {!isPmpakis && <KepalaKolomUrut label="Balok Besar" kolom="besar" urut={urut} onUrut={gantiUrut} kanan />}
            <KepalaKolomUrut label="Maks. Hutang" kolom="hutang" urut={urut} onUrut={gantiUrut} kanan />
            <span className="sr-only">Aksi</span>
          </div>
          <ul className="divide-y">
            {visible.map((c) => (
              <li
                key={kunciKartu(c)}
                className={`${isPmpakis ? KOLOM_BALOK_SATU : KOLOM_BALOK_DUA} ${cn(
                  "flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2.5 text-sm transition-colors hover:bg-muted/40",
                  !c.isActive && "bg-muted/30",
                  dipilih.has(kunciKartu(c)) && "bg-primary/5"
                )}`}
                onClick={() => onSelect(c)}
              >
                <div className="flex min-w-0 flex-1 basis-full items-center gap-3 @5xl/dashboard-main:basis-auto">
                  <CentangMitra checked={dipilih.has(kunciKartu(c))} onChange={(v) => ubahPilih(c, v)} label={`Pilih ${c.nama}`} />
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                      c.isActive ? "bg-primary/12 text-primary" : "bg-muted text-muted-foreground"
                    )}
                  >
                    {inisialNama(c.nama)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate font-medium", !c.isActive && "text-muted-foreground")}>{c.nama}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1">
                      {sumberLabel(c.sumber, kode) && (
                        <Badge variant="outline" className="h-[18px] px-1.5 text-[10px]">
                          {sumberLabel(c.sumber, kode)}
                        </Badge>
                      )}
                      <Badge variant={c.segmentasi ? "secondary" : "outline"} className="h-[18px] px-1.5 text-[10px]">
                        {segmentasiLabel(c.segmentasi) ?? "Belum Ditentukan"}
                      </Badge>
                      {c.lokasiTambahan.length > 0 && (
                        <Badge variant="outline" className="h-[18px] px-1.5 text-[10px]">
                          {c.lokasiTambahan.length + 1} lokasi
                        </Badge>
                      )}
                      {!c.isActive && (
                        <Badge variant="destructive" className="h-[18px] px-1.5 text-[10px]">
                          Nonaktif
                        </Badge>
                      )}
                    </div>
                  </div>
                </div>

                <span className="inline-flex min-w-0 items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
                  <Phone className="size-3 shrink-0" />
                  <span className="truncate">{c.telepon || "—"}</span>
                </span>

                <span className="inline-flex min-w-0 items-start gap-1.5 text-xs" title={c.alamat ?? undefined}>
                  <MapPin className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className={cn("block truncate", !c.wilayah && "text-muted-foreground")}>
                      {c.wilayah || "Wilayah belum diisi"}
                    </span>
                    {c.alamat && (
                      <span className="hidden truncate text-[11px] text-muted-foreground @5xl/dashboard-main:block">
                        {c.alamat}
                      </span>
                    )}
                  </span>
                </span>

                <span className="text-xs tabular-nums @5xl/dashboard-main:text-right">
                  <span className="text-muted-foreground @5xl/dashboard-main:hidden">Kecil </span>
                  <span className="font-medium">{formatRupiah(c.hargaBalokKecil)}</span>
                  <span className="block text-[11px] text-muted-foreground">{formatKapasitas(c.kapasitasBalokKecil)}</span>
                </span>

                {!isPmpakis && (
                  <span className="text-xs tabular-nums @5xl/dashboard-main:text-right">
                    <span className="text-muted-foreground @5xl/dashboard-main:hidden">Besar </span>
                    <span className="font-medium">{formatRupiah(c.hargaBalokBesar)}</span>
                    <span className="block text-[11px] text-muted-foreground">{formatKapasitas(c.kapasitasBalokBesar)}</span>
                  </span>
                )}

                <span
                  className={`text-xs tabular-nums @5xl/dashboard-main:text-right ${
                    c.maksimumHutang > 0 ? "" : "hidden @5xl/dashboard-main:block"
                  }`}
                >
                  <span className="text-muted-foreground @5xl/dashboard-main:hidden">Maks. hutang </span>
                  {c.maksimumHutang > 0 ? formatRupiah(c.maksimumHutang) : <span className="text-muted-foreground">—</span>}
                </span>

                <div className="ml-auto flex shrink-0 items-center justify-end @5xl/dashboard-main:ml-0" onClick={(e) => e.stopPropagation()}>
                  <MitraActionsMenu card={c} onEdit={onEdit} onPerbaikiAlamat={onPerbaikiAlamat} onSuspendToggle={onSuspendToggle} onDelete={onDelete} />
                </div>
              </li>
            ))}
          </ul>
          {visible.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">Tidak ada Mitra yang cocok.</p>}
        </div>
      )}

      <div ref={penandaRef} className="h-1" />
      {masihAda && <p className="py-2 text-center text-xs text-muted-foreground">Memuat lagi...</p>}
    </div>
  );
}

function MitraActionsMenu({
  card,
  onEdit,
  onPerbaikiAlamat,
  onSuspendToggle,
  onDelete,
}: {
  card: MitraCard;
  onEdit: (card: MitraCard) => void;
  onPerbaikiAlamat: (card: MitraCard) => void;
  onSuspendToggle: (card: MitraCard) => void;
  onDelete: (card: MitraCard) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="size-7" onClick={(e) => e.stopPropagation()} />}>
        <MoreVertical className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem onClick={() => onEdit(card)}>
          <Pencil className="size-3.5" />
          Edit
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onPerbaikiAlamat(card)}>
          <Wand2 className="size-3.5" />
          Perbaiki alamat
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onSuspendToggle(card)}>
          {card.isActive ? <Ban className="size-3.5" /> : <RotateCcw className="size-3.5" />}
          {card.isActive ? "Nonaktifkan" : "Aktifkan"}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={() => onDelete(card)}>
          <Trash2 className="size-3.5" />
          Hapus
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
