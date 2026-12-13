"use client";

// Timeline Papan Pengiriman Es Balok — sumbu 00.00–24.00 WIB tanggal kirim,
// satu baris per kendaraan (+ lajur sopir di bawahnya), meniru Papan
// Pengiriman Es Kristal. DO ERP tidak menyimpan jam berangkat, jadi kartu
// rit ditempatkan dari jejak GPS: rit ke-n = perjalanan ke-n (keluar pabrik →
// kembali). Rit yang belum punya perjalanan digambar putus-putus sebagai
// perkiraan; perjalanan lebih yang tidak punya DO digambar abu-abu.

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Check, ChevronsLeft, Package, Truck, User, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/lib/format";
import type { PapanEsBalok } from "@/lib/papan-pengiriman-es-balok-handlers";
import type { KendaraanPapan, RitBalok } from "@/lib/queries/papan-pengiriman-es-balok";
import type { Perjalanan } from "@/lib/pengiriman-es-balok/deteksi-perjalanan";

const KOLOM_INFO = 224;
const MIN_LEBAR_JAM = 34;
const TINGGI_BLOK = 74;
const JARAK_LAJUR = 4;
const PADDING_BARIS = 8;
const TINGGI_LAJUR_SOPIR = 26;
const TINGGI_CHIP_SOPIR = 18;
const MIN_LEBAR_BLOK = 96;
const JAM_MS = 3600_000;
// Ping lebih tua dari ini = GPS dianggap tidak aktif.
const BATAS_GPS_AKTIF_MS = 24 * JAM_MS;
// Perkiraan untuk rit yang belum berangkat / tanpa GPS.
const DURASI_PERKIRAAN_MS = 4 * JAM_MS;
const BERANGKAT_BAWAAN_JAM = 4;
// Sumbu diperpanjang melewati 24.00 bila ada kartu yang ujungnya lewat
// tengah malam, paling jauh sampai 24.00 hari berikutnya.
const BATAS_JAM_SUMBU = 48;

type JenisBlok = "selesai" | "berjalan" | "perkiraan" | "lain";

export interface Blok {
  kunci: string;
  mulai: number;
  akhir: number;
  jenis: JenisBlok;
  rit?: RitBalok;
  urutan?: number;
  perjalanan?: Perjalanan;
  // Tanggal kirim asal bila kartu ini perpanjangan rit hari sebelumnya.
  lanjutanDari?: string;
}

const jamWib = (ms: number) =>
  new Date(ms).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
const ribuan = (n: number) => n.toLocaleString("id-ID");

function useLebar<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [lebar, setLebar] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setLebar(el.clientWidth));
    ro.observe(el);
    setLebar(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, lebar];
}

/** Susun blok satu kendaraan: pasangkan rit ↔ perjalanan berurutan. */
export function susunBlok(k: KendaraanPapan, data: PapanEsBalok, awal: number, sekarang: number): Blok[] {
  const akhirHari = awal + 24 * JAM_MS;
  // Ujung kartu perjalanan yang belum kembali: "sekarang" selama masih
  // dalam sehari setelah tanggal ini, selebihnya dipotong di 24.00.
  const ujungTerbuka = sekarang < akhirHari + 24 * JAM_MS ? Math.max(awal, sekarang) : akhirHari;
  const perjalanan = (data.perjalanan[k.id] ?? []).filter((p) => p.keluar >= awal && p.keluar < akhirHari);
  const blok: Blok[] = (data.lanjutan?.[k.id] ?? []).map((l, i) => ({
    kunci: `lanjut-${l.rit?.id ?? i}`,
    mulai: l.perjalanan.keluar,
    akhir: l.perjalanan.kembali ?? ujungTerbuka,
    jenis: !l.rit ? "lain" : l.perjalanan.kembali == null ? "berjalan" : "selesai",
    rit: l.rit ?? undefined,
    urutan: l.urutan ?? undefined,
    perjalanan: l.perjalanan,
    lanjutanDari: l.tanggal,
  }));
  const jumlahLanjutan = blok.length;
  k.rit.forEach((rit, i) => {
    const p = perjalanan[i];
    if (p) {
      blok.push({
        kunci: rit.id,
        mulai: p.keluar,
        akhir: p.kembali ?? ujungTerbuka,
        jenis: p.kembali == null ? "berjalan" : "selesai",
        rit,
        urutan: i + 1,
        perjalanan: p,
      });
      return;
    }
    const sebelum = blok.length > jumlahLanjutan ? blok[blok.length - 1] : undefined;
    const dasar = sebelum ? sebelum.akhir + 30 * 60_000 : awal + BERANGKAT_BAWAAN_JAM * JAM_MS;
    // Hari berjalan: rit yang belum berangkat paling cepat "sekarang".
    const hariIni = sekarang >= awal && sekarang < akhirHari;
    const mulai = Math.min(hariIni ? Math.max(dasar, sekarang) : dasar, akhirHari - DURASI_PERKIRAAN_MS);
    blok.push({ kunci: rit.id, mulai, akhir: mulai + DURASI_PERKIRAAN_MS, jenis: "perkiraan", rit, urutan: i + 1 });
  });
  perjalanan.slice(k.rit.length).forEach((p, i) =>
    blok.push({
      kunci: `lain-${i}`,
      mulai: p.keluar,
      akhir: p.kembali ?? ujungTerbuka,
      jenis: "lain",
      perjalanan: p,
    })
  );
  return blok;
}

