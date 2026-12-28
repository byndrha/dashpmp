"use client";

// Tampilan Kendaraan /mkesindo/pemesanan (spec 2026-11-30 "C"):
// - atas: baris "Belum masuk pengiriman" (SO tanpa pengiriman & tanpa DO),
//   berderet menyamping, bisa diseret ke kartu pengiriman;
// - grid satu kartu per pengiriman (Jadwal), urut jam berangkat lalu nama
//   kendaraan, dengan bar kapasitas, driver, tahap, drop terjauh, Bagikan
//   (pojok kiri atas; salin/unduh PNG) dan "+ Tambah pesanan";
// - tiap pesanan: nama, qty, no. SO, Wilayah | Kecamatan.
// Edit langsung sampai Selesai Muat (Status Draft — termasuk Mulai Muat):
// - seret kartu (pegangan ⠿) antar pengiriman, dari/ke Belum masuk
//   pengiriman, atau ke slot "Pengiriman baru"; di dalam satu pengiriman =
//   urutan drop (aturan Validasi Rute: muatan cadangan tanpa nomor, di akhir);
// - qty jual diketik langsung di kartu (simpan saat blur/Enter);
// - kapasitas MEMBLOKIR: server menjawab "penuh" + pilihan → dialog.
// Selesai Muat/Terbit tampil terkunci. Setiap aksi berhasil → data dimuat
// ulang (getPapanKendaraanAction) supaya dua pengguna melihat keadaan yang
// sama; gagal → kartu kembali ke asal + toast.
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
  ArrowRightLeft,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Copy,
  Download,
  GripVertical,
  Loader2,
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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

/** Jendela kartu Terlambat (sama dengan HARI_TERLAMBAT di queries/papan-kendaraan.ts). */
const HARI_TERLAMBAT_UI = 7;
const tanggalPendek = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "short" });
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
  const terlambat = (tanpa.terlambat ?? []).filter((k) => k.salesOrderId !== kartu.salesOrderId);
  if (tujuan === "belum") {
    // Kartu Terlambat tetap di kelompoknya; kartu lain kembali ke Belum Dijadwalkan.
    const kembali = { ...kartu, jadwalDetailId: null, nomorDrop: null, urutan: null };
    return kartu.terlambatDari
      ? { ...tanpa, belumDijadwalkan: belum, terlambat: [...terlambat, kembali] }
      : { ...tanpa, belumDijadwalkan: [...belum, kembali], terlambat };
  }
  if ("jadwalId" in tujuan) {
    const masuk = ubahPengiriman({ ...tanpa, belumDijadwalkan: belum, terlambat }, (p) =>
      p.jadwalId === tujuan.jadwalId ? nomoriUlang({ ...p, pesanan: [...p.pesanan, kartu] }) : p
    );
    return masuk;
  }
  return { ...tanpa, belumDijadwalkan: belum, terlambat };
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
    <span className="ml-0.5 shrink-0 rounded bg-black px-1 py-0.5 text-[10px] font-semibold tabular-nums whitespace-nowrap text-white ring-1 ring-white/15">
      {plat}
    </span>
  );
}

