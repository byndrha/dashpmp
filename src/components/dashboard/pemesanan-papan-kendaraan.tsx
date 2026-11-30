"use client";

// Tampilan Kendaraan /mkesindo/pemesanan (spec 2026-11-30 "C"): baris per
// kendaraan, di dalamnya pengiriman (Jadwal) urut jam dengan bar kapasitas
// "terisi/kapasitas" dan kartu pesanan urut drop, lalu baris Belum
// Dijadwalkan. Baca-saja untuk sekarang (pindah/ubah qty/urutan menyusul).
// Data dimuat dari klien (getPapanKendaraanAction) untuk satu tanggal
// operasional — pilihan tampilan disimpan di localStorage, jadi server tidak
// tahu tampilan mana yang aktif.
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, CircleDashed, Loader2, Lock, Package, RefreshCw, Truck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatDateWib, formatTime } from "@/lib/format";
import { shiftDateISO } from "@/lib/business-date";
import type { KartuPesanan, KendaraanPapan, PapanKendaraan, PengirimanKendaraan } from "@/lib/papan-kendaraan";
import type { SalesOrderListRow } from "@/lib/queries/pemesanan";
import { getBarisGandaAction, getPapanKendaraanAction } from "@/app/mkesindo/(dashboard)/pemesanan/actions";
import { ChipGanda } from "@/components/dashboard/pemesanan-papan";
import { PemesananGandaPopup } from "@/components/dashboard/pemesanan-ganda-popup";

const angka = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 1 });

