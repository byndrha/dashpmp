"use client";

import { Gauge, Fuel, Clock, Package, ArrowUpRight, ArrowDownLeft } from "lucide-react";
import { formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ImageLightboxTrigger } from "@/components/ui/image-lightbox";
import {
  JENIS_FOTO_LABEL,
  FUEL_BAR_MAX,
  LABEL_POSISI_BAN,
  SINGKATAN_POSISI_BAN,
  type PosisiBan,
  type TekananBan,
  type VehicleCheckRow,
  type VehicleCheckTipe,
} from "@/lib/vehicle-check-types";

// Read-only rendering of one completed vehicle check (odometer, fuel bar,
// muatan qty, photos) — shared by desktop's VehicleCheckDialog (its own
// read-only history view) and satpam-app's Riwayat timeline detail. Split
// into its own file (rather than living inside vehicle-check-dialog.tsx)
// so satpam-app's client bundle doesn't pull in that file's heavier
// camera/carousel imports just for this summary block.
export const TIPE_LABEL: Record<VehicleCheckTipe, string> = { BERANGKAT: "Cek Berangkat", DATANG: "Cek Datang" };

// Chip netral untuk waktu inspeksi, KM, dan BBM di varian ringkas.
const CHIP_RINGKAS =
  "inline-flex shrink-0 items-center gap-1 rounded border border-foreground/15 bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground tabular-nums";

// Ikon pengganti label "Cek Berangkat"/"Cek Datang" di varian ringkas.
export const TIPE_IKON: Record<VehicleCheckTipe, typeof ArrowUpRight> = { BERANGKAT: ArrowUpRight, DATANG: ArrowDownLeft };

// Tekanan ban per posisi (PSI) — chip kecil berurutan depan → belakang.
function ChipTekananBan({ daftar, kecil = false }: { daftar: TekananBan[]; kecil?: boolean }) {
  if (daftar.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className={cn("font-medium text-muted-foreground", kecil ? "text-[11px]" : "text-xs")}>Ban (PSI)</span>
      {daftar.map((b) => (
        <span
          key={b.posisi}
          title={`${LABEL_POSISI_BAN[b.posisi]}: ${b.psi.toLocaleString("id-ID")} PSI`}
          className={cn(CHIP_RINGKAS, "gap-1")}
        >
          <span className="text-[10px] uppercase">{SINGKATAN_POSISI_BAN[b.posisi]}</span>
          <span className="font-semibold text-foreground">{b.psi.toLocaleString("id-ID")}</span>
        </span>
      ))}
    </div>
  );
}

// Urutan baca ban: kiri → kanan, luar → dalam → dalam → luar.
const URUTAN_BAN: PosisiBan[] = ["DKI", "DKA", "BKI", "BKI_LUAR", "BKI_DALAM", "BKA_DALAM", "BKA_LUAR", "BKA"];

function ChipBan({ ban }: { ban: TekananBan }) {
  return (
    <span title={`${LABEL_POSISI_BAN[ban.posisi]}: ${ban.psi.toLocaleString("id-ID")} PSI`} className={CHIP_RINGKAS}>
      <span className="text-[10px] uppercase">{SINGKATAN_POSISI_BAN[ban.posisi]}</span>
      <span className="font-semibold text-foreground">{ban.psi.toLocaleString("id-ID")}</span>
    </span>
  );
}

// Satu as roda: ban sisi kiri | garis as | ban sisi kanan — tiga sel grid
// induk, sehingga garis as depan dan belakang selalu sejajar.
function BarisAs({ kiri, kanan }: { kiri: TekananBan[]; kanan: TekananBan[] }) {
  if (kiri.length === 0 && kanan.length === 0) return null;
  return (
    <>
      <div className="flex min-w-0 flex-wrap justify-end gap-1">
        {kiri.map((b) => (
          <ChipBan key={b.posisi} ban={b} />
        ))}
      </div>
      <span aria-hidden className="h-px w-3 bg-foreground/25" />
      <div className="flex min-w-0 flex-wrap gap-1">
        {kanan.map((b) => (
          <ChipBan key={b.posisi} ban={b} />
        ))}
      </div>
    </>
  );
}

// Tekanan ban varian ringkas: kotak outline berjudul "Ban (PSI)" (menumpang
// di garis atas, kanan), isinya as depan lalu as belakang seperti denah ban
// dilihat dari atas.
function TataBan({ daftar }: { daftar: TekananBan[] }) {
  if (daftar.length === 0) return null;
  const urut = [...daftar].sort((a, b) => URUTAN_BAN.indexOf(a.posisi) - URUTAN_BAN.indexOf(b.posisi));
  const pilih = (awal: string) => urut.filter((b) => b.posisi.startsWith(awal));
  return (
    <fieldset className="w-fit max-w-full min-w-0 rounded-md border border-foreground/15 px-1 pb-1">
      <legend className="ms-auto px-1 text-[10px] leading-none font-medium text-muted-foreground">Ban (PSI)</legend>
      {/* Sisi kiri/kanan boleh menyusut & melipat supaya kotak tidak keluar
          dari kartu yang sempit; garis as tetap di tengah. */}
      <div className="grid grid-cols-[minmax(0,auto)_auto_minmax(0,auto)] items-center gap-x-1 gap-y-1">
        <BarisAs kiri={pilih("DKI")} kanan={pilih("DKA")} />
        <BarisAs kiri={pilih("BKI")} kanan={pilih("BKA")} />
      </div>
    </fieldset>
  );
}