function BarKapasitas({ p, terkunci }: { p: PengirimanKendaraan; terkunci: boolean }) {
  const { terisi } = p;
  const kapasitas = p.kapasitas ?? 0;
  const m = ringkasMuatan(p.pesanan);
  const ada = kapasitas > 0;
  const rasio = ada ? terisi / kapasitas : 0;
  const lebih = rasio > 1;
  const penuh = !lebih && ada && rasio >= 1;
  const jumlahCadangan = p.pesanan.filter((k) => k.cadangan).length;
  return (
    <div
      className="flex flex-col gap-1.5"
      title="Kantong setara 10 KG — 5 KG dihitung setengah kantong, sama dengan perhitungan kapasitas"
    >
      <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
        <span className="font-medium text-foreground/80">
          {p.pesanan.length - jumlahCadangan} pesanan
          {jumlahCadangan > 0 && ` · ${jumlahCadangan} cadangan`}
        </span>
        {lebih && <span className="font-semibold text-destructive">lebih {angka(terisi - kapasitas)}</span>}
        {penuh && <span className="font-semibold text-warning">penuh</span>}
        {ada && !lebih && !penuh && <span className="text-foreground/75">sisa {angka(kapasitas - terisi)}</span>}
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-foreground/10">
        <div
          className={cn(
            "h-full rounded-full",
            terkunci ? "bg-foreground/40" : lebih ? "bg-destructive" : penuh ? "bg-warning" : "bg-primary"
          )}
          style={{ width: `${ada ? Math.min(100, Math.max(0, rasio * 100)) : 0}%` }}
        />
      </div>
      {/* Total turun ke baris berikutnya (tetap rata kanan) bila chip kemasan tidak menyisakan tempat. */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex shrink-0 items-center gap-1">
          {m.qty10 > 0 && (
            <span className="rounded bg-foreground/10 px-1.5 py-0.5 text-[10px] tabular-nums text-foreground/75">
              10KG <span className="font-semibold text-foreground">{angka(m.qty10)}</span>
            </span>
          )}
          {m.qty5 > 0 && (
            <span
              className="inline-flex items-center gap-1 rounded bg-foreground/10 px-1.5 py-0.5 text-[10px] tabular-nums text-foreground/75"
              title={`5 KG ${angka(m.qty5)} kantong = ${setara5(m.qty5)} (5 KG dihitung setengah)`}
            >
              5KG <span className="font-semibold text-foreground">{angka(m.qty5)}</span>
              <ArrowRightLeft className="size-3 text-foreground/60" aria-label="dikonversi ke" />
              <span className="font-semibold text-foreground">{angka(m.qty5 / 2)}</span>
              <span>10KG</span>
            </span>
          )}
        </div>
        <span className="ml-auto shrink-0 text-xs whitespace-nowrap tabular-nums text-foreground/75">
          <span className="text-sm font-semibold text-foreground">{angka(terisi)}</span>
          {ada ? ` / ${angka(kapasitas)}` : " · tanpa batas"} kantong
        </span>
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
  bonus = 0,
  onSimpan,
}: {
  label: string;
  nilai: number;
  disabled: boolean;
  /** Alasan qty tidak bisa diubah di sini (mis. > 1 baris jual) — input hanya-baca. */
  terkunci?: string | null;
  /** Tooltip tambahan (mis. setara kantong 10 KG untuk 5 KG). */
  petunjuk?: string;
  /** Kantong bonus kemasan ini — tampil "+ n" di belakang input. */
  bonus?: number;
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
      className="inline-flex items-center gap-1 rounded bg-foreground/10 px-1.5 py-0.5 text-[10px] text-foreground/75"
      title={[terkunci, petunjuk, bonus > 0 && `bonus ${angka(bonus)}`].filter(Boolean).join(" — ") || undefined}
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
      {bonus > 0 && <span className="font-semibold tabular-nums text-primary">+ {angka(bonus)}</span>}
    </label>
  );
}

/** Chip qty hanya-baca: [10KG 40 + 3] — "+ n" = kantong bonus kemasan itu. */
function ChipQty({ label, utama, bonus, petunjuk }: { label: string; utama: number; bonus: number; petunjuk?: string }) {
  return (
    <span
      className="rounded bg-foreground/10 px-1.5 py-0.5 text-[10px] tabular-nums text-foreground/75"
      title={[petunjuk, bonus > 0 && `bonus ${angka(bonus)}`].filter(Boolean).join(" — ") || undefined}
    >
      {label}{" "}
      {/* Seluruhnya bonus (mis. Complimentary): cukup angka bonus, tanpa "0 +". */}
      {utama > 0 && <span className="font-semibold text-foreground">{angka(utama)}</span>}
      {bonus > 0 && (
        <span className="font-semibold text-primary">
          {utama > 0 && " "}+ {angka(bonus)}
        </span>
      )}
    </span>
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
  const lokasi = k.cadangan ? "" : [k.wilayah, k.kecamatan].filter(Boolean).join(" | ");
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <div className="flex min-w-0 flex-1 basis-24 items-center gap-1.5">
          {pegangan}
          {/* Nomor drop sama dengan Validasi Rute: muatan cadangan tanpa nomor, ikon paket. */}
          {k.nomorDrop != null && (
            <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground/10 text-[10px] font-semibold tabular-nums text-foreground/85">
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
          {k.terlambatDari && (
            <span
              className="rounded bg-destructive/15 px-1.5 py-0.5 text-[10px] font-semibold text-destructive"
              title={`Tanggal kirim ${tanggalPendek(k.terlambatDari)} sudah lewat — belum masuk pengiriman`}
            >
              Terlambat · {tanggalPendek(k.terlambatDari)}
            </span>
          )}
          {gandaKunci && <ChipGanda onClick={() => onGanda(gandaKunci)} />}
          {k.sumber === "MARKETING" && (
            <span
              className="rounded bg-chart-2/15 px-1.5 py-0.5 text-xs font-semibold text-chart-2"
              title="Dibuat marketing dari Aplikasi Marketing"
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
              className="rounded bg-foreground/10 px-1.5 py-0.5 text-[10px] font-medium text-foreground/75"
              title="Mitra Cadangan (stok es gratis) — muatan cadangan, bukan tujuan antar"
            >
              Cadangan
            </span>
          )}
          {belum && k.jamDiminta && (
            <span className="rounded bg-foreground/10 px-1.5 py-0.5 text-[10px] tabular-nums text-foreground/75" title="Jam kirim yang diminta">
              minta {formatTime(k.jamDiminta)}
            </span>
          )}
          {/* Kolom qty tetap: 5 KG di kiri, slot 10 KG selalu paling kanan (lebar
              minimum tetap, kosong bila tidak ada 10 KG) — chip 5 KG antarbaris sejajar. */}
          {input5 ? (
            <InputQty
              key={`5:${k.qtyJual5}`}
              label="5KG"
              nilai={k.qtyJual5 as number}
              disabled={sibuk}
              terkunci={k.barisJual5 > 1 ? PESAN_QTY_BARIS_JAMAK : null}
              petunjuk={setara5(k.qty5)}
              bonus={k.bonus5}
              onSimpan={(qty) => onUbahQty(k, "5kg", qty)}
            />
          ) : (
            k.qty5 > 0 && <ChipQty label="5KG" utama={k.utama5} bonus={k.bonus5} petunjuk={setara5(k.qty5)} />
          )}
          {(input10 || input5 || k.qty10 > 0 || k.qty5 > 0) && (
            <span className={cn("inline-flex justify-end", bisaEdit ? "min-w-[5.5rem]" : "min-w-[3.75rem]")}>
              {input10 ? (
                <InputQty
                  key={`10:${k.qtyJual10}`}
                  label="10KG"
                  nilai={k.qtyJual10 as number}
                  disabled={sibuk}
                  terkunci={k.barisJual10 > 1 ? PESAN_QTY_BARIS_JAMAK : null}
                  bonus={k.bonus10}
                  onSimpan={(qty) => onUbahQty(k, "10kg", qty)}
                />
              ) : (
                k.qty10 > 0 && <ChipQty label="10KG" utama={k.utama10} bonus={k.bonus10} />
              )}
            </span>
          )}
        </div>
      </div>
      {/* Baris kedua: nomor SO + Wilayah | Kecamatan tujuan. */}
      <div className="flex min-w-0 items-center gap-1.5 text-[10px] text-foreground/70">
        <span className="shrink-0 font-mono tabular-nums" title="Nomor SO">
          {k.voucherNo}
        </span>
        {lokasi && (
          <span className="min-w-0 truncate" title={`Wilayah | Kecamatan: ${lokasi}`}>
            · {lokasi}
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
      className={cn(
        KELAS_KARTU,
        k.sumber === "MARKETING" && "border-l-2 border-chart-2",
        seret.isDragging && "opacity-40",
        sisip && "ring-2 ring-primary"
      )}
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
  /** SO yang belum masuk pengiriman mana pun (pilihan "+ Tambah pesanan"). */
  belum: KartuPesanan[];
  onTambahPesanan: (kartu: KartuPesanan, tujuan: TujuanPindah) => void;
}

// Warna chip tahap; ikon gembok = sudah Selesai Muat (Terbit) — tidak bisa diubah lagi.
const GAYA_TAHAP: Record<TahapPengiriman, { kelas: string; judul: string }> = {
  Draf: { kelas: "bg-warning/20 text-warning", judul: "Draf — belum mulai muat" },
  "Mulai Muat": {
    kelas: "bg-sky-500/20 text-sky-800 dark:text-sky-200",
    judul: "Sedang dimuat — masih bisa diubah sampai Selesai Muat",
  },
  "Selesai Muat": {
    kelas: "bg-violet-500/20 text-violet-800 dark:text-violet-200",
    judul: "Sudah Selesai Muat / DO terbit — tidak bisa diubah",
  },
  Pengiriman: { kelas: "bg-primary/20 text-primary", judul: "Kendaraan sudah berangkat — pengiriman berjalan" },
  Terkirim: {
    kelas: "bg-emerald-500/20 text-emerald-800 dark:text-emerald-200",
    judul: "Semua drop sudah diselesaikan driver",
  },
};

function ChipTahap({ tahap, terkunci }: { tahap: TahapPengiriman; terkunci: boolean }) {
  const gaya = GAYA_TAHAP[tahap];
  return (
    <span
      className={cn("inline-flex items-center gap-1 rounded px-1 py-0.5 text-[10px] font-semibold whitespace-nowrap", gaya.kelas)}
      title={terkunci ? `${gaya.judul} (terkunci)` : gaya.judul}
    >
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
      <span className={cn("block truncate", p.driver ? "font-medium text-foreground" : "italic text-foreground/70")} title="Driver">
        {nama}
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
        className="h-7 w-full min-w-0 gap-1 px-2 text-xs font-medium"
        aria-label="Driver"
        title="Ganti driver (bisa sampai Selesai Muat)"
      >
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
  const wadah: WadahSeret = { jenis: "pengiriman", jadwalId: p.jadwalId, draf: p.draf };
  const terjauh = p.lokasiTerjauh ? [p.lokasiTerjauh.wilayah, p.lokasiTerjauh.kecamatan].filter(Boolean).join(", ") : null;
  return (
    <div className="flex flex-col gap-3 px-3 py-3">
      <div className="flex min-w-0 items-center gap-3 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <UserRound className="size-3.5 shrink-0 text-foreground/70" aria-label="Driver" />
          <PilihDriver p={p} aksi={aksiPengiriman} menangkap={menangkap} />
        </div>
        {terjauh && (
          <div className="flex min-w-0 max-w-[55%] items-center gap-1" title={`Drop terjauh dari pabrik: ${terjauh}`}>
            <MapPin className="size-3.5 shrink-0 text-foreground/70" aria-label="Drop terjauh" />
            <span className="truncate font-medium">{terjauh}</span>
          </div>
        )}
      </div>
      <BarKapasitas p={p} terkunci={terkunci} />
      <WadahLepas wadah={wadah} disabled={terkunci} className="-mx-0.5 flex min-h-9 flex-col gap-1 p-0.5">
        {p.pesanan.map((k) => (
          <Kartu key={k.jadwalDetailId ?? k.salesOrderId} k={k} wadah={wadah} {...aksi} />
        ))}
        {p.pesanan.length === 0 && <p className="py-1 text-xs text-foreground/70">Belum ada pesanan.</p>}
      </WadahLepas>
    </div>
  );
}

function BarisSlotBaru({ slot, sibuk, onHapus }: { slot: SlotBaru; sibuk: boolean; onHapus: () => void }) {
  const wadah: WadahSeret = { jenis: "baru", armadaId: slot.armadaId, jam: slot.jam };
  return (
    <div className="flex flex-col gap-3 px-3 py-3">
      <div className="flex items-center gap-2">
        <span className="text-xs text-foreground/75">Pengiriman baru (belum tersimpan)</span>
        <Button variant="ghost" size="icon" className="ml-auto size-6" aria-label="Batalkan pengiriman baru" disabled={sibuk} onClick={onHapus}>
          <X className="size-3.5" />
        </Button>
      </div>
      <WadahLepas wadah={wadah} disabled={false} className="flex min-h-9 items-center rounded-lg border border-dashed px-3 py-2">
        <p className="text-xs text-foreground/70">Seret pesanan ke sini — pengiriman Draf dibuat saat pesanan pertama dimasukkan.</p>
      </WadahLepas>
    </div>
  );
}

/** "+ Pengiriman baru" di bilah atas: pilih kendaraan & jam berangkat → slot kartu baru (draf dibuat saat pesanan pertama masuk). */
function TambahPengirimanBaru({
  kendaraan,
  sibuk,
  onTambah,
}: {
  kendaraan: KendaraanPapan[];
  sibuk: boolean;
  onTambah: (armadaId: number, hhmm: string) => void;
}) {
  const [buka, setBuka] = useState(false);
  const [armadaId, setArmadaId] = useState<string>("");
  const [jam, setJam] = useState("08:00");
  const pilihan = kendaraan.filter((k) => k.kapasitas != null || k.pengiriman.length > 0 || k.plat != null);
  const jamSah = /^\d{2}:\d{2}$/.test(jam);
  return (
    <Popover open={buka} onOpenChange={setBuka}>
      <PopoverTrigger render={<Button variant="outline" size="sm" className="h-8 gap-1" disabled={sibuk} />}>
        <Plus className="size-4" />
        Pengiriman baru
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 gap-3 p-3">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Kendaraan</span>
          <Select value={armadaId} onValueChange={(v) => setArmadaId(v ?? "")}>
            <SelectTrigger size="sm" className="w-full" aria-label="Kendaraan">
              <SelectValue placeholder="Pilih kendaraan">
                {(v: string) => pilihan.find((k) => String(k.armadaId) === v)?.nama ?? "Pilih kendaraan"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {pilihan.map((k) => (
                <SelectItem key={k.armadaId} value={String(k.armadaId)}>
                  {k.nama}
                  {k.plat ? ` · ${k.plat}` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Jam berangkat</span>
          <TimeInput value={jam} onChange={setJam} />
        </div>
        <Button
          size="sm"
          disabled={!armadaId || !jamSah}
          onClick={() => {
            onTambah(Number(armadaId), jam);
            setBuka(false);
          }}
        >
          Tambah
        </Button>
        <p className="text-[11px] text-muted-foreground">Pengiriman Draf baru dibuat saat pesanan pertama dimasukkan.</p>
      </PopoverContent>
    </Popover>
  );
}

/**
 * "+ Tambah pesanan" di kartu pengiriman yang masih bisa diubah (sebelum
 * Selesai Muat): pilih dari SO yang belum ada di pengiriman mana pun & belum
 * ber-DO (= daftar Belum Dijadwalkan). Jalurnya sama dengan seret (kapasitas
 * tetap memblokir lewat dialog penuh).
 */
function TambahPesanan({ tujuan, aksi }: { tujuan: TujuanPindah; aksi: AksiPengiriman }) {
  const [buka, setBuka] = useState(false);
  const [cari, setCari] = useState("");
  const q = cari.trim().toLowerCase();
  const daftar = aksi.belum.filter(
    (k) => !k.soTerhapus && (!q || [k.mitra, k.voucherNo, k.wilayah, k.kecamatan].some((x) => x?.toLowerCase().includes(q)))
  );
  return (
    <div className="px-3 py-2" data-capture-hide="true">
      <Popover
        open={buka}
        onOpenChange={(o) => {
          setBuka(o);
          if (!o) setCari("");
        }}
      >
        <PopoverTrigger
          render={<Button variant="ghost" size="sm" className="h-7 gap-1 text-xs text-muted-foreground" disabled={aksi.sibuk} />}
        >
          <Plus className="size-3.5" />
          Tambah pesanan
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 gap-2 p-2">
          <input
            type="text"
            value={cari}
            onChange={(e) => setCari(e.target.value)}
            placeholder="Cari mitra, no. SO, wilayah…"
            className="h-8 rounded-md border bg-background px-2 text-sm outline-none focus:ring-1 focus:ring-primary"
            aria-label="Cari pesanan"
          />
          <div className="flex max-h-72 flex-col gap-1 overflow-y-auto">
            {daftar.map((k) => {
              const lokasi = k.cadangan ? "" : [k.wilayah, k.kecamatan].filter(Boolean).join(" | ");
              const qty = [k.qty10 > 0 && `10KG ${angka(k.qty10)}`, k.qty5 > 0 && `5KG ${angka(k.qty5)}`].filter(Boolean).join(" · ");
              return (
                <button
                  key={k.salesOrderId}
                  type="button"
                  className="flex flex-col gap-0.5 rounded-md border px-2 py-1.5 text-left text-xs hover:bg-muted"
                  onClick={() => {
                    setBuka(false);
                    setCari("");
                    aksi.onTambahPesanan(k, tujuan);
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium">{k.mitra}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{qty}</span>
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5 text-[10px] text-muted-foreground">
                    <span className="shrink-0 font-mono">{k.voucherNo}</span>
                    {lokasi && <span className="min-w-0 truncate">· {lokasi}</span>}
                    {k.jamDiminta && <span className="ml-auto shrink-0 tabular-nums">minta {formatTime(k.jamDiminta)}</span>}
                  </span>
                </button>
              );
            })}
            {daftar.length === 0 && (
              <p className="px-1 py-2 text-xs text-muted-foreground">
                {aksi.belum.length === 0 ? "Semua pesanan tanggal ini sudah masuk pengiriman." : "Tidak ada yang cocok."}
              </p>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

const KELAS_KARTU_KENDARAAN = "overflow-hidden rounded-xl border bg-card";

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "armada";

/** Kepala kartu: jam berangkat, kendaraan + plat; tahap pengiriman (atau penanda "Baru") di kanan. */
function KepalaKendaraan({ k, jam, kanan }: { k: KendaraanPapan; jam: string; kanan?: ReactNode }) {
  return (
    <header className="flex items-center gap-1 border-b bg-muted/50 px-2.5 py-2">
      <span className="mr-0.5 shrink-0 font-display text-sm font-semibold leading-none tabular-nums">{formatTime(jam)}</span>
      <Truck className="size-3.5 shrink-0 text-foreground/70" />
      <h3 className="shrink-0 text-sm font-semibold whitespace-nowrap" title={k.plat ? `${k.nama} · ${k.plat}` : k.nama}>
        {k.nama}
      </h3>
      {/* Plat tampil hanya bila muat utuh: tidak muat → terbungkus ke baris kedua yang
          terpotong (h-5 + overflow-hidden). Tetap ada di tooltip nama. */}
      <span className="flex h-5 min-w-0 flex-1 flex-wrap items-center overflow-hidden">
        <span className="h-5 w-0" aria-hidden />
        <ChipPlat plat={k.plat} />
      </span>
      {kanan && <div className="ml-auto flex shrink-0 items-center">{kanan}</div>}
    </header>
  );
}

/**
 * Satu kartu grid = satu pengiriman nyata, dengan tombol Bagikan menonjol di
 * pojok kanan atas (salin/unduh PNG, pola kartu Piutang Es Balok). Saat ekspor: pegangan
 * seret, "+ Tambah pesanan" & tombol Bagikan disembunyikan (data-capture-hide),
 * driver tampil sebagai teks.
 */
function KartuPengiriman({
  k,
  p,
  tanggal,
  aksi,
  aksiPengiriman,
}: {
  k: KendaraanPapan;
  p: PengirimanKendaraan;
  tanggal: string;
  aksi: AksiKartu;
  aksiPengiriman: AksiPengiriman;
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
            variant="outline"
            size="icon"
            className="absolute -top-2 -right-2 z-10 size-6 rounded-full bg-background shadow-sm"
            title="Bagikan"
            aria-label="Bagikan pengiriman"
            data-capture-hide="true"
            disabled={mengekspor}
          />
        }
      >
        {mengekspor ? <Loader2 className="size-3 animate-spin" /> : <Share2 className="size-3" />}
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
    // Bagikan menonjol di pojok kanan atas, di luar kartu (pola Piutang Es
    // Balok) — wadah relative di luar section (overflow-hidden) supaya tidak
    // terpotong dan tidak ikut tertangkap gambar.
    <div className="relative">
      {bagikan}
    <section ref={ref} className={cn(KELAS_KARTU_KENDARAAN, !p.draf && "bg-muted/30")} aria-label={`${k.nama} ${formatTime(p.jam)}`}>
      <KepalaKendaraan k={k} jam={p.jam} kanan={<ChipTahap tahap={p.tahap} terkunci={!p.draf} />} />
      <BarisPengiriman p={p} aksi={aksi} aksiPengiriman={aksiPengiriman} menangkap={menangkap} />
      {p.draf && (
        <div className="border-t" data-capture-hide="true">
          <TambahPesanan tujuan={{ jadwalId: p.jadwalId }} aksi={aksiPengiriman} />
        </div>
      )}
    </section>
    </div>
  );
}

/**
 * Baris Belum Dijadwalkan di atas papan: SO yang belum ada di pengiriman mana
 * pun & belum ber-DO, berderet menyamping (gulir ke kanan). Seret ke kartu
 * pengiriman untuk memasukkan; seret kartu pengiriman ke sini untuk
 * mengeluarkannya.
 */
function BarisBelumDijadwalkan({ daftar, terlambat, aksi }: { daftar: KartuPesanan[]; terlambat: KartuPesanan[]; aksi: AksiKartu }) {
  const total = daftar.reduce((t, k) => t + k.kantong, 0);
  const wadah: WadahSeret = { jenis: "belum" };
  return (
    <section className="overflow-hidden rounded-xl border border-dashed bg-card" aria-label="Belum Dijadwalkan">
      <header className="flex flex-wrap items-center gap-2 border-b border-dashed bg-muted/30 px-3 py-2">
        <CircleDashed className="size-4 shrink-0 text-muted-foreground" />
        <h3 className="text-sm font-semibold">Belum masuk pengiriman</h3>
        <span className="rounded-full bg-background px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
          {daftar.length.toLocaleString("id-ID")}
        </span>
        <span className="text-[11px] tabular-nums text-muted-foreground">{angka(total)} kantong</span>
        {terlambat.length > 0 && (
          <span
            className="rounded-full bg-destructive/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-destructive"
            title={`Pesanan ${HARI_TERLAMBAT_UI} hari terakhir yang tanggal kirimnya sudah lewat tetapi belum masuk pengiriman`}
          >
            {terlambat.length.toLocaleString("id-ID")} terlambat
          </span>
        )}
        <span className="ml-auto text-[11px] text-muted-foreground">
          Seret ke kartu pengiriman · Ambil Sendiri &amp; pesanan ber-DO tidak tampil di sini.
        </span>
      </header>
      <WadahLepas wadah={wadah} disabled={false} className="flex min-h-14 gap-2 overflow-x-auto p-2">
        {terlambat.map((k) => (
          <div key={k.salesOrderId} className="w-72 shrink-0">
            <Kartu k={k} wadah={wadah} {...aksi} />
          </div>
        ))}
        {terlambat.length > 0 && daftar.length > 0 && <div className="w-px shrink-0 self-stretch bg-border" aria-hidden />}
        {daftar.map((k) => (
          <div key={k.salesOrderId} className="w-72 shrink-0">
            <Kartu k={k} wadah={wadah} {...aksi} />
          </div>
        ))}
        {daftar.length === 0 && terlambat.length === 0 && (
          <p className="self-center px-1 text-xs text-muted-foreground">
            Semua pesanan tanggal ini sudah masuk pengiriman. Seret kartu ke sini untuk mengeluarkannya dari pengiriman.
          </p>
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
  const kartu = [...(papan.terlambat ?? []), ...papan.belumDijadwalkan].find((x) => x.salesOrderId === salesOrderId);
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
  const aksiPengiriman: AksiPengiriman = {
    sibuk: sibuk || memuat,
    drivers,
    onGantiDriver: (p, id) => void gantiDriver(p, id),
    // Pilihan "+ Tambah pesanan": yang Terlambat di depan.
    belum: [...(papan?.terlambat ?? []), ...(papan?.belumDijadwalkan ?? [])],
    onTambahPesanan: (kartu, tujuan) => {
      if (sibuk) return;
      void jalankanPindah(kartu, tujuan, infoTujuan(tujuan, kartu), null);
    },
  };

  // Grid: satu kartu per pengiriman (termasuk slot baru), urut jam berangkat
  // lalu nama kendaraan — bukan dikelompokkan per kendaraan.
  type ItemGrid = { k: KendaraanPapan; jam: string } & (
    | { p: PengirimanKendaraan; s: null }
    | { p: null; s: SlotBaru }
  );
  const itemGrid: ItemGrid[] = (papan?.kendaraan ?? [])
    .flatMap((k) => {
      const milik = [
        ...k.pengiriman.map((p) => ({ jam: p.jam, p, s: null as null })),
        ...slotHariIni.filter((s) => s.armadaId === k.armadaId).map((s) => ({ jam: s.jam, p: null as null, s })),
      ];
      return milik.map((x) => ({ ...x, k }) as ItemGrid);
    })
    .sort(
      (a, b) =>
        Date.parse(a.jam) - Date.parse(b.jam) ||
        a.k.nama.localeCompare(b.k.nama, "id", { numeric: true, sensitivity: "base" }) ||
        (a.p?.jadwalId ?? 0) - (b.p?.jadwalId ?? 0)
    );

  return (
    <div className="flex flex-col gap-3">
      <DndContext sensors={sensors} collisionDetection={deteksiTabrakan} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDiseret(null)}>
        {papan && (
          <div className={cn("transition-opacity", memuat && !sementara && "pointer-events-none opacity-50")}>
            <BarisBelumDijadwalkan daftar={papan.belumDijadwalkan} terlambat={papan.terlambat ?? []} aksi={aksi} />
          </div>
        )}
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
            {(papan.terlambat?.length ?? 0) > 0 && ` · ${papan.terlambat.length} terlambat`}
          </p>
        )}
        {papan && <TambahPengirimanBaru kendaraan={papan.kendaraan} sibuk={sibuk || memuat} onTambah={tambahSlot} />}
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
          <div className={cn("grid items-start gap-3 transition-opacity md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4", memuat && !sementara && "pointer-events-none opacity-50")}>
            {itemGrid.map((it) =>
              it.p ? (
                <KartuPengiriman
                  key={`p:${it.p.jadwalId}`}
                  k={it.k}
                  p={it.p}
                  tanggal={papan.businessDate}
                  aksi={aksi}
                  aksiPengiriman={aksiPengiriman}
                />
              ) : (
                <section key={`s:${it.k.armadaId}:${it.s.jam}`} className={KELAS_KARTU_KENDARAAN} aria-label={`${it.k.nama} ${formatTime(it.s.jam)}`}>
                  <KepalaKendaraan
                    k={it.k}
                    jam={it.s.jam}
                    kanan={<span className="rounded bg-foreground/10 px-1.5 py-0.5 text-[11px] font-medium text-foreground/80">Baru</span>}
                  />
                  <BarisSlotBaru slot={it.s} sibuk={aksi.sibuk} onHapus={() => setSlot((daftar) => daftar.filter((x) => x !== it.s))} />
                  <div className="border-t">
                    <TambahPesanan tujuan={{ armadaId: it.k.armadaId, jam: it.s.jam }} aksi={aksiPengiriman} />
                  </div>
                </section>
              )
            )}
            {itemGrid.length === 0 && (
              <p className="col-span-full rounded-lg border py-6 text-center text-sm text-muted-foreground">
                Belum ada pengiriman di tanggal ini — tambahkan lewat &quot;Pengiriman baru&quot;.
              </p>
            )}
          </div>
        )}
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

