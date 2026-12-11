"use client";

// Timeline Papan Pengiriman Es Balok — sumbu 00.00–24.00 WIB tanggal kirim,
// satu baris per kendaraan. DO ERP tidak menyimpan jam berangkat, jadi blok
// rit ditempatkan dari jejak GPS: rit ke-n = perjalanan ke-n (keluar pabrik →
// kembali). Rit yang belum punya perjalanan digambar putus-putus sebagai
// perkiraan; perjalanan lebih yang tidak punya DO digambar abu-abu.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Truck, UserRound } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { PapanEsBalok } from "@/lib/papan-pengiriman-es-balok-handlers";
import type { KendaraanPapan, RitBalok } from "@/lib/queries/papan-pengiriman-es-balok";
import type { Perjalanan } from "@/lib/pengiriman-es-balok/deteksi-perjalanan";

const KOLOM_INFO = 208;
const MIN_LEBAR_JAM = 34;
const TINGGI_BLOK = 58;
const JARAK_LAJUR = 4;
const PADDING_BARIS = 6;
const MIN_LEBAR_BLOK = 76;
const JAM_MS = 3600_000;
// Perkiraan untuk rit yang belum berangkat / tanpa GPS.
const DURASI_PERKIRAAN_MS = 4 * JAM_MS;
const BERANGKAT_BAWAAN_JAM = 4;

type JenisBlok = "selesai" | "berjalan" | "perkiraan" | "lain";

interface Blok {
  kunci: string;
  mulai: number;
  akhir: number;
  jenis: JenisBlok;
  rit?: RitBalok;
  urutan?: number;
  perjalanan?: Perjalanan;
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
  const perjalanan = (data.perjalanan[k.id] ?? []).filter((p) => p.keluar >= awal && p.keluar < akhirHari);
  const blok: Blok[] = [];
  k.rit.forEach((rit, i) => {
    const p = perjalanan[i];
    if (p) {
      blok.push({
        kunci: rit.id,
        mulai: p.keluar,
        akhir: p.kembali ?? Math.min(sekarang, akhirHari),
        jenis: p.kembali == null ? "berjalan" : "selesai",
        rit,
        urutan: i + 1,
        perjalanan: p,
      });
      return;
    }
    const sebelum = blok[blok.length - 1];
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
      akhir: p.kembali ?? Math.min(sekarang, akhirHari),
      jenis: "lain",
      perjalanan: p,
    })
  );
  return blok;
}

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

const GAYA: Record<JenisBlok, string> = {
  selesai: "border-primary/50 bg-primary/12 hover:bg-primary/20",
  berjalan: "border-emerald-500/70 bg-emerald-500/15 hover:bg-emerald-500/25",
  perkiraan: "border-dashed border-muted-foreground/40 bg-muted/30 text-muted-foreground hover:bg-muted/60",
  lain: "border-border bg-muted/60 text-muted-foreground",
};

function labelPerkiraan(data: PapanEsBalok, adaGps: boolean, awal: number, sekarang: number) {
  if (!adaGps) return "tanpa GPS";
  if (!data.denganJejak) return "memuat GPS…";
  if (sekarang >= awal + 24 * JAM_MS) return "tak terdeteksi GPS";
  if (sekarang < awal) return "terjadwal";
  return "belum berangkat";
}

function IsiBlok({ b, kapasitas, perkiraan }: { b: Blok; kapasitas: number | null; perkiraan: string }) {
  const waktu =
    b.jenis === "perkiraan"
      ? perkiraan
      : b.jenis === "berjalan"
        ? `${jamWib(b.mulai)} · sedang jalan`
        : `${jamWib(b.mulai)}–${jamWib(b.akhir)}`;
  if (!b.rit)
    return (
      <>
        <div className="truncate text-[11px] font-semibold leading-4">Tanpa DO</div>
        <div className="truncate text-[11px] leading-4">{waktu}</div>
      </>
    );
  return (
    <>
      <div className="truncate text-[11px] font-semibold leading-4">
        Rit {b.urutan} <span className="font-normal opacity-70">· {b.rit.nomor}</span>
      </div>
      <div className="truncate text-[11px] leading-4">
        {b.rit.pesanan.length} mitra · {ribuan(b.rit.setara)}
        {kapasitas ? `/${ribuan(kapasitas)}` : ""}
      </div>
      <div className="truncate text-[11px] leading-4 opacity-80">{waktu}</div>
    </>
  );
}

