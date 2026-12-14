"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Loader2, MapPin, Package, User } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatTime, formatDate, formatKemasanQty } from "@/lib/format";
import type { SatpamInspectionCard, SatpamTimelineEntry } from "@/lib/queries/satpam-inspection";
import { CheckSummary } from "@/components/vehicle-check-summary";
import { getVehicleChecksForJadwalAction } from "@/app/mkesindo/(dashboard)/delivery/actions";
import { getCekBalokSatpamAction } from "@/app/mkesindo/satpam-app/actions";
import { cn } from "@/lib/utils";
import type { VehicleCheckRow } from "@/lib/vehicle-check-types";

type Arah = "BERANGKAT" | "DATANG";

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
    return <span className={cn("font-display font-semibold", kecil ? "text-sm" : "text-lg")}>{t}</span>;
  }
  const bagian = t.toUpperCase().match(/^([A-Z]{1,2})\s*(\d{1,4})\s*([A-Z]{0,3})$/)!;
  return (
    <span
      aria-label={`Plat ${bagian.slice(1).filter(Boolean).join(" ")}`}
      className={cn(
        "inline-flex items-center rounded-[5px] border-2 border-black bg-white font-mono font-bold leading-none text-black shadow-[inset_0_0_0_1.5px_white,inset_0_0_0_2.5px_black]",
        kecil ? "gap-1 px-1.5 py-1 text-xs" : "gap-1.5 px-2.5 py-1.5 text-lg tracking-wide"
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
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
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

function teksMuatan(card: SatpamInspectionCard): string {
  if (card.teksQty) return card.teksQty;
  return card.tipe === "DATANG"
    ? `Retur ${formatKemasanQty(card.qtyRetur10KG, card.qtyRetur5KG)}`
    : formatKemasanQty(card.qty10KG, card.qty5KG);
}

// Satu kendaraan di antrean. Seluruh kartu = tombol ke form inspeksi (target
// sentuh besar untuk satpam di lapangan); kendaraan yang masih dimuat tidak
// bisa diketuk.
function KartuKendaraan({ card, tamu }: { card: SatpamInspectionCard; tamu: boolean }) {
  const router = useRouter();
  const [membuka, setMembuka] = useState(false);
  const siap = card.status === "Terbit";
  const plat = card.vehicleNo && card.vehicleNo !== card.armadaNama ? card.vehicleNo : card.armadaNama;
  const julukan = plat !== card.armadaNama ? card.armadaNama : null;
  const waktu = card.tipe === "DATANG" && card.jamEstimasiKedatangan ? card.jamEstimasiKedatangan : card.jamJadwal;
  const labelWaktu = card.tipe === "DATANG" ? (card.ritId ? "Berangkat" : "Perkiraan tiba") : "Jadwal";
  const telat = card.tipe === "DATANG" && card.jamEstimasiKedatangan ? lewatDari(card.jamEstimasiKedatangan) : null;

  const isi = (
    <>
      <span
        aria-hidden
        className={cn("absolute inset-y-0 left-0 w-1", !siap ? "bg-border" : tamu ? "bg-sky-500" : "bg-primary")}
      />
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          <PlatNomor teks={plat} />
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <PenandaPt nama={card.ptNama} tamu={tamu} />
            {julukan && <span className="text-xs text-muted-foreground">· {julukan}</span>}
          </div>
        </div>
        <div className="shrink-0 text-right">
          {card.tanpaJam ? (
            <>
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Rit</p>
              <p className="font-mono text-base font-semibold tabular-nums">{card.nomorRit}</p>
            </>
          ) : (
            <>
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{labelWaktu}</p>
              <p className="font-mono text-xl font-semibold tabular-nums leading-tight">{formatTime(waktu)}</p>
              <p className="text-[11px] text-muted-foreground">
                {card.nomorRit ? `Rit ${card.nomorRit}` : formatDate(waktu)}
              </p>
              {telat && (
                <p suppressHydrationWarning className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  {telat}
                </p>
              )}
            </>
          )}
        </div>
      </div>
      <div className="mt-3 flex items-end justify-between gap-3 border-t border-dashed pt-3">
        <div className="min-w-0 space-y-1 text-sm">
          <p className="flex items-center gap-1.5 truncate">
            <User className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{card.driverName ?? "Belum ada sopir"}</span>
          </p>
          <p className="flex items-center gap-1.5 truncate text-muted-foreground">
            <Package className="size-3.5 shrink-0" />
            <span className="truncate">{teksMuatan(card)}</span>
          </p>
        </div>
        {siap ? (
          <span className="flex shrink-0 items-center gap-0.5 rounded-full bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground">
            {membuka ? <Loader2 className="size-4 animate-spin" /> : "Periksa"}
            {!membuka && <ChevronRight className="-mr-1 size-4" />}
          </span>
        ) : (
          <span className="shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium text-muted-foreground">Masih dimuat</span>
        )}
      </div>
      {card.lokasiTerjauh && (
        <p className="mt-2.5 flex items-start gap-1.5 rounded-lg bg-muted/60 px-2.5 py-1.5 text-sm">
          <MapPin className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          <span>
            <span className="text-xs text-muted-foreground">
              {card.lokasiTerjauh.pasti ? "Drop terjauh" : "Tujuan (titik mitra belum ada)"}
            </span>
            <span className="block font-medium leading-snug">{card.lokasiTerjauh.label}</span>
          </span>
        </p>
      )}
    </>
  );

  const kelas = "relative block w-full overflow-hidden rounded-xl border bg-card p-4 pl-5 text-left";
  if (!siap) return <div className={cn(kelas, "opacity-70")}>{isi}</div>;
  return (
    <button
      type="button"
      disabled={membuka}
      onClick={() => {
        setMembuka(true);
        router.push(hrefInspeksi(card));
      }}
      className={cn(
        kelas,
        "transition-[transform,background-color] duration-150 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-[0.99] motion-reduce:active:scale-100"
      )}
    >
      {isi}
    </button>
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
    BERANGKAT: tampil.filter((c) => c.tipe === "BERANGKAT").length,
    DATANG: tampil.filter((c) => c.tipe === "DATANG").length,
  };
  const diArah = tampil.filter((c) => c.tipe === arah);
  const siap = diArah.filter((c) => c.status === "Terbit");
  const dimuat = diArah.filter((c) => c.status !== "Terbit");
  const riwayat = timeline.filter((t) => cocokPt(t.pt));

  return (
    <div className="flex flex-col gap-5 bg-background px-4 pb-6 pt-4">
      <div className="flex flex-col gap-3">
        <PilihArah arah={arah} onChange={setArah} jumlah={jumlah} />
        {daftarPt.length > 1 && (
          <div role="radiogroup" aria-label="Saring PT" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
            {[["", "Semua PT"] as const, ...daftarPt].map(([kode, nama]) => (
              <button
                key={kode || "semua"}
                type="button"
                role="radio"
                aria-checked={ptSaring === kode}
                onClick={() => setPtSaring(kode)}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                  ptSaring === kode ? "border-foreground bg-foreground text-background" : "bg-card hover:bg-muted"
                )}
              >
                {kode && <span className={cn("size-2 rounded-full", kode === ptUtama ? "bg-primary" : "bg-sky-500")} aria-hidden />}
                {nama}
              </button>
            ))}
          </div>
        )}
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
