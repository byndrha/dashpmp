"use client";

// Tampilan Kendaraan /mkesindo/pemesanan (spec 2026-11-30 "C"): baris per
// kendaraan, di dalamnya pengiriman (Jadwal) urut jam dengan bar kapasitas
// "terisi/kapasitas" dan kartu pesanan urut drop, lalu baris Belum
// Dijadwalkan. Edit langsung:
// - seret kartu (pegangan ⠿) antar pengiriman, dari/ke Belum Dijadwalkan,
//   atau ke slot "+ Pengiriman baru"; di dalam satu pengiriman = urutan drop
//   (aturan Validasi Rute: muatan cadangan tanpa nomor, selalu di akhir);
// - qty jual diketik langsung di kartu (simpan saat blur/Enter);
// - kapasitas MEMBLOKIR: server menjawab "penuh" + pilihan → dialog.
// - driver bisa diganti di kartu sampai Selesai Muat; tombol Bagikan per
//   pengiriman (salin/unduh PNG).
// Hanya pengiriman Draf yang bisa diubah; Terbit tampil terkunci. Setiap
// aksi berhasil → data dimuat ulang (getPapanKendaraanAction) supaya dua
// pengguna melihat keadaan yang sama; gagal → kartu kembali ke asal + toast.
// Data dimuat dari klien untuk satu tanggal operasional — pilihan tampilan
// disimpan di localStorage, jadi server tidak tahu tampilan mana yang aktif.
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Copy,
  Download,
  GripVertical,
  Loader2,
  Lock,
  MapPin,
  Package,
  Plus,
  RefreshCw,
  Share2,
  Truck,
  UserRound,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TimeInput } from "@/components/ui/time-input";
import { cn } from "@/lib/utils";
import { formatDateWib, formatTime } from "@/lib/format";
import { getWibTimeHHmm, resolveBusinessDateTime, shiftDateISO } from "@/lib/business-date";
import {
  ringkasMuatan,
  semuaPengiriman,
  type KartuPesanan,
  type KendaraanPapan,
  type PapanKendaraan,
  type PengirimanKendaraan,
  type TahapPengiriman,
} from "@/lib/papan-kendaraan";
import type { DriverOption } from "@/lib/queries/delivery";
import type { PengirimanRingkas } from "@/lib/kapasitas-pengiriman";
import { PESAN_QTY_BARIS_JAMAK, bulatkanKeAtas, dalamTanggalOperasional, putuskanSeret, qtySah, type TujuanPindah, type WadahSeret } from "@/lib/papan-kendaraan-edit";
import type { SalesOrderListRow } from "@/lib/queries/pemesanan";
import type { KantongVariant } from "@/lib/queries/sales-order";
import {
  aturUrutanDropAction,
  getBarisGandaAction,
  getPapanKendaraanAction,
  pindahkanPesananAction,
  ubahDriverPengirimanAction,
  ubahQtyPesananAction,
} from "@/app/mkesindo/(dashboard)/pemesanan/actions";
import { ChipGanda } from "@/components/dashboard/pemesanan-papan";
import { PemesananGandaPopup } from "@/components/dashboard/pemesanan-ganda-popup";

const angka = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 1 });
/** Kantong 5 KG dihitung setengah kantong 10 KG di kapasitas (JADWAL_KANTONG_EXPR). */
const setara5 = (qty5: number) => `setara ${angka(qty5 / 2)} kantong 10 KG`;

interface HasilMuat {
  kunci: string;
  papan: PapanKendaraan | null;
  error: string | null;
}

/** Slot "+ Pengiriman baru" — hanya di klien; draf dibuat saat pesanan pertama dilepas di sini. */
interface SlotBaru {
  businessDate: string;
  armadaId: number;
  jam: string;
}

interface DialogPenuh {
  salesOrderId: string;
  mitra: string;
  armadaId: number;
  armadaNama: string;
  /** Jam pengiriman tujuan yang tidak muat (ISO) — dasar jam awal "pengiriman berikutnya". */
  jam: string;
  keterangan: string;
  pilihan: { kendaraanSama: PengirimanRingkas[]; jamSama: PengirimanRingkas[] };
  /** Perkiraan kembali pengiriman terakhir kendaraan itu (server, aturan overlap); null = tidak diketahui. */
  jamBerikutnya: string | null;
  /** Ubah qty yang menunggu: dijalankan setelah pesanan dipindah ke pilihan. */
  qtyTertunda: { variant: KantongVariant; qty: number } | null;
}

interface DataKartu {
  kartu: KartuPesanan;
  asal: WadahSeret;
}

interface DataTarget {
  wadah: WadahSeret;
  salesOrderId: string | null;
}

const ID_WADAH = (w: WadahSeret) =>
  w.jenis === "belum" ? "wadah:belum" : w.jenis === "pengiriman" ? `wadah:p:${w.jadwalId}` : `wadah:baru:${w.armadaId}:${w.jam}`;

// Hanya wadah/kartu yang benar-benar di bawah penunjuk (tanpa tebakan
// tumpang-tindih — melepas di area terkunci tidak boleh jatuh ke pengiriman
// tetangga). Kartu (lebih kecil) diutamakan di atas wadahnya, supaya melepas
// di atas kartu lain di pengiriman yang sama berarti "atur urutan".
const deteksiTabrakan: CollisionDetection = (args) => {
  const kena = pointerWithin(args);
  const kartu = kena.find((c) => String(c.id).startsWith("atas:"));
  return kartu ? [kartu] : kena.slice(0, 1);
};

function nomoriUlang(p: PengirimanKendaraan): PengirimanKendaraan {
  let nomor = 0;
  return {
    ...p,
    terisi: p.pesanan.reduce((t, k) => t + k.kantong, 0),
    pesanan: p.pesanan.map((k) => ({ ...k, nomorDrop: k.cadangan ? null : ++nomor })),
  };
}

function ubahPengiriman(papan: PapanKendaraan, fn: (p: PengirimanKendaraan) => PengirimanKendaraan): PapanKendaraan {
  return { ...papan, kendaraan: papan.kendaraan.map((k) => ({ ...k, pengiriman: k.pengiriman.map(fn) })) };
}

/** Tampilan sementara (optimis) selama aksi berjalan; diganti data server setelah dimuat ulang. */
function papanSetelahPindah(papan: PapanKendaraan, kartu: KartuPesanan, tujuan: TujuanPindah): PapanKendaraan {
  const tanpa = ubahPengiriman(papan, (p) =>
    p.pesanan.some((k) => k.salesOrderId === kartu.salesOrderId)
      ? nomoriUlang({ ...p, pesanan: p.pesanan.filter((k) => k.salesOrderId !== kartu.salesOrderId) })
      : p
  );
  const belum = tanpa.belumDijadwalkan.filter((k) => k.salesOrderId !== kartu.salesOrderId);
  if (tujuan === "belum") {
    return { ...tanpa, belumDijadwalkan: [...belum, { ...kartu, jadwalDetailId: null, nomorDrop: null, urutan: null }] };
  }
  if ("jadwalId" in tujuan) {
    const masuk = ubahPengiriman({ ...tanpa, belumDijadwalkan: belum }, (p) =>
      p.jadwalId === tujuan.jadwalId ? nomoriUlang({ ...p, pesanan: [...p.pesanan, kartu] }) : p
    );
    return masuk;
  }
  return { ...tanpa, belumDijadwalkan: belum };
}