function BarisTimeline({
  k,
  data,
  awal,
  sekarang,
  lebarJam,
  infoGps,
  detailRit,
}: {
  k: KendaraanPapan;
  data: PapanEsBalok;
  awal: number;
  sekarang: number;
  lebarJam: number;
  infoGps: ReactNode;
  detailRit: (rit: RitBalok, urutan: number) => ReactNode;
}) {
  const keX = (ms: number) => ((ms - awal) / JAM_MS) * lebarJam;
  const blok = susunBlok(k, data, awal, sekarang);
  const posisi = blok.map((b) => ({ kunci: b.kunci, kiri: keX(b.mulai), lebar: Math.max(MIN_LEBAR_BLOK, keX(b.akhir) - keX(b.mulai)) }));
  const { lajur, jumlah } = aturLajur(posisi);
  const tinggi = jumlah * (TINGGI_BLOK + JARAK_LAJUR) - JARAK_LAJUR + PADDING_BARIS * 2;
  const sopir = k.rit.map((r) => r.sopir).find(Boolean) ?? k.sopirTetap;

  return (
    <div className="flex border-b last:border-b-0">
      <div
        className="sticky left-0 z-20 flex shrink-0 flex-col justify-center gap-0.5 border-r bg-card px-3 py-2"
        style={{ width: KOLOM_INFO, minHeight: tinggi }}
      >
        <div className="flex items-center gap-1.5">
          <Truck className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs font-semibold">{k.nama}</span>
        </div>
        {infoGps}
        <div className="flex items-center gap-1 truncate text-[11px] leading-4 text-muted-foreground">
          <UserRound className="size-3 shrink-0" />
          <span className="truncate">{sopir ?? "Sopir belum diisi"}</span>
        </div>
        <div className="text-[11px] leading-4 text-muted-foreground">
          {k.rit.length} rit · {ribuan(k.setara)} balok
        </div>
      </div>
      <div className="relative shrink-0" style={{ width: 24 * lebarJam, height: tinggi }}>
        {blok.map((b, i) => {
          const p = posisi[i];
          const atas = PADDING_BARIS + (lajur.get(b.kunci) ?? 0) * (TINGGI_BLOK + JARAK_LAJUR);
          const isi = (
            <>
              <IsiBlok b={b} kapasitas={k.kapasitas} perkiraan={labelPerkiraan(data, !!data.gps[k.id], awal, sekarang)} />
              {/* Titik berhenti ≥5 menit di luar pabrik (perkiraan bongkar). */}
              {b.perjalanan?.berhenti.map((h) => (
                <span
                  key={h.mulai}
                  className="absolute bottom-0.5 h-1 rounded-full bg-amber-500/80"
                  style={{ left: Math.max(0, keX(h.mulai) - p.kiri), width: Math.max(3, keX(h.selesai) - keX(h.mulai)) }}
                  title={`Berhenti ${jamWib(h.mulai)}–${jamWib(h.selesai)}`}
                />
              ))}
            </>
          );
          const kelas = cn(
            "absolute z-10 overflow-hidden rounded-md border px-2 py-1 text-left transition-colors",
            GAYA[b.jenis]
          );
          const gaya = { left: p.kiri, width: p.lebar, top: atas, height: TINGGI_BLOK };
          if (!b.rit)
            return (
              <div key={b.kunci} className={kelas} style={gaya} title="Perjalanan keluar pabrik tanpa DO di ERP">
                {isi}
              </div>
            );
          return (
            <Popover key={b.kunci}>
              <PopoverTrigger render={<button type="button" className={kelas} style={gaya} />}>{isi}</PopoverTrigger>
              <PopoverContent align="start" className="w-auto p-0">
                {detailRit(b.rit, b.urutan!)}
              </PopoverContent>
            </Popover>
          );
        })}
      </div>
    </div>
  );
}

export function TimelinePapanEsBalok({
  kendaraan,
  data,
  sekarang,
  infoGps,
  detailRit,
}: {
  kendaraan: KendaraanPapan[];
  data: PapanEsBalok;
  /** epoch ms — diperbarui pemanggil tiap muat ulang berkala. */
  sekarang: number;
  infoGps: (k: KendaraanPapan) => ReactNode;
  detailRit: (rit: RitBalok, urutan: number) => ReactNode;
}) {
  const [ref, lebar] = useLebar<HTMLDivElement>();
  const awal = useMemo(() => Date.parse(`${data.tanggal}T00:00:00+07:00`), [data.tanggal]);
  const lebarJam = Math.max(MIN_LEBAR_JAM, (lebar - KOLOM_INFO) / 24);
  const xSekarang = sekarang >= awal && sekarang < awal + 24 * JAM_MS ? ((sekarang - awal) / JAM_MS) * lebarJam : null;

  return (
    <div ref={ref} className="overflow-x-auto rounded-xl border bg-card">
      <div className="relative" style={{ width: KOLOM_INFO + 24 * lebarJam }}>
        {/* Penggaris jam */}
        <div className="sticky top-0 z-30 flex border-b bg-card">
          <div className="sticky left-0 z-30 shrink-0 border-r bg-card px-3 py-1.5 text-[11px] font-medium text-muted-foreground" style={{ width: KOLOM_INFO }}>
            Kendaraan
          </div>
          <div className="relative h-7 shrink-0" style={{ width: 24 * lebarJam }}>
            {Array.from({ length: 24 }, (_, h) => (
              <span
                key={h}
                className="absolute top-0 flex h-full items-center border-l pl-1 text-[11px] tabular-nums text-muted-foreground"
                style={{ left: h * lebarJam, width: lebarJam }}
              >
                {String(h).padStart(2, "0")}
              </span>
            ))}
          </div>
        </div>

        {/* Garis jam di latar */}
        <div aria-hidden className="pointer-events-none absolute inset-y-0" style={{ left: KOLOM_INFO, width: 24 * lebarJam }}>
          {Array.from({ length: 24 }, (_, h) => (
            <div key={h} className="absolute top-0 h-full border-l border-border/50" style={{ left: h * lebarJam }} />
          ))}
          {xSekarang != null && <div className="absolute inset-y-0 z-[15] w-px bg-destructive/70" style={{ left: xSekarang }} />}
        </div>

        {kendaraan.map((k) => (
          <BarisTimeline
            key={k.id}
            k={k}
            data={data}
            awal={awal}
            sekarang={sekarang}
            lebarJam={lebarJam}
            infoGps={infoGps(k)}
            detailRit={detailRit}
          />
        ))}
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
        <span className="h-1 w-5 rounded-full bg-amber-500/80" />
        Berhenti ≥5 menit
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-3 w-px bg-destructive/70" />
        Sekarang
      </span>
    </div>
  );
}