/** Panjang sumbu (jam): 24, diperpanjang bila ada kartu yang lewat 24.00. */
export function jamSumbu(kendaraan: KendaraanPapan[], data: PapanEsBalok, awal: number, sekarang: number, lebarJam: number): number {
  let ujung = 24;
  for (const k of kendaraan)
    for (const b of susunBlok(k, data, awal, sekarang))
      ujung = Math.max(ujung, (b.akhir - awal) / JAM_MS, (b.mulai - awal) / JAM_MS + MIN_LEBAR_BLOK / Math.max(1, lebarJam));
  return Math.min(BATAS_JAM_SUMBU, Math.ceil(ujung - 1e-6));
}

const tanggalPendek = (iso: string) =>
  new Date(`${iso}T00:00:00+07:00`).toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" });

function aturLajur(blok: { kunci: string; kiri: number; lebar: number }[]) {
  const ujung: number[] = [];
  const lajur = new Map<string, number>();
  for (const b of [...blok].sort((a, b) => a.kiri - b.kiri)) {
    let i = ujung.findIndex((u) => u <= b.kiri);
    if (i === -1) {
      i = ujung.length;
      ujung.push(0);
    }
    ujung[i] = b.kiri + b.lebar + 2;
    lajur.set(b.kunci, i);
  }
  return { lajur, jumlah: Math.max(1, ujung.length) };
}

// Latar kartu per keadaan (selaras warna tahap Papan Es Kristal).
const GAYA: Record<JenisBlok, string> = {
  selesai: "border-emerald-500/50 bg-emerald-500/15 hover:bg-emerald-500/25",
  berjalan: "border-primary/50 bg-primary/20 hover:bg-primary/30",
  perkiraan: "border-dashed border-muted-foreground/40 bg-muted/40 hover:bg-muted/70",
  lain: "border-border bg-muted/60 text-muted-foreground",
};

// Chip solid terang di atas latar berwarna supaya teks tetap kontras.
const CHIP_KARTU = "inline-flex w-fit max-w-full items-center rounded-[4px] bg-card/55 px-1 py-px";

export type KeadaanRit = { label: string; kelas: string };

/** Label tahap rit — dipakai kartu timeline dan dialog detail. */
export function keadaanRit(b: Pick<Blok, "jenis">, data: PapanEsBalok, adaGps: boolean, awal: number, sekarang: number): KeadaanRit {
  if (b.jenis === "selesai") return { label: "Selesai", kelas: "bg-emerald-600 text-white" };
  if (b.jenis === "berjalan") return { label: "Berangkat", kelas: "bg-primary text-primary-foreground" };
  if (b.jenis === "lain") return { label: "Tanpa DO", kelas: "bg-muted-foreground text-background" };
  if (!adaGps) return { label: "Tanpa GPS", kelas: "bg-slate-600 text-white" };
  if (!data.denganJejak) return { label: "Memuat GPS", kelas: "bg-slate-600 text-white" };
  if (sekarang >= awal + 24 * JAM_MS) return { label: "Tak terdeteksi", kelas: "bg-amber-600 text-white" };
  if (sekarang < awal) return { label: "Terjadwal", kelas: "bg-slate-600 text-white" };
  return { label: "Belum berangkat", kelas: "bg-amber-600 text-white" };
}