interface HasilMuat {
  kunci: string;
  papan: PapanKendaraan | null;
  error: string | null;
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

function Kartu({
  k,
  belum,
  onGanda,
}: {
  k: KartuPesanan;
  belum: boolean;
  onGanda: (kunci: string) => void;
}) {
  const gandaKunci = k.gandaKunci;
  return (
    <div
      className="flex min-w-0 max-w-full flex-col gap-1 rounded-lg border bg-background px-2 py-1.5 text-xs shadow-xs sm:max-w-[16rem]"
      title={k.voucherNo}
    >
      <div className="flex min-w-0 items-center gap-1.5">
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
        <span className="ml-auto shrink-0 rounded bg-foreground/10 px-1.5 py-px text-[11px] font-semibold tabular-nums text-foreground">
          {angka(k.kantong)}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1">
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
        {k.qty10 > 0 && (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            10KG <span className="font-semibold text-foreground">{k.qty10.toLocaleString("id-ID")}</span>
          </span>
        )}
        {k.qty5 > 0 && (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            5KG <span className="font-semibold text-foreground">{k.qty5.toLocaleString("id-ID")}</span>
          </span>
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

function BarisPengiriman({ p, onGanda }: { p: PengirimanKendaraan; onGanda: (kunci: string) => void }) {
  const terkunci = !p.draf;
  const jumlahCadangan = p.pesanan.filter((k) => k.cadangan).length;
  return (
    <div className={cn("flex flex-col gap-2 px-3 py-2.5 md:grid md:grid-cols-[13rem_minmax(0,1fr)] md:gap-4", terkunci && "bg-muted/40")}>
      <div className={cn("flex flex-col gap-1.5", terkunci && "opacity-70")}>
        <div className="flex items-center gap-2">
          <span className="font-display text-base font-semibold tabular-nums">{formatTime(p.jam)}</span>
          {terkunci ? (
            <span
              className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
              title="Sudah Selesai Muat / DO terbit — tidak bisa diubah"
            >
              <Lock className="size-3" />
              Terbit
            </span>
          ) : (
            <span className="rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning">Draf</span>
          )}
          <span className="ml-auto text-[11px] text-muted-foreground">
            {p.pesanan.length - jumlahCadangan} pesanan
            {jumlahCadangan > 0 && ` +${jumlahCadangan} cadangan`}
          </span>
        </div>
        <BarKapasitas terisi={p.terisi} kapasitas={p.kapasitas} terkunci={terkunci} />
      </div>
      <div className={cn("flex flex-wrap content-start gap-1.5", terkunci && "opacity-70")}>
        {p.pesanan.map((k) => (
          <Kartu key={k.jadwalDetailId ?? k.salesOrderId} k={k} belum={false} onGanda={onGanda} />
        ))}
        {p.pesanan.length === 0 && <p className="py-1 text-xs text-muted-foreground">Belum ada pesanan.</p>}
      </div>
    </div>
  );
}

function BarisKendaraan({ k, onGanda }: { k: KendaraanPapan; onGanda: (kunci: string) => void }) {
  const total = k.pengiriman.reduce((t, p) => t + p.terisi, 0);
  return (
    <section className="overflow-hidden rounded-xl border bg-card" aria-label={k.nama}>
      <header className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-3 py-2">
        <Truck className="size-4 shrink-0 text-muted-foreground" />
        <h3 className="truncate text-sm font-semibold">{k.nama}</h3>
        <ChipPlat plat={k.plat} />
        <span className="rounded bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground ring-1 ring-border">
          Kapasitas <span className="font-semibold text-foreground">{k.kapasitas != null ? angka(k.kapasitas) : "-"}</span>
        </span>
        <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">
          {k.pengiriman.length > 0 ? `${k.pengiriman.length} pengiriman · ${angka(total)} kantong` : "Belum ada pengiriman"}
        </span>
      </header>
      {k.pengiriman.length > 0 && (
        <div className="flex flex-col divide-y">
          {k.pengiriman.map((p) => (
            <BarisPengiriman key={p.jadwalId} p={p} onGanda={onGanda} />
          ))}
        </div>
      )}
    </section>
  );
}

function BarisBelumDijadwalkan({ daftar, onGanda }: { daftar: KartuPesanan[]; onGanda: (kunci: string) => void }) {
  const total = daftar.reduce((t, k) => t + k.kantong, 0);
  return (
    <section className="overflow-hidden rounded-xl border border-dashed bg-card" aria-label="Belum Dijadwalkan">
      <header className="flex flex-wrap items-center gap-2 border-b border-dashed bg-muted/30 px-3 py-2">
        <CircleDashed className="size-4 shrink-0 text-muted-foreground" />
        <h3 className="text-sm font-semibold">Belum Dijadwalkan</h3>
        <span className="rounded-full bg-background px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
          {daftar.length.toLocaleString("id-ID")}
        </span>
        <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">{angka(total)} kantong</span>
      </header>
      <div className="flex flex-wrap gap-1.5 p-3">
        {daftar.map((k) => (
          <Kartu key={k.salesOrderId} k={k} belum onGanda={onGanda} />
        ))}
        {daftar.length === 0 && <p className="text-xs text-muted-foreground">Semua pesanan tanggal ini sudah dijadwalkan.</p>}
      </div>
    </section>
  );
}

export function PemesananPapanKendaraan({ todayISO }: { todayISO: string }) {
  const [tanggal, setTanggal] = useState(todayISO);
  const [versi, setVersi] = useState(0);
  const kunci = `${tanggal}#${versi}`;
  const [hasil, setHasil] = useState<HasilMuat | null>(null);
  const [ganda, setGanda] = useState<{ kunci: string; baris: SalesOrderListRow[] } | null>(null);
  const [memuatGanda, setMemuatGanda] = useState<string | null>(null);

  useEffect(() => {
    let batal = false;
    const k = `${tanggal}#${versi}`;
    getPapanKendaraanAction(tanggal)
      .then((res) => {
        if (batal) return;
        setHasil(res.success ? { kunci: k, papan: res.data, error: null } : { kunci: k, papan: null, error: res.error });
      })
      .catch(() => {
        if (!batal) setHasil({ kunci: k, papan: null, error: "Gagal memuat papan kendaraan." });
      });
    return () => {
      batal = true;
    };
  }, [tanggal, versi]);

  const memuat = hasil?.kunci !== kunci;
  // Saat memuat tanggal lain, papan lama tetap tampil (diredupkan) sampai data baru datang.
  const papan = hasil?.papan ?? null;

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
      setVersi((v) => v + 1);
      return;
    }
    setGanda({ kunci: k, baris: res.data });
  }

  const jumlahPengiriman = papan?.kendaraan.reduce((t, k) => t + k.pengiriman.length, 0) ?? 0;
  const kendaraanTerpakai = papan?.kendaraan.filter((k) => k.pengiriman.length > 0).length ?? 0;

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
        <Button variant="ghost" size="icon" className="size-8" aria-label="Muat ulang" disabled={memuat} onClick={() => setVersi((v) => v + 1)}>
          {memuat ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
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
        <div className={cn("flex flex-col gap-3 transition-opacity", memuat && "pointer-events-none opacity-50")}>
          {papan.kendaraan.map((k) => (
            <BarisKendaraan key={k.armadaId} k={k} onGanda={bukaGanda} />
          ))}
          {papan.kendaraan.length === 0 && (
            <p className="rounded-lg border py-6 text-center text-sm text-muted-foreground">Tidak ada kendaraan.</p>
          )}
          <BarisBelumDijadwalkan daftar={papan.belumDijadwalkan} onGanda={bukaGanda} />
        </div>
      )}

      <PemesananGandaPopup
        kunci={ganda?.kunci ?? null}
        baris={ganda?.baris ?? []}
        onSelesai={(berubah) => {
          setGanda(null);
          if (berubah) setVersi((v) => v + 1);
        }}
      />
    </div>
  );
}