function papanSetelahUrut(papan: PapanKendaraan, jadwalId: number, urutan: number[]): PapanKendaraan {
  return ubahPengiriman(papan, (p) => {
    if (p.jadwalId !== jadwalId) return p;
    const per = new Map(p.pesanan.map((k) => [k.jadwalDetailId, k]));
    const baru = urutan.map((id) => per.get(id)).filter((k): k is KartuPesanan => !!k);
    return nomoriUlang({ ...p, pesanan: baru });
  });
}

function ChipPlat({ plat }: { plat: string | null }) {
  if (!plat) return null;
  return (
    <span className="shrink-0 rounded bg-black px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wide text-white ring-1 ring-white/15">
      {plat}
    </span>
  );
}

function BarKapasitas({ terisi, kapasitas, terkunci }: { terisi: number; kapasitas: number | null; terkunci: boolean }) {
  if (kapasitas == null || kapasitas <= 0) {
    return <p className="text-[11px] tabular-nums text-muted-foreground">{angka(terisi)} kantong · tanpa batas</p>;
  }
  const rasio = terisi / kapasitas;
  const lebih = rasio > 1;
  const penuh = !lebih && rasio >= 1;
  return (
    <div className="flex flex-col gap-1" aria-label={`Terisi ${angka(terisi)} dari ${angka(kapasitas)} kantong`}>
      <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
        <span className="font-semibold text-foreground">
          {angka(terisi)}/{angka(kapasitas)}
        </span>
        {lebih && <span className="font-medium text-destructive">lebih {angka(terisi - kapasitas)}</span>}
        {penuh && <span className="font-medium text-warning">penuh</span>}
        {!lebih && !penuh && <span className="text-muted-foreground">sisa {angka(kapasitas - terisi)}</span>}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full",
            terkunci ? "bg-muted-foreground/50" : lebih ? "bg-destructive" : penuh ? "bg-warning" : "bg-primary"
          )}
          style={{ width: `${Math.min(100, Math.max(0, rasio * 100))}%` }}
        />
      </div>
    </div>
  );
}

/** Input qty jual satu varian; simpan saat blur/Enter, Esc membatalkan. Dipasang ulang (key) bila nilai server berubah. */
function InputQty({
  label,
  nilai,
  disabled,
  terkunci,
  petunjuk,
  onSimpan,
}: {
  label: string;
  nilai: number;
  disabled: boolean;
  /** Alasan qty tidak bisa diubah di sini (mis. > 1 baris jual) — input hanya-baca. */
  terkunci?: string | null;
  /** Tooltip tambahan (mis. setara kantong 10 KG untuk 5 KG). */
  petunjuk?: string;
  onSimpan: (qty: number) => Promise<boolean>;
}) {
  const [teks, setTeks] = useState(String(nilai));
  async function simpan() {
    if (terkunci) return;
    const qty = Number(teks.trim());
    if (qty === nilai) return;
    if (!qtySah(qty)) {
      toast.error("Qty harus bilangan bulat lebih dari 0.");
      setTeks(String(nilai));
      return;
    }
    // Ditolak / penuh → angka kembali ke nilai tersimpan.
    if (!(await onSimpan(qty))) setTeks(String(nilai));
  }
  return (
    <label
      className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
      title={[terkunci, petunjuk].filter(Boolean).join(" — ") || undefined}
    >
      {label}
      <input
        type="text"
        inputMode="numeric"
        value={teks}
        disabled={disabled}
        readOnly={!!terkunci}
        onChange={(e) => setTeks(e.target.value.replace(/[^\d]/g, ""))}
        onBlur={() => void simpan()}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setTeks(String(nilai));
            e.currentTarget.blur();
          }
        }}
        className="w-10 rounded bg-background px-1 text-right font-semibold tabular-nums text-foreground outline-none ring-1 ring-border focus:ring-primary disabled:opacity-60"
        aria-label={`Qty ${label}`}
      />
    </label>
  );
}

function IsiKartu({
  k,
  belum,
  pegangan,
  bisaEdit,
  sibuk,
  onGanda,
  onUbahQty,
}: {
  k: KartuPesanan;
  belum: boolean;
  pegangan: ReactNode;
  bisaEdit: boolean;
  sibuk: boolean;
  onGanda: (kunci: string) => void;
  onUbahQty: (k: KartuPesanan, variant: KantongVariant, qty: number) => Promise<boolean>;
}) {
  const gandaKunci = k.gandaKunci;
  const input10 = bisaEdit && k.qtyJual10 != null;
  const input5 = bisaEdit && k.qtyJual5 != null;
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
      <div className="flex min-w-0 flex-1 basis-36 items-center gap-1.5">
        {pegangan}
        {/* Nomor drop sama dengan Validasi Rute: muatan cadangan tanpa nomor, ikon paket. */}
        {k.nomorDrop != null && (
          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold tabular-nums text-muted-foreground">
            {k.nomorDrop}
          </span>
        )}
        {!belum && k.cadangan && (
          <span
            title="Muatan cadangan"
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-sky-500/15 text-sky-700 dark:text-sky-300"
          >
            <Package className="size-3" />
          </span>
        )}
        <span className="min-w-0 truncate font-medium" title={k.mitra}>
          {k.mitra}
        </span>
      </div>
      <div className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1">
        {gandaKunci && <ChipGanda onClick={() => onGanda(gandaKunci)} />}
        {belum && k.sumber === "MARKETING" && (
          <span
            className="rounded bg-chart-2/15 px-1.5 py-0.5 text-[10px] font-semibold text-chart-2"
            title="Dibuat marketing dari Aplikasi Marketing — perlu dijadwalkan"
          >
            Marketing
          </span>
        )}
        {k.soTerhapus && (
          <span
            className="rounded bg-destructive/15 px-1.5 py-0.5 text-[10px] font-medium text-destructive"
            title="Sales Order ini sudah dihapus, tetapi masih tercatat di pengiriman"
          >
            SO terhapus
          </span>
        )}
        {k.cadangan && (
          <span
            className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
            title="Mitra Cadangan (stok es gratis) — muatan cadangan, bukan tujuan antar"
          >
            Cadangan
          </span>
        )}
        {input10 ? (
          <InputQty
            key={`10:${k.qtyJual10}`}
            label="10KG"
            nilai={k.qtyJual10 as number}
            disabled={sibuk}
            terkunci={k.barisJual10 > 1 ? PESAN_QTY_BARIS_JAMAK : null}
            onSimpan={(qty) => onUbahQty(k, "10kg", qty)}
          />
        ) : (
          k.qty10 > 0 && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              10KG <span className="font-semibold text-foreground">{k.qty10.toLocaleString("id-ID")}</span>
            </span>
          )
        )}
        {input5 ? (
          <InputQty
            key={`5:${k.qtyJual5}`}
            label="5KG"
            nilai={k.qtyJual5 as number}
            disabled={sibuk}
            terkunci={k.barisJual5 > 1 ? PESAN_QTY_BARIS_JAMAK : null}
            petunjuk={setara5(k.qty5)}
            onSimpan={(qty) => onUbahQty(k, "5kg", qty)}
          />
        ) : (
          k.qty5 > 0 && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground" title={setara5(k.qty5)}>
              5KG <span className="font-semibold text-foreground">{k.qty5.toLocaleString("id-ID")}</span>
            </span>
          )
        )}
        {k.bonus > 0 && (
          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">bonus {angka(k.bonus)}</span>
        )}
        {belum && k.jamDiminta && (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground" title="Jam kirim yang diminta">
            minta {formatTime(k.jamDiminta)}
          </span>
        )}
      </div>
    </div>
  );
}