function KartuRit({
  b,
  k,
  keadaan,
  gaya,
  terpotong,
  onBuka,
}: {
  b: Blok;
  k: KendaraanPapan;
  keadaan: KeadaanRit;
  gaya: React.CSSProperties;
  /** px kartu yang terpotong di tepi kiri sumbu (kartu lanjutan). */
  terpotong?: number;
  onBuka?: () => void;
}) {
  const p = b.perjalanan;
  const wilayah = [...new Set(b.rit?.pesanan.map((x) => x.wilayah).filter(Boolean))];
  const isi = (
    <div
      className="relative flex h-full flex-col justify-between gap-0.5 px-1.5 py-1.5"
      style={terpotong ? { paddingLeft: terpotong + 6 } : undefined}
    >
      <div className="flex items-center justify-between gap-1 leading-none">
        <span className={cn(CHIP_KARTU, "shrink-0 gap-0.5 text-[10px] leading-3 font-bold tabular-nums")}>
          {b.lanjutanDari && <ChevronsLeft className="size-3" aria-label="Lanjutan dari hari sebelumnya" />}
          {b.lanjutanDari ? `${tanggalPendek(b.lanjutanDari)} ` : ""}
          {p ? jamWib(p.keluar) : b.rit ? `Rit ${b.urutan}` : "—"}
        </span>
        <span
          className={cn(
            "min-w-0 truncate rounded-[4px] px-1 py-px text-[8px] leading-3 font-extrabold tracking-wide whitespace-nowrap uppercase shadow-sm",
            keadaan.kelas
          )}
        >
          {keadaan.label}
        </span>
      </div>
      {b.rit ? (
        <div className={cn(CHIP_KARTU, "items-baseline gap-1 leading-none")}>
          <span className="text-base leading-none font-bold tabular-nums">{ribuan(b.rit.setara)}</span>
          <span className="text-[9px] text-muted-foreground">
            {k.kapasitas ? `/ ${ribuan(k.kapasitas)} balok` : "balok"}
          </span>
        </div>
      ) : (
        <div className={cn(CHIP_KARTU, "text-[10px] font-semibold")}>Perjalanan tanpa DO</div>
      )}
      <div className="flex flex-col gap-0.5">
        {p && (
          <p className={cn(CHIP_KARTU, "min-w-0 gap-1.5 truncate text-[9px] leading-[11px] font-semibold tabular-nums")}>
            <span className="inline-flex items-center gap-px">
              <ArrowUpRight className="size-2.5 text-muted-foreground" />
              {jamWib(p.keluar)}
            </span>
            {p.kembali != null && (
              <span className="inline-flex items-center gap-px">
                <ArrowDownLeft className="size-2.5 text-muted-foreground" />
                {jamWib(p.kembali)}
              </span>
            )}
            {p.jarakKm > 0 && <span className="font-medium text-foreground/70">{ribuan(Math.round(p.jarakKm))} km</span>}
          </p>
        )}
        {b.rit && (
          <p className={cn(CHIP_KARTU, "block truncate text-[9px] leading-[11px] font-medium tabular-nums text-foreground/80")}>
            {b.rit.pesanan.length} mitra{wilayah.length ? ` · ${wilayah.join(", ")}` : ""}
          </p>
        )}
      </div>
      {/* Titik berhenti ≥5 menit di luar pabrik (perkiraan bongkar). */}
      {p && b.akhir > b.mulai && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1">
          {p.berhenti.map((h) => (
            <span
              key={h.mulai}
              className="absolute inset-y-0 rounded-full bg-amber-500/90"
              style={{
                left: `${((h.mulai - b.mulai) / (b.akhir - b.mulai)) * 100}%`,
                width: `max(3px, ${((h.selesai - h.mulai) / (b.akhir - b.mulai)) * 100}%)`,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
  const kelas = cn("absolute z-10 overflow-hidden rounded-md border text-left shadow-sm transition-colors", GAYA[b.jenis]);
  if (!b.rit || !onBuka)
    return (
      <div
        className={kelas}
        style={gaya}
        title={b.lanjutanDari ? `Lanjutan perjalanan ${tanggalPendek(b.lanjutanDari)} (tanpa DO dikenali)` : "Perjalanan keluar pabrik tanpa DO di ERP"}
      >
        {isi}
      </div>
    );
  return (
    <button type="button" className={kelas} style={gaya} onClick={onBuka}
      title={`Rit ${b.urutan} · DO ${b.rit.noDokumen}${b.lanjutanDari ? ` · lanjutan ${tanggalPendek(b.lanjutanDari)}` : ""}`}
    >
      {isi}
    </button>
  );
}

function ChipGps({ ada, terakhir, sekarang }: { ada: boolean; terakhir: string | null; sekarang: number }) {
  const aktif = ada && terakhir != null && sekarang - Date.parse(terakhir) <= BATAS_GPS_AKTIF_MS;
  return (
    <span
      title={
        !ada
          ? "Plat tidak ditemukan di akun SoloFleet PT ini"
          : `Ping terakhir ${formatRelativeTime(terakhir!, new Date(sekarang))}${aktif ? "" : " (lebih dari 24 jam)"}`
      }
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 rounded-[4px] px-1 text-[10px] leading-4 font-semibold",
        aktif ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-destructive/10 text-destructive"
      )}
    >
      GPS
      {aktif ? <Check className="size-2.5" strokeWidth={3} /> : <X className="size-2.5" strokeWidth={3} />}
    </span>
  );
}

function GridJam({ lebarJam, jam }: { lebarJam: number; jam: number }) {
  return (
    <>
      {Array.from({ length: jam }, (_, h) => (
        <div key={h} className={cn("absolute top-0 h-full border-r", h >= 24 && "bg-muted/40")} style={{ left: h * lebarJam, width: lebarJam }} />
      ))}
    </>
  );
}

function BarisKendaraan({
  k,
  data,
  awal,
  sekarang,
  lebarJam,
  jam,
  onBukaRit,
}: {
  k: KendaraanPapan;
  data: PapanEsBalok;
  awal: number;
  sekarang: number;
  lebarJam: number;
  jam: number;
  onBukaRit: (k: KendaraanPapan, b: Blok) => void;
}) {
  const keX = (ms: number) => ((ms - awal) / JAM_MS) * lebarJam;
  const blok = susunBlok(k, data, awal, sekarang);
  // Kartu lanjutan (kiri < 0): bagian yang tampak minimal selebar kartu biasa.
  const posisi = blok.map((b) => {
    const kiri = keX(b.mulai);
    return { kunci: b.kunci, kiri, lebar: Math.max(MIN_LEBAR_BLOK + Math.max(0, -kiri), keX(b.akhir) - kiri) };
  });
  const { lajur, jumlah } = aturLajur(posisi);
  const tinggi = jumlah * (TINGGI_BLOK + JARAK_LAJUR) - JARAK_LAJUR + PADDING_BARIS * 2;
  const v = data.gps[k.id];
  // Km hari ini saja — kartu lanjutan milik tanggal sebelumnya.
  const km = blok.reduce((n, b) => n + (b.lanjutanDari ? 0 : (b.perjalanan?.jarakKm ?? 0)), 0);
  const lebarHari = jam * lebarJam;

  return (
    <div className="flex flex-col">
      <div className="flex items-stretch">
        <div
          className="sticky left-0 z-20 flex shrink-0 items-center gap-2.5 bg-card py-2 pr-3 shadow-(--bayangan-kolom-armada)"
          style={{ width: KOLOM_INFO, minHeight: tinggi }}
        >
          {/* Ubin kendaraan (ERP tidak menyimpan foto) + jumlah rit di pojok. */}
          <div className="relative size-14 shrink-0">
            <div className="flex size-full items-center justify-center rounded-xl bg-muted ring-1 ring-border">
              <Truck className="size-6 text-muted-foreground" />
            </div>
            <span
              title={`${k.rit.length} rit`}
              className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground ring-2 ring-card"
            >
              {k.rit.length}
            </span>
          </div>
          <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
            <div className="flex w-full min-w-0 items-center gap-1.5">
              <p className="min-w-0 truncate font-mono text-sm leading-tight font-semibold">{k.nama}</p>
              <ChipGps ada={!!v} terakhir={v?.recordedAt ?? null} sekarang={sekarang} />
            </div>
            <span
              title={k.kapasitas ? `Kapasitas ${ribuan(k.kapasitas)} balok setara per rit` : "Kapasitas belum diisi di ERP"}
              className="inline-flex items-center gap-0.5 rounded-[4px] bg-muted px-1 text-[10px] leading-4 font-semibold tabular-nums"
            >
              <Package className="size-2.5 text-muted-foreground" />
              <span className="font-normal text-muted-foreground">Kapasitas</span>
              {k.kapasitas ? ribuan(k.kapasitas) : "—"}
            </span>
            <p className="text-[11px] leading-tight text-muted-foreground tabular-nums">
              <span className="font-semibold text-foreground">{ribuan(k.setara)}</span> balok
              {km > 0 && (
                <>
                  {" · "}
                  <span className="font-semibold text-foreground">{ribuan(Math.round(km))}</span> km
                </>
              )}
            </p>
          </div>
        </div>
        <div className="relative shrink-0 overflow-x-clip border-l" style={{ width: lebarHari, height: tinggi }}>
          <GridJam lebarJam={lebarJam} jam={jam} />
          {blok.map((b, i) => {
            const p = posisi[i];
            const atas = PADDING_BARIS + (lajur.get(b.kunci) ?? 0) * (TINGGI_BLOK + JARAK_LAJUR);
            return (
              <KartuRit
                key={b.kunci}
                b={b}
                k={k}
                keadaan={keadaanRit(b, data, !!v, awal, sekarang)}
                gaya={{ left: p.kiri, width: p.lebar, top: atas, height: TINGGI_BLOK }}
                terpotong={p.kiri < 0 ? -p.kiri : undefined}
                onBuka={b.rit ? () => onBukaRit(k, b) : undefined}
              />
            );
          })}
        </div>
      </div>
      {/* Lajur sopir — sejajar kartu rit di atasnya. */}
      <div className="flex items-stretch border-t border-dashed">
        <div
          className="sticky left-0 z-[19] flex shrink-0 items-center gap-1 bg-card pr-3 text-[10px] text-muted-foreground shadow-(--bayangan-kolom-armada)"
          style={{ width: KOLOM_INFO }}
        >
          <User className="size-3" /> Sopir
        </div>
        <div className="relative shrink-0 overflow-x-clip border-l" style={{ width: lebarHari, height: TINGGI_LAJUR_SOPIR }}>
          <GridJam lebarJam={lebarJam} jam={jam} />
          {blok.map((b, i) => {
            const nama = b.rit ? [b.rit.sopir ?? k.sopirTetap, b.rit.kernet].filter(Boolean).join(" · ") : null;
            if (!nama) return null;
            const p = posisi[i];
            return (
              <div
                key={b.kunci}
                title={nama}
                className="absolute flex items-center gap-1 overflow-hidden rounded-full border border-primary/20 bg-primary/5 pr-2 pl-1 text-[10px] text-primary"
                style={{
                  left: p.kiri,
                  width: p.lebar,
                  top: (TINGGI_LAJUR_SOPIR - TINGGI_CHIP_SOPIR) / 2,
                  height: TINGGI_CHIP_SOPIR,
                  paddingLeft: p.kiri < 0 ? -p.kiri + 4 : undefined,
                }}
              >
                <User className="size-3 shrink-0" />
                <span className="truncate font-medium">{nama}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function TimelinePapanEsBalok({
  kendaraan,
  data,
  sekarang,
  onBukaRit,
  kepalaRef,
}: {
  kendaraan: KendaraanPapan[];
  data: PapanEsBalok;
  /** Kepala papan yang menempel — penggaris jam menempel tepat di bawahnya. */
  kepalaRef?: React.RefObject<HTMLElement | null>;
  /** epoch ms — diperbarui pemanggil tiap muat ulang berkala. */
  sekarang: number;
  onBukaRit: (k: KendaraanPapan, b: Blok) => void;
}) {
  const [ref, lebar] = useLebar<HTMLDivElement>();
  const sumbuRef = useRef<HTMLDivElement>(null);
  const sumbuIsiRef = useRef<HTMLDivElement>(null);
  // Top penggaris = tepi bawah kepala papan, dibaca langsung (tinggi kepala
  // bisa berubah saat tombolnya turun baris). Ditulis ke DOM tanpa state.
  useEffect(() => {
    function sync() {
      const kepala = kepalaRef?.current;
      if (kepala && sumbuRef.current) sumbuRef.current.style.top = `${kepala.getBoundingClientRect().bottom}px`;
    }
    sync();
    window.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    const ro = new ResizeObserver(sync);
    if (kepalaRef?.current) ro.observe(kepalaRef.current);
    return () => {
      window.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      ro.disconnect();
    };
  }, [kepalaRef]);
  const awal = useMemo(() => Date.parse(`${data.tanggal}T00:00:00+07:00`), [data.tanggal]);
  const lebarJam = Math.max(MIN_LEBAR_JAM, (lebar - KOLOM_INFO) / 24);
  const jam = jamSumbu(kendaraan, data, awal, sekarang, lebarJam);
  const xSekarang = sekarang >= awal && sekarang < awal + jam * JAM_MS ? KOLOM_INFO + ((sekarang - awal) / JAM_MS) * lebarJam : null;

  // isolate: z-index kolom armada (z-20/30) tidak boleh bersaing dengan judul
  // halaman yang menempel (z-20) — tanpa ini kartu armada menimpa judul saat digulir.
  // Penggaris jam menempel tepat di bawah kepala papan (seperti papan Es
  // Kristal): sengaja SAUDARA kontainer overflow-x-auto, bukan anaknya —
  // overflow-x membuat sticky vertikal tidak berlaku. Isinya mengikuti gulir
  // horizontal lewat transform (satu arah).
  return (
    <div className="isolate [--bayangan-kolom-armada:8px_0_10px_-6px_rgb(15_23_42/0.18)] dark:[--bayangan-kolom-armada:8px_0_12px_-6px_rgb(0_0_0/0.7)]">
      <div ref={sumbuRef} className="sticky z-30 flex border-b bg-card" style={{ top: "var(--tinggi-kepala-halaman, 0px)" }}>
        <div className="relative z-10 shrink-0 bg-card shadow-(--bayangan-kolom-armada)" style={{ width: KOLOM_INFO }} />
        <div className="min-w-0 flex-1 overflow-hidden border-l">
          <div ref={sumbuIsiRef} className="relative h-6" style={{ width: jam * lebarJam }}>
            {Array.from({ length: jam }, (_, h) => (
              <span
                key={h}
                title={h === 24 ? "Hari berikutnya" : undefined}
                className={cn(
                  "absolute top-0 flex h-full items-center border-r pl-1 text-[9px] tabular-nums text-muted-foreground",
                  h >= 24 && "bg-muted/40",
                  h === 24 && "border-l-2 border-l-muted-foreground/40 font-semibold"
                )}
                style={{ left: h * lebarJam, width: lebarJam }}
              >
                {String(h % 24).padStart(2, "0")}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div
        ref={ref}
        className="overflow-x-auto"
        onScroll={(e) => {
          if (sumbuIsiRef.current) sumbuIsiRef.current.style.transform = `translateX(${-e.currentTarget.scrollLeft}px)`;
        }}
      >
      <div className="relative" style={{ width: KOLOM_INFO + jam * lebarJam }}>
        <div className="relative flex flex-col gap-y-3 divide-y">
          {xSekarang != null && (
            <div aria-hidden className="pointer-events-none absolute inset-y-0 z-[15] w-px bg-destructive/70" style={{ left: xSekarang }}>
              <span className="absolute -top-0.5 -left-[3px] size-[7px] rounded-full bg-destructive" />
            </div>
          )}
          {kendaraan.map((k) => (
            <BarisKendaraan key={k.id} k={k} data={data} awal={awal} sekarang={sekarang} lebarJam={lebarJam} jam={jam} onBukaRit={onBukaRit} />
          ))}
        </div>
      </div>
      </div>
    </div>
  );
}

export function LegendaTimeline() {
  const item = (kelas: string, label: string) => (
    <span className="flex items-center gap-1.5">
      <span className={cn("h-3 w-5 rounded-sm border", kelas)} />
      {label}
    </span>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
      {item(GAYA.selesai, "Sudah kembali")}
      {item(GAYA.berjalan, "Sedang jalan")}
      {item(GAYA.perkiraan, "Belum/tak terdeteksi berangkat (perkiraan)")}
      {item(GAYA.lain, "Perjalanan tanpa DO")}
      <span className="flex items-center gap-1.5">
        <span className="h-1 w-5 rounded-full bg-amber-500/90" />
        Berhenti ≥5 menit
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-3 w-px bg-destructive/70" />
        Sekarang
      </span>
    </div>
  );
}