export function CheckSummary({
  check,
  packageLabel,
  packageQty,
  ringkas = false,
}: {
  check: VehicleCheckRow;
  // Overrides the "kantong es kristal" line below — used by
  // route-validation-dialog.tsx's "Cek Datang" card to show total Retur
  // instead of MuatanQty (added 2026-09-23), since on return what matters
  // is how much came back, not how much was loaded. Other callers
  // (satpam-app, etc.) leave these unset and get the original behavior.
  packageLabel?: string;
  packageQty?: number;
  // Varian ringkas untuk kotak Bukti yang melayang di peta Validasi Rute:
  // kiri = ikon tipe + jam, KM, BBM, qty, lalu ban per as; kanan = foto 4 kolom.
  ringkas?: boolean;
}) {
  if (ringkas) {
    const Ikon = TIPE_IKON[check.tipe];
    return (
      // Kartu menyesuaikan lebarnya sendiri (container query): lebar → data di
      // kiri, foto di kanan; sempit → foto turun ke bawah selebar kartu.
      <div className="@container min-w-0 rounded-lg border bg-muted/30 p-2 text-xs">
        <div className="flex min-w-0 flex-col gap-2 @sm:flex-row @sm:items-start">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1 whitespace-nowrap">
              <span
                title={TIPE_LABEL[check.tipe]}
                aria-label={TIPE_LABEL[check.tipe]}
                className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"
              >
                <Ikon className="size-3.5" />
              </span>
              <span title="Waktu inspeksi" className={cn(CHIP_RINGKAS, "font-semibold text-foreground")}>
                {formatTime(check.checkedAt)}
              </span>
              <span title="Odometer" className={CHIP_RINGKAS}>
                <Gauge className="size-3" />
                {check.odometerKM.toLocaleString("id-ID")} KM
              </span>
              <span title="Bahan bakar" className={CHIP_RINGKAS}>
                <Fuel className="size-3" />
                {check.fuelBar}/{FUEL_BAR_MAX}
              </span>
              {/* Angka saja untuk muatan; label lengkap di tooltip. Retur (Cek
                  Datang) tetap diberi kata "retur" supaya tidak tertukar. */}
              <span
                title={`${(packageQty ?? check.muatanQty).toLocaleString("id-ID")} ${packageLabel ?? "kantong es kristal"}`}
                className="truncate rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary tabular-nums"
              >
                {(packageQty ?? check.muatanQty).toLocaleString("id-ID")}
                {packageLabel ? ` ${packageLabel.replace(/^kantong\s+/i, "")}` : ""}
              </span>
            </div>
            {/* Remark di kolom kiri, mengisi ruang di bawah chip. */}
            {check.remark && (
              <p className="line-clamp-3 text-[11px] text-foreground" title={check.remark}>
                <span className="font-medium text-warning">Remark: </span>
                {check.remark}
              </p>
            )}
            <TataBan daftar={check.tekananBan} />
          </div>
          {check.photos.length > 0 && (
            <div className="flex flex-wrap gap-1 @sm:ms-auto @sm:max-w-43 @sm:shrink-0 @sm:justify-end">
              {check.photos.map((p) => (
                <ImageLightboxTrigger
                  key={p.jenisFoto}
                  src={p.filePath}
                  alt={JENIS_FOTO_LABEL[p.jenisFoto]}
                  className="size-10 overflow-hidden rounded"
                />
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-medium">{TIPE_LABEL[check.tipe]}</span>
        <span className="flex items-center gap-1 text-muted-foreground">
          <Clock className="size-3" />
          {formatTime(check.checkedAt)}
        </span>
      </div>
      <div className="flex flex-wrap gap-4 text-muted-foreground">
        <span className="flex items-center gap-1">
          <Gauge className="size-3" />
          {check.odometerKM.toLocaleString("id-ID")} KM
        </span>
        <span className="flex items-center gap-1">
          <Fuel className="size-3" />
          {check.fuelBar} / {FUEL_BAR_MAX} bar
        </span>
        <span className="flex items-center gap-1">
          <Package className="size-3" />
          {(packageQty ?? check.muatanQty).toLocaleString("id-ID")} {packageLabel ?? "kantong es kristal"}
        </span>
      </div>
      <ChipTekananBan daftar={check.tekananBan} />
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-7">
        {check.photos.map((p) => (
          <ImageLightboxTrigger
            key={p.jenisFoto}
            src={p.filePath}
            alt={JENIS_FOTO_LABEL[p.jenisFoto]}
            className="h-14 w-full overflow-hidden rounded"
          />
        ))}
      </div>
      {check.remark && (
        <p className="rounded border border-warning/30 bg-warning/10 px-2 py-1.5 text-foreground">
          <span className="font-medium text-warning">Remark: </span>
          {check.remark}
        </p>
      )}
    </div>
  );
}