/** Satu pesanan = satu baris (nama di kiri, qty & chip di kanan). */
const KELAS_KARTU = "flex min-w-0 items-center rounded-md border bg-background px-2 py-1 text-xs";

function Kartu({
  k,
  wadah,
  sibuk,
  onGanda,
  onUbahQty,
}: {
  k: KartuPesanan;
  wadah: WadahSeret;
  sibuk: boolean;
  onGanda: (kunci: string) => void;
  onUbahQty: (k: KartuPesanan, variant: KantongVariant, qty: number) => Promise<boolean>;
}) {
  const belum = wadah.jenis === "belum";
  const terkunci = wadah.jenis === "pengiriman" && !wadah.draf;
  const bisaSeret = !terkunci && !k.soTerhapus && !sibuk;
  const dataKartu: DataKartu = { kartu: k, asal: wadah };
  const dataTarget: DataTarget = { wadah, salesOrderId: k.salesOrderId };
  const seret = useDraggable({ id: `kartu:${k.salesOrderId}`, data: dataKartu, disabled: !bisaSeret });
  const target = useDroppable({ id: `atas:${k.salesOrderId}`, data: dataTarget, disabled: terkunci });
  // Penanda sisip: kartu lain di pengiriman yang sama sedang diseret ke atas kartu ini.
  const aktif = target.active?.data.current as DataKartu | undefined;
  const sisip =
    target.isOver &&
    !!aktif &&
    aktif.kartu.salesOrderId !== k.salesOrderId &&
    aktif.asal.jenis === "pengiriman" &&
    wadah.jenis === "pengiriman" &&
    aktif.asal.jadwalId === wadah.jadwalId &&
    !aktif.kartu.cadangan &&
    !k.cadangan;

  return (
    <div
      ref={(node) => {
        seret.setNodeRef(node);
        target.setNodeRef(node);
      }}
      className={cn(KELAS_KARTU, seret.isDragging && "opacity-40", sisip && "ring-2 ring-primary")}
      title={k.voucherNo}
    >
      <IsiKartu
        k={k}
        belum={belum}
        bisaEdit={!terkunci && !k.soTerhapus}
        sibuk={sibuk}
        onGanda={onGanda}
        onUbahQty={onUbahQty}
        pegangan={
          bisaSeret ? (
            <button
              type="button"
              {...seret.listeners}
              {...seret.attributes}
              data-capture-hide="true"
              className="-ml-1 inline-flex size-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:bg-muted active:cursor-grabbing"
              aria-label={`Seret ${k.mitra}`}
              title="Seret untuk memindah / mengatur urutan"
            >
              <GripVertical className="size-3.5" />
            </button>
          ) : null
        }
      />
    </div>
  );
}

function WadahLepas({
  wadah,
  disabled,
  className,
  children,
}: {
  wadah: WadahSeret;
  disabled: boolean;
  className?: string;
  children: ReactNode;
}) {
  const data: DataTarget = { wadah, salesOrderId: null };
  const { setNodeRef, isOver, active } = useDroppable({ id: ID_WADAH(wadah), data, disabled });
  const asal = (active?.data.current as DataKartu | undefined)?.asal;
  const wadahLain = !!asal && ID_WADAH(asal) !== ID_WADAH(wadah);
  return (
    <div ref={setNodeRef} className={cn(className, isOver && wadahLain && "rounded-lg bg-primary/5 ring-2 ring-primary/40")}>
      {children}
    </div>
  );
}

interface AksiKartu {
  sibuk: boolean;
  onGanda: (kunci: string) => void;
  onUbahQty: (k: KartuPesanan, variant: KantongVariant, qty: number) => Promise<boolean>;
}

interface AksiPengiriman {
  sibuk: boolean;
  drivers: DriverOption[];
  onGantiDriver: (p: PengirimanKendaraan, salesmanId: string | null) => void;
}

// Warna chip tahap; ikon gembok = sudah Selesai Muat (Terbit) — tidak bisa diubah lagi.
const GAYA_TAHAP: Record<TahapPengiriman, { kelas: string; judul: string }> = {
  Draf: { kelas: "bg-warning/15 text-warning", judul: "Draf — belum mulai muat" },
  "Mulai Muat": {
    kelas: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
    judul: "Sedang dimuat — masih bisa diubah sampai Selesai Muat",
  },
  "Selesai Muat": {
    kelas: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
    judul: "Sudah Selesai Muat / DO terbit — tidak bisa diubah",
  },
  Pengiriman: { kelas: "bg-primary/15 text-primary", judul: "Kendaraan sudah berangkat — pengiriman berjalan" },
  Terkirim: {
    kelas: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    judul: "Semua drop sudah diselesaikan driver",
  },
};

function ChipTahap({ tahap, terkunci }: { tahap: TahapPengiriman; terkunci: boolean }) {
  const gaya = GAYA_TAHAP[tahap];
  return (
    <span className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium", gaya.kelas)} title={gaya.judul}>
      {terkunci && <Lock className="size-3" />}
      {tahap}
    </span>
  );
}

const TANPA_DRIVER = "__tanpa_driver__";

/** Driver pengiriman: bisa diganti selama Draf (termasuk setelah Mulai Muat); Terbit / saat ekspor gambar = teks. */
function PilihDriver({ p, aksi, menangkap }: { p: PengirimanKendaraan; aksi: AksiPengiriman; menangkap: boolean }) {
  const nama = p.driver ?? "Tanpa driver";
  if (!p.draf || menangkap) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground" title="Driver">
        <UserRound className="size-3.5 shrink-0" />
        <span className={cn("truncate", p.driver ? "font-medium text-foreground" : "italic")}>{nama}</span>
      </span>
    );
  }
  // Driver tersimpan yang tidak ada di daftar (disembunyikan dari dropdown) tetap tampil sebagai pilihan.
  const diluarDaftar = p.salesmanId != null && !aksi.drivers.some((d) => d.SalesmanID === p.salesmanId);
  return (
    <Select
      value={p.salesmanId ?? TANPA_DRIVER}
      disabled={aksi.sibuk}
      onValueChange={(v) => {
        const id = !v || v === TANPA_DRIVER ? null : v;
        if (id !== p.salesmanId) aksi.onGantiDriver(p, id);
      }}
    >
      <SelectTrigger
        size="sm"
        className="min-w-0 max-w-full gap-1 px-1.5 text-[11px]"
        aria-label="Driver"
        title="Ganti driver (bisa sampai Selesai Muat)"
      >
        <UserRound className="size-3.5 text-muted-foreground" />
        <SelectValue>
          {(v: string) => (v === TANPA_DRIVER ? "Tanpa driver" : (aksi.drivers.find((d) => d.SalesmanID === v)?.Name ?? p.driver ?? v))}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={TANPA_DRIVER}>Tanpa driver</SelectItem>
        {diluarDaftar && <SelectItem value={p.salesmanId as string}>{nama}</SelectItem>}
        {aksi.drivers.map((d) => (
          <SelectItem key={d.SalesmanID} value={d.SalesmanID}>
            {d.Name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** "10KG 120 · 5KG 40 → 140 kantong" — total setara 10 KG yang dipakai cek kapasitas. */
function RingkasMuatan({ pesanan }: { pesanan: KartuPesanan[] }) {
  const m = ringkasMuatan(pesanan);
  const bagian = [m.qty10 > 0 && `10KG ${angka(m.qty10)}`, m.qty5 > 0 && `5KG ${angka(m.qty5)}`].filter(Boolean);
  if (bagian.length === 0) return null;
  return (
    <p
      className="text-[11px] tabular-nums text-muted-foreground"
      title="Kantong setara 10 KG — 5 KG dihitung setengah kantong, sama dengan perhitungan kapasitas"
    >
      {bagian.join(" · ")} → <span className="font-semibold text-foreground">{angka(m.setara)} kantong</span>
    </p>
  );
}

function BarisPengiriman({
  p,
  aksi,
  aksiPengiriman,
  menangkap,
}: {
  p: PengirimanKendaraan;
  aksi: AksiKartu;
  aksiPengiriman: AksiPengiriman;
  menangkap: boolean;
}) {
  const terkunci = !p.draf;
  const jumlahCadangan = p.pesanan.filter((k) => k.cadangan).length;
  const wadah: WadahSeret = { jenis: "pengiriman", jadwalId: p.jadwalId, draf: p.draf };
  const terjauh = p.lokasiTerjauh ? [p.lokasiTerjauh.kecamatan, p.lokasiTerjauh.wilayah].filter(Boolean).join(", ") : null;
  return (
    <div className={cn("flex flex-col gap-2 px-3 py-2.5", terkunci && "bg-muted/40")}>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <span className="font-display text-base font-semibold tabular-nums">{formatTime(p.jam)}</span>
          <ChipTahap tahap={p.tahap} terkunci={terkunci} />
          <span className="ml-auto text-[11px] text-muted-foreground">
            {p.pesanan.length - jumlahCadangan} pesanan
            {jumlahCadangan > 0 && ` +${jumlahCadangan} cadangan`}
          </span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <PilihDriver p={p} aksi={aksiPengiriman} menangkap={menangkap} />
          {terjauh && (
            <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground" title="Drop terjauh dari pabrik">
              <MapPin className="size-3.5 shrink-0" />
              <span className="truncate">
                Terjauh: <span className="font-medium text-foreground">{terjauh}</span>
              </span>
            </span>
          )}
        </div>
        <div className={cn("flex flex-col gap-1", terkunci && "opacity-70")}>
          <BarKapasitas terisi={p.terisi} kapasitas={p.kapasitas} terkunci={terkunci} />
          <RingkasMuatan pesanan={p.pesanan} />
        </div>
      </div>
      <WadahLepas wadah={wadah} disabled={terkunci} className={cn("flex min-h-9 flex-col gap-1 p-0.5", terkunci && "opacity-70")}>
        {p.pesanan.map((k) => (
          <Kartu key={k.jadwalDetailId ?? k.salesOrderId} k={k} wadah={wadah} {...aksi} />
        ))}
        {p.pesanan.length === 0 && <p className="py-1 text-xs text-muted-foreground">Belum ada pesanan.</p>}
      </WadahLepas>
    </div>
  );
}

function BarisSlotBaru({ slot, sibuk, onHapus }: { slot: SlotBaru; sibuk: boolean; onHapus: () => void }) {
  const wadah: WadahSeret = { jenis: "baru", armadaId: slot.armadaId, jam: slot.jam };
  return (
    <div className="flex flex-col gap-2 px-3 py-2.5">
      <div className="flex items-center gap-2">
        <span className="font-display text-base font-semibold tabular-nums">{formatTime(slot.jam)}</span>
        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">Baru</span>
        <Button variant="ghost" size="icon" className="ml-auto size-6" aria-label="Batalkan pengiriman baru" disabled={sibuk} onClick={onHapus}>
          <X className="size-3.5" />
        </Button>
      </div>
      <WadahLepas wadah={wadah} disabled={false} className="flex min-h-9 items-center rounded-lg border border-dashed px-3 py-2">
        <p className="text-xs text-muted-foreground">Seret pesanan ke sini — pengiriman Draf dibuat saat pesanan pertama dimasukkan.</p>
      </WadahLepas>
    </div>
  );
}

function TambahPengiriman({ sibuk, onTambah }: { sibuk: boolean; onTambah: (hhmm: string) => void }) {
  const [buka, setBuka] = useState(false);
  const [jam, setJam] = useState("08:00");
  if (!buka) {
    return (
      <div className="px-3 py-2">
        <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs text-muted-foreground" disabled={sibuk} onClick={() => setBuka(true)}>
          <Plus className="size-3.5" />
          Pengiriman baru
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2">
      <span className="text-xs text-muted-foreground">Jam berangkat</span>
      <TimeInput value={jam} onChange={setJam} />
      <Button
        size="sm"
        className="h-8"
        onClick={() => {
          onTambah(jam);
          setBuka(false);
        }}
      >
        Tambah
      </Button>
      <Button variant="ghost" size="sm" className="h-8" onClick={() => setBuka(false)}>
        Batal
      </Button>
    </div>
  );
}

const KELAS_KARTU_KENDARAAN = "overflow-hidden rounded-xl border bg-card";

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "armada";

/**
 * Satu kartu grid = satu pengiriman nyata, dengan tombol Bagikan (salin/unduh
 * PNG, pola kartu Piutang Es Balok). Saat ekspor: pegangan seret, "+
 * Pengiriman baru" & tombol Bagikan disembunyikan (data-capture-hide), driver
 * tampil sebagai teks.
 */
function KartuPengiriman({
  k,
  p,
  tanggal,
  kepala,
  aksi,
  aksiPengiriman,
  ekor,
}: {
  k: KendaraanPapan;
  p: PengirimanKendaraan;
  tanggal: string;
  kepala: (kanan: ReactNode) => ReactNode;
  aksi: AksiKartu;
  aksiPengiriman: AksiPengiriman;
  ekor: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const [menangkap, setMenangkap] = useState(false);
  const [mengekspor, setMengekspor] = useState(false);

  async function tangkapPng(): Promise<Blob> {
    if (!ref.current) throw new Error("Kartu tidak ditemukan.");
    setMenangkap(true);
    // Tunggu React menerapkan tampilan ekspor (driver jadi teks) sebelum dibaca.
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    try {
      const node = ref.current;
      if (!node) throw new Error("Kartu tidak ditemukan.");
      const { toBlob } = await import("html-to-image");
      const bg = getComputedStyle(node).backgroundColor;
      const blob = await toBlob(node, {
        pixelRatio: 2,
        backgroundColor: bg,
        filter: (n) => !(n instanceof HTMLElement && n.dataset.captureHide === "true"),
      });
      if (!blob) throw new Error("Gagal membuat gambar.");
      return blob;
    } finally {
      setMenangkap(false);
    }
  }

  async function salin() {
    setMengekspor(true);
    try {
      const blob = await tangkapPng();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      toast.success("Gambar disalin ke clipboard.");
    } catch {
      toast.error("Gagal menyalin kartu ke clipboard.");
    } finally {
      setMengekspor(false);
    }
  }

  async function unduh() {
    setMengekspor(true);
    try {
      const blob = await tangkapPng();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `pengiriman-${slug(k.nama)}-${getWibTimeHHmm(new Date(p.jam)).replace(":", "")}-${tanggal}.png`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error("Gagal mengunduh kartu.");
    } finally {
      setMengekspor(false);
    }
  }

  const bagikan = (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            title="Bagikan"
            aria-label="Bagikan pengiriman"
            data-capture-hide="true"
            disabled={mengekspor}
          />
        }
      >
        {mengekspor ? <Loader2 className="size-3.5 animate-spin" /> : <Share2 className="size-3.5" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" data-capture-hide="true">
        <DropdownMenuItem onClick={salin}>
          <Copy className="size-3.5" />
          Salin
        </DropdownMenuItem>
        <DropdownMenuItem onClick={unduh}>
          <Download className="size-3.5" />
          Unduh
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <section ref={ref} className={KELAS_KARTU_KENDARAAN} aria-label={`${k.nama} ${formatTime(p.jam)}`}>
      {kepala(bagikan)}
      <BarisPengiriman p={p} aksi={aksi} aksiPengiriman={aksiPengiriman} menangkap={menangkap} />
      {ekor}
    </section>
  );
}

function BarisKendaraan({
  k,
  slot,
  tanggal,
  aksi,
  aksiPengiriman,
  onTambahSlot,
  onHapusSlot,
}: {
  k: KendaraanPapan;
  slot: SlotBaru[];
  tanggal: string;
  aksi: AksiKartu;
  aksiPengiriman: AksiPengiriman;
  onTambahSlot: (armadaId: number, hhmm: string) => void;
  onHapusSlot: (s: SlotBaru) => void;
}) {
  // Satu kartu grid per pengiriman (kendaraan yang sama tetap kartu terpisah);
  // "+ Pengiriman baru" ada di kartu terakhir kendaraan itu.
  const jumlah = k.pengiriman.length + slot.length;
  const kepala = (ke: number | null, kanan?: ReactNode) => (
    <header className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-3 py-2">
      <Truck className="size-4 shrink-0 text-muted-foreground" />
      <h3 className="truncate text-sm font-semibold">{k.nama}</h3>
      <ChipPlat plat={k.plat} />
      <span className="rounded bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground ring-1 ring-border">
        Kapasitas <span className="font-semibold text-foreground">{k.kapasitas != null ? angka(k.kapasitas) : "-"}</span>
      </span>
      <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">
        {ke == null ? "Belum ada pengiriman" : jumlah > 1 ? `Pengiriman ${ke} dari ${jumlah}` : "1 pengiriman"}
      </span>
      {kanan}
    </header>
  );
  const tambah = <TambahPengiriman sibuk={aksi.sibuk} onTambah={(hhmm) => onTambahSlot(k.armadaId, hhmm)} />;

  if (jumlah === 0) {
    return (
      <section className={KELAS_KARTU_KENDARAAN} aria-label={k.nama}>
        {kepala(null)}
        {tambah}
      </section>
    );
  }
  return (
    <>
      {k.pengiriman.map((p, i) => (
        <KartuPengiriman
          key={p.jadwalId}
          k={k}
          p={p}
          tanggal={tanggal}
          kepala={(kanan) => kepala(i + 1, kanan)}
          aksi={aksi}
          aksiPengiriman={aksiPengiriman}
          ekor={
            i + 1 === jumlah && (
              <div className="border-t" data-capture-hide="true">
                {tambah}
              </div>
            )
          }
        />
      ))}
      {slot.map((s, i) => (
        <section key={s.jam} className={KELAS_KARTU_KENDARAAN} aria-label={`${k.nama} ${formatTime(s.jam)}`}>
          {kepala(k.pengiriman.length + i + 1)}
          <BarisSlotBaru slot={s} sibuk={aksi.sibuk} onHapus={() => onHapusSlot(s)} />
          {k.pengiriman.length + i + 1 === jumlah && <div className="border-t">{tambah}</div>}
        </section>
      ))}
    </>
  );
}

function BarisBelumDijadwalkan({ daftar, aksi }: { daftar: KartuPesanan[]; aksi: AksiKartu }) {
  const total = daftar.reduce((t, k) => t + k.kantong, 0);
  const wadah: WadahSeret = { jenis: "belum" };
  return (
    <section className="col-span-full overflow-hidden rounded-xl border border-dashed bg-card" aria-label="Belum Dijadwalkan">
      <header className="flex flex-wrap items-center gap-2 border-b border-dashed bg-muted/30 px-3 py-2">
        <CircleDashed className="size-4 shrink-0 text-muted-foreground" />
        <h3 className="text-sm font-semibold">Belum Dijadwalkan</h3>
        <span className="rounded-full bg-background px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
          {daftar.length.toLocaleString("id-ID")}
        </span>
        <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">{angka(total)} kantong</span>
        <p className="w-full text-[11px] text-muted-foreground">Ambil Sendiri &amp; pesanan ber-DO tidak tampil di sini.</p>
      </header>
      <WadahLepas wadah={wadah} disabled={false} className="grid min-h-12 gap-1 p-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {daftar.map((k) => (
          <Kartu key={k.salesOrderId} k={k} wadah={wadah} {...aksi} />
        ))}
        {daftar.length === 0 && (
          <p className="col-span-full text-xs text-muted-foreground">Semua pesanan tanggal ini sudah dijadwalkan. Seret kartu ke sini untuk mengeluarkannya dari pengiriman.</p>
        )}
      </WadahLepas>
    </section>
  );
}

function PilihanPengiriman({ p, disabled, onPilih }: { p: PengirimanRingkas; disabled: boolean; onPilih: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onPilih}
      className="flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50"
    >
      <Truck className="size-4 shrink-0 text-muted-foreground" />
      <span className="font-medium">{p.armadaNama}</span>
      <span className="tabular-nums text-muted-foreground">{formatTime(p.jam)}</span>
      <span className="ml-auto text-xs tabular-nums text-muted-foreground">
        {p.kapasitas == null ? `${angka(p.terisi)} kantong · tanpa batas` : `${angka(p.terisi)}/${angka(p.kapasitas)} · sisa ${angka(p.kapasitas - p.terisi)}`}
      </span>
    </button>
  );
}

// Jam awal "Kirim di pengiriman berikutnya" = perkiraan kembali pengiriman
// terakhir kendaraan itu (dari server — jendela sibuk yang sama dengan aturan
// overlap, jadi jam ini tidak digabungkan ke pengiriman sebelumnya),
// dibulatkan ke atas 15 menit. Hanya bila perkiraan tidak tersedia: jam
// pengiriman terakhir/tujuan + 2 jam. null = jam itu lewat tanggal
// operasional papan (HH:mm-nya akan ditafsirkan ke hari yang salah) —
// tidak diisi, pengguna memilih sendiri.
function jamBerikutnyaAwal(data: DialogPenuh, papan: PapanKendaraan | null): string | null {
  const sah = (ms: number) => !papan || dalamTanggalOperasional(ms, papan.businessDate);
  const perkiraan = data.jamBerikutnya ? bulatkanKeAtas(Date.parse(data.jamBerikutnya), 15) : null;
  if (perkiraan != null) return sah(perkiraan) ? getWibTimeHHmm(new Date(perkiraan)) : null;
  const jamArmada = papan?.kendaraan.find((k) => k.armadaId === data.armadaId)?.pengiriman.map((p) => Date.parse(p.jam)) ?? [];
  const dasar = Math.max(Date.parse(data.jam) || 0, ...jamArmada.filter((t) => !Number.isNaN(t)));
  const cadangan = bulatkanKeAtas(dasar + 2 * 60 * 60 * 1000, 15);
  if (dasar <= 0 || cadangan == null) return "10:00";
  return sah(cadangan) ? getWibTimeHHmm(new Date(cadangan)) : null;
}

function DialogKapasitasPenuh({
  data,
  papan,
  sibuk,
  onPilih,
  onTutup,
}: {
  data: DialogPenuh | null;
  papan: PapanKendaraan | null;
  sibuk: boolean;
  onPilih: (tujuan: TujuanPindah) => void;
  onTutup: () => void;
}) {
  // "" = belum dipilih (perkiraan lewat tanggal operasional) — tombol nonaktif sampai jam dipilih.
  const [jam, setJam] = useState("10:00");
  const [lewatTanggal, setLewatTanggal] = useState(false);
  const [kunciJam, setKunciJam] = useState<string | null>(null);
  // Jam awal "pengiriman berikutnya" diisi ulang setiap dialog dibuka untuk pesanan/tujuan lain.
  const kunci = data ? `${data.salesOrderId}#${data.jam}#${data.keterangan}` : null;
  if (kunci !== kunciJam) {
    setKunciJam(kunci);
    if (data) {
      const awal = jamBerikutnyaAwal(data, papan);
      setJam(awal ?? "");
      setLewatTanggal(awal == null);
    }
  }
  const jamSah = /^\d{2}:\d{2}$/.test(jam);
  const kosong = !!data && data.pilihan.kendaraanSama.length === 0 && data.pilihan.jamSama.length === 0;
  return (
    <Dialog open={!!data} onOpenChange={(o) => !o && !sibuk && onTutup()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Kapasitas penuh</DialogTitle>
          <DialogDescription>
            {data?.keterangan} Pilih pengiriman lain untuk <span className="font-medium text-foreground">{data?.mitra}</span> — tidak ada yang
            diam-diam melebihi kapasitas.
          </DialogDescription>
        </DialogHeader>
        {data && (
          <div className="flex flex-col gap-4">
            {data.pilihan.kendaraanSama.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <p className="text-xs font-semibold text-muted-foreground">Pengiriman lain {data.armadaNama} yang masih muat</p>
                {data.pilihan.kendaraanSama.map((p) => (
                  <PilihanPengiriman key={p.jadwalId} p={p} disabled={sibuk} onPilih={() => onPilih({ jadwalId: p.jadwalId })} />
                ))}
              </div>
            )}
            {data.pilihan.jamSama.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <p className="text-xs font-semibold text-muted-foreground">Kendaraan lain di jam yang sama yang masih muat</p>
                {data.pilihan.jamSama.map((p) => (
                  <PilihanPengiriman key={p.jadwalId} p={p} disabled={sibuk} onPilih={() => onPilih({ jadwalId: p.jadwalId })} />
                ))}
              </div>
            )}
            {kosong && <p className="text-sm text-muted-foreground">Tidak ada pengiriman Draf lain yang masih muat.</p>}
            <div className="flex flex-col gap-1.5 rounded-lg border border-dashed p-3">
              <p className="text-xs font-semibold text-muted-foreground">Kirim di pengiriman berikutnya ({data.armadaNama})</p>
              <div className="flex flex-wrap items-center gap-2">
                <TimeInput value={jam} onChange={setJam} disabled={sibuk} />
                <Button
                  size="sm"
                  className="h-8"
                  disabled={sibuk || !papan || !jamSah}
                  onClick={() => {
                    if (!papan || !jamSah) return;
                    onPilih({ armadaId: data.armadaId, jam: resolveBusinessDateTime(papan.businessDate, jam).toISOString() });
                  }}
                >
                  {sibuk && <Loader2 className="size-4 animate-spin" />}
                  Kirim di jam ini
                </Button>
              </div>
              {lewatTanggal && !jamSah && (
                <p className="text-xs text-warning">
                  Perkiraan kembali kendaraan ini lewat tanggal operasional — pilih jamnya sendiri.
                </p>
              )}
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={sibuk} onClick={onTutup}>
            Batal
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function cariKartu(papan: PapanKendaraan, salesOrderId: string): { kartu: KartuPesanan; pengiriman: PengirimanKendaraan | null } | null {
  for (const k of papan.kendaraan) {
    for (const p of k.pengiriman) {
      const kartu = p.pesanan.find((x) => x.salesOrderId === salesOrderId);
      if (kartu) return { kartu, pengiriman: p };
    }
  }
  const kartu = papan.belumDijadwalkan.find((x) => x.salesOrderId === salesOrderId);
  return kartu ? { kartu, pengiriman: null } : null;
}

export function PemesananPapanKendaraan({ todayISO, drivers }: { todayISO: string; drivers: DriverOption[] }) {
  const [tanggal, setTanggal] = useState(todayISO);
  const [versi, setVersi] = useState(0);
  const kunci = `${tanggal}#${versi}`;
  const [hasil, setHasil] = useState<HasilMuat | null>(null);
  const [ganda, setGanda] = useState<{ kunci: string; baris: SalesOrderListRow[] } | null>(null);
  const [memuatGanda, setMemuatGanda] = useState<string | null>(null);
  // Tampilan optimis selama aksi berjalan; null = tampilkan data server.
  const [sementara, setSementara] = useState<PapanKendaraan | null>(null);
  const [sibuk, setSibuk] = useState(false);
  const [slot, setSlot] = useState<SlotBaru[]>([]);
  const [penuh, setPenuh] = useState<DialogPenuh | null>(null);
  const [diseret, setDiseret] = useState<DataKartu | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  useEffect(() => {
    let batal = false;
    const k = `${tanggal}#${versi}`;
    getPapanKendaraanAction(tanggal)
      .then((res) => {
        if (batal) return;
        setHasil(res.success ? { kunci: k, papan: res.data, error: null } : { kunci: k, papan: null, error: res.error });
        setSementara(null);
      })
      .catch(() => {
        if (batal) return;
        setHasil({ kunci: k, papan: null, error: "Gagal memuat papan kendaraan." });
        setSementara(null);
      });
    return () => {
      batal = true;
    };
  }, [tanggal, versi]);

  const memuat = hasil?.kunci !== kunci;
  // Saat memuat tanggal lain, papan lama tetap tampil (diredupkan) sampai data baru datang.
  const papanServer = hasil?.papan ?? null;
  const papan = sementara ?? papanServer;
  const slotHariIni = slot.filter((s) => s.businessDate === tanggal);

  const muatUlang = () => setVersi((v) => v + 1);

  async function bukaGanda(k: string) {
    setMemuatGanda(k);
    const res = await getBarisGandaAction(k).catch(() => null);
    setMemuatGanda(null);
    if (!res || !res.success) {
      toast.error(res && !res.success ? res.error : "Gagal memuat pesanan ganda.");
      return;
    }
    if (res.data.length < 2) {
      toast.info("Pesanan ini tidak lagi ganda.");
      muatUlang();
      return;
    }
    setGanda({ kunci: k, baris: res.data });
  }

  // Gagal → kartu kembali ke asal DAN data dimuat ulang: server bisa sudah
  // berubah sebagian (kompensasi pindah, urutan tersimpan sebagian, pengguna lain).
  function gagal(pesan: string) {
    setSementara(null);
    toast.error(pesan);
    muatUlang();
  }

  // Ubah qty yang menunggu dijalankan setelah pindah berhasil (pilihan dari dialog penuh karena qty).
  async function jalankanUbahQty(
    k: KartuPesanan,
    variant: KantongVariant,
    qty: number,
    info: { armadaId: number; armadaNama: string; jam: string } | null
  ): Promise<boolean> {
    setSibuk(true);
    const res = await ubahQtyPesananAction({ salesOrderId: k.salesOrderId, variant, qty }).catch(() => null);
    setSibuk(false);
    if (!res || !res.success) {
      gagal(res && !res.success ? res.error : "Gagal menyimpan qty.");
      return false;
    }
    if (res.data.hasil === "penuh") {
      if (info) {
        setPenuh({
          salesOrderId: k.salesOrderId,
          mitra: k.mitra,
          ...info,
          keterangan: `Qty baru tidak muat di pengiriman ${info.armadaNama} ${formatTime(info.jam)}.`,
          pilihan: res.data.pilihan,
          jamBerikutnya: res.data.jamBerikutnya,
          qtyTertunda: { variant, qty },
        });
      }
      muatUlang();
      return false;
    }
    toast.success("Qty tersimpan.");
    muatUlang();
    return true;
  }

  async function ubahQty(k: KartuPesanan, variant: KantongVariant, qty: number): Promise<boolean> {
    if (!papan || sibuk) return false;
    const letak = cariKartu(papan, k.salesOrderId);
    const p = letak?.pengiriman ?? null;
    return jalankanUbahQty(k, variant, qty, p ? { armadaId: p.armadaId, armadaNama: p.armadaNama, jam: p.jam } : null);
  }

  async function jalankanPindah(
    kartu: KartuPesanan,
    tujuan: TujuanPindah,
    info: { armadaId: number; armadaNama: string; jam: string; keterangan: string } | null,
    qtyTertunda: DialogPenuh["qtyTertunda"]
  ) {
    if (!papan) return;
    setSibuk(true);
    setSementara(papanSetelahPindah(papan, kartu, tujuan));
    // Pengiriman baru membawa tanggal operasional papan — server menolak jam di luar jendelanya.
    const tujuanKirim =
      typeof tujuan === "object" && "armadaId" in tujuan ? { ...tujuan, tanggal: papan.businessDate } : tujuan;
    const res = await pindahkanPesananAction({ salesOrderId: kartu.salesOrderId, tujuan: tujuanKirim }).catch(() => null);
    setSibuk(false);
    if (!res || !res.success) {
      gagal(res && !res.success ? res.error : "Gagal memindah pesanan.");
      return;
    }
    if (res.data.hasil === "penuh") {
      setSementara(null);
      setPenuh({
        salesOrderId: kartu.salesOrderId,
        mitra: kartu.mitra,
        armadaId: info?.armadaId ?? 0,
        armadaNama: info?.armadaNama ?? "",
        jam: info?.jam ?? new Date().toISOString(),
        keterangan: info?.keterangan ?? "Pengiriman tujuan tidak muat.",
        pilihan: res.data.pilihan,
        jamBerikutnya: res.data.jamBerikutnya,
        qtyTertunda,
      });
      return;
    }
    setPenuh(null);
    if (typeof tujuan === "object" && "armadaId" in tujuan) {
      setSlot((s) => s.filter((x) => !(x.businessDate === tanggal && x.armadaId === tujuan.armadaId && x.jam === tujuan.jam)));
    }
    if (qtyTertunda) {
      // Pindah dulu dengan qty lama (sudah muat), lalu qty baru diperiksa ulang di tujuan.
      const p = typeof tujuan === "object" && "jadwalId" in tujuan ? semuaPengiriman(papan).find((x) => x.jadwalId === tujuan.jadwalId) : null;
      const infoQty =
        p != null
          ? { armadaId: p.armadaId, armadaNama: p.armadaNama, jam: p.jam }
          : typeof tujuan === "object" && "armadaId" in tujuan
            ? { armadaId: tujuan.armadaId, armadaNama: info?.armadaNama ?? "", jam: tujuan.jam }
            : null;
      await jalankanUbahQty(kartu, qtyTertunda.variant, qtyTertunda.qty, infoQty);
      return;
    }
    muatUlang();
  }

  async function jalankanUrut(jadwalId: number, urutan: number[]) {
    if (!papan) return;
    setSibuk(true);
    setSementara(papanSetelahUrut(papan, jadwalId, urutan));
    const res = await aturUrutanDropAction(jadwalId, urutan).catch(() => null);
    setSibuk(false);
    if (!res || !res.success) {
      gagal(res && !res.success ? res.error : "Gagal menyimpan urutan drop.");
      return;
    }
    muatUlang();
  }

  function infoTujuan(tujuan: TujuanPindah, kartu: KartuPesanan) {
    if (!papan || tujuan === "belum") return null;
    if ("jadwalId" in tujuan) {
      const p = semuaPengiriman(papan).find((x) => x.jadwalId === tujuan.jadwalId);
      if (!p) return null;
      const muatan = p.kapasitas == null ? "" : ` (terisi ${angka(p.terisi)}/${angka(p.kapasitas)})`;
      return {
        armadaId: p.armadaId,
        armadaNama: p.armadaNama,
        jam: p.jam,
        keterangan: `${kartu.mitra} (${angka(kartu.kantong)} kantong) tidak muat di ${p.armadaNama} ${formatTime(p.jam)}${muatan}.`,
      };
    }
    const k = papan.kendaraan.find((x) => x.armadaId === tujuan.armadaId);
    return {
      armadaId: tujuan.armadaId,
      armadaNama: k?.nama ?? `Armada #${tujuan.armadaId}`,
      jam: tujuan.jam,
      keterangan: `${kartu.mitra} (${angka(kartu.kantong)} kantong) melebihi kapasitas ${k?.nama ?? "kendaraan"} untuk satu pengiriman.`,
    };
  }

  function onDragStart(e: DragStartEvent) {
    setDiseret((e.active.data.current as DataKartu | undefined) ?? null);
  }

  function onDragEnd(e: DragEndEvent) {
    setDiseret(null);
    if (sibuk) return;
    const sumber = e.active.data.current as DataKartu | undefined;
    const target = e.over?.data.current as DataTarget | undefined;
    if (!sumber) return;
    const pesananAsal =
      sumber.asal.jenis === "pengiriman" && papan
        ? (semuaPengiriman(papan).find((p) => p.jadwalId === (sumber.asal as { jadwalId: number }).jadwalId)?.pesanan ?? [])
        : [];
    const keputusan = putuskanSeret({
      kartu: sumber.kartu,
      asal: sumber.asal,
      tujuan: target?.wadah ?? null,
      atasSalesOrderId: target?.salesOrderId ?? null,
      pesananAsal,
    });
    if (keputusan.aksi === "abaikan") return;
    if (keputusan.aksi === "tolak") {
      toast.error(keputusan.pesan);
      return;
    }
    if (keputusan.aksi === "urut") {
      void jalankanUrut(keputusan.jadwalId, keputusan.urutanJadwalDetailIds);
      return;
    }
    void jalankanPindah(sumber.kartu, keputusan.tujuan, infoTujuan(keputusan.tujuan, sumber.kartu), null);
  }

  function pilihDariDialog(tujuan: TujuanPindah) {
    if (!penuh || !papan) return;
    const letak = cariKartu(papan, penuh.salesOrderId);
    if (!letak) {
      setPenuh(null);
      toast.error("Pesanan sudah tidak ada di papan — muat ulang.");
      muatUlang();
      return;
    }
    const info = infoTujuan(tujuan, letak.kartu);
    void jalankanPindah(letak.kartu, tujuan, info ?? { armadaId: penuh.armadaId, armadaNama: penuh.armadaNama, jam: penuh.jam, keterangan: penuh.keterangan }, penuh.qtyTertunda);
  }

  async function gantiDriver(p: PengirimanKendaraan, salesmanId: string | null) {
    if (!papan || sibuk) return;
    setSibuk(true);
    const nama = salesmanId == null ? null : (drivers.find((d) => d.SalesmanID === salesmanId)?.Name ?? salesmanId);
    setSementara(ubahPengiriman(papan, (x) => (x.jadwalId === p.jadwalId ? { ...x, salesmanId, driver: nama } : x)));
    const res = await ubahDriverPengirimanAction(p.jadwalId, salesmanId).catch(() => null);
    setSibuk(false);
    if (!res || !res.success) {
      gagal(res && !res.success ? res.error : "Gagal menyimpan driver.");
      return;
    }
    toast.success(salesmanId == null ? "Driver dikosongkan." : `Driver diganti ke ${nama}.`);
    muatUlang();
  }

  function tambahSlot(armadaId: number, hhmm: string) {
    const jam = resolveBusinessDateTime(tanggal, hhmm);
    if (Number.isNaN(jam.getTime())) return;
    const iso = jam.toISOString();
    setSlot((s) =>
      s.some((x) => x.businessDate === tanggal && x.armadaId === armadaId && x.jam === iso) ? s : [...s, { businessDate: tanggal, armadaId, jam: iso }]
    );
  }

  const jumlahPengiriman = papan?.kendaraan.reduce((t, k) => t + k.pengiriman.length, 0) ?? 0;
  const kendaraanTerpakai = papan?.kendaraan.filter((k) => k.pengiriman.length > 0).length ?? 0;
  const aksi: AksiKartu = { sibuk: sibuk || memuat, onGanda: bukaGanda, onUbahQty: ubahQty };
  const aksiPengiriman: AksiPengiriman = { sibuk: sibuk || memuat, drivers, onGantiDriver: (p, id) => void gantiDriver(p, id) };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center rounded-lg border bg-background">
          <Button variant="ghost" size="icon" className="size-8" aria-label="Hari sebelumnya" onClick={() => setTanggal((t) => shiftDateISO(t, -1))}>
            <ChevronLeft className="size-4" />
          </Button>
          <input
            type="date"
            value={tanggal}
            onChange={(e) => e.target.value && setTanggal(e.target.value)}
            className="h-8 bg-transparent px-1 text-sm tabular-nums outline-none"
            aria-label="Tanggal operasional"
          />
          <Button variant="ghost" size="icon" className="size-8" aria-label="Hari berikutnya" onClick={() => setTanggal((t) => shiftDateISO(t, 1))}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
        {tanggal !== todayISO && (
          <Button variant="outline" size="sm" className="h-8" onClick={() => setTanggal(todayISO)}>
            Hari ini
          </Button>
        )}
        <Button variant="ghost" size="icon" className="size-8" aria-label="Muat ulang" disabled={memuat || sibuk} onClick={muatUlang}>
          {memuat || sibuk ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
        </Button>
        {papan && !memuat && (
          <p className="text-xs text-muted-foreground">
            {formatDateWib(papan.businessDate)} · {kendaraanTerpakai} kendaraan · {jumlahPengiriman} pengiriman ·{" "}
            {papan.belumDijadwalkan.length} belum dijadwalkan
          </p>
        )}
        {memuatGanda && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Memuat pesanan ganda" />}
      </div>

      {hasil?.error && !memuat && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{hasil.error}</p>
      )}

      {!papan && memuat && (
        <div className="relative flex flex-col overflow-hidden rounded-lg border">
          <div className="absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-primary/15">
            <div className="h-full w-1/3 animate-indeterminate rounded-full bg-primary" />
          </div>
          <p className="py-8 text-center text-sm text-muted-foreground">Memuat data...</p>
        </div>
      )}

      {papan && (
        <DndContext sensors={sensors} collisionDetection={deteksiTabrakan} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDiseret(null)}>
          <div className={cn("grid items-start gap-3 transition-opacity md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4", memuat && !sementara && "pointer-events-none opacity-50")}>
            {papan.kendaraan.map((k) => (
              <BarisKendaraan
                key={k.armadaId}
                k={k}
                slot={slotHariIni.filter((s) => s.armadaId === k.armadaId)}
                tanggal={papan.businessDate}
                aksi={aksi}
                aksiPengiriman={aksiPengiriman}
                onTambahSlot={tambahSlot}
                onHapusSlot={(s) => setSlot((daftar) => daftar.filter((x) => x !== s))}
              />
            ))}
            {papan.kendaraan.length === 0 && (
              <p className="col-span-full rounded-lg border py-6 text-center text-sm text-muted-foreground">Tidak ada kendaraan.</p>
            )}
            <BarisBelumDijadwalkan daftar={papan.belumDijadwalkan} aksi={aksi} />
          </div>
          <DragOverlay dropAnimation={null}>
            {diseret && (
              <div className={cn(KELAS_KARTU, "cursor-grabbing shadow-lg ring-2 ring-primary/40")}>
                <IsiKartu
                  k={diseret.kartu}
                  belum={diseret.asal.jenis === "belum"}
                  bisaEdit={false}
                  sibuk
                  onGanda={() => {}}
                  onUbahQty={async () => false}
                  pegangan={<GripVertical className="size-3.5 shrink-0 text-muted-foreground" />}
                />
              </div>
            )}
          </DragOverlay>
        </DndContext>
      )}

      <DialogKapasitasPenuh data={penuh} papan={papan} sibuk={sibuk} onPilih={pilihDariDialog} onTutup={() => setPenuh(null)} />

      <PemesananGandaPopup
        kunci={ganda?.kunci ?? null}
        baris={ganda?.baris ?? []}
        onSelesai={(berubah) => {
          setGanda(null);
          if (berubah) muatUlang();
        }}
      />
    </div>
  );
}

