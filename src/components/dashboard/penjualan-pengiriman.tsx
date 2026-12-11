"use client";

// Panel "Penjualan" di Validasi Rute: peluang penjualan di sepanjang jalur —
// mitra sekitar yang belum pesan dan calon mitra (Overture). Terpisah dari
// panel Kesimpulan, berbagi data lewat kesimpulan-data. Masing-masing daftar
// punya pencarian dan filter; penanda di peta mengikuti hasil filter.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { MapPin, RotateCcw, Search, Store, TrendingUp, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TautanGoogleMaps } from "@/components/ui/ikon-google-maps";
import { cn } from "@/lib/utils";
import { formatTime } from "@/lib/format";
import { formatJarakM } from "@/lib/klasifikasi-berhenti";
import {
  labelJenisUsaha,
  pilihCalonMitra,
  pilihMitraSekitar,
  tautanGoogleMaps,
  type KelompokMitra,
  type MitraSekitar,
  type TempatOverture,
} from "@/lib/kesimpulan/penjualan";
import { useDataKesimpulan } from "@/components/dashboard/kesimpulan-data";

/** Penanda peluang penjualan di peta (RouteMap). */
export interface PenandaPenjualan {
  jenis: "mitra" | "calon";
  id: string;
  nama: string;
  lat: number;
  lng: number;
  kelompok?: KelompokMitra;
  /** Jenis usaha calon mitra (label siap tampil). */
  jenisUsaha?: string;
  /** Rincian untuk tooltip pin (lihat popup-penanda-penjualan.tsx). */
  marketing?: string | null;
  wilayah?: string | null;
  kecamatan?: string | null;
  // Mitra belum pesan
  terakhirPesan?: string | null; // YYYY-MM-DD
  hariSejakPesan?: number | null;
  intervalHari?: number | null;
  rataKantong?: number | null;
  // Calon mitra
  alamat?: string | null;
  telepon?: string | null;
  jamBuka?: string | null;
  /** Jarak ke mitra terdekat yang dipakai memperkirakan wilayah (m). */
  acuanJarakM?: number | null;
}

type Titik = { lat: number; lng: number };
type Calon = TempatOverture & { jarakM: number };

const KELOMPOK: { k: KelompokMitra; label: string; titik: string; garis: string; chip: string }[] = [
  {
    k: "telat_pesan",
    label: "Telat pesan",
    titik: "bg-rose-500",
    garis: "before:bg-rose-500",
    chip: "border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400",
  },
  {
    k: "tidur",
    label: "Tidur",
    titik: "bg-amber-500",
    garis: "before:bg-amber-500",
    chip: "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  },
  {
    k: "belum_pernah",
    label: "Belum pernah pesan",
    titik: "bg-sky-500",
    garis: "before:bg-sky-500",
    chip: "border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400",
  },
  {
    k: "belum_jadwal",
    label: "Belum jadwal pesan",
    titik: "bg-slate-400",
    garis: "before:bg-slate-400",
    chip: "border-foreground/15 bg-background text-muted-foreground",
  },
];
const GAYA = Object.fromEntries(KELOMPOK.map((g) => [g.k, g])) as Record<KelompokMitra, (typeof KELOMPOK)[number]>;

const JARAK_CALON: { label: string; m: number }[] = [
  { label: "≤ 100 m", m: 100 },
  { label: "≤ 300 m", m: 300 },
  { label: "≤ 500 m", m: 500 },
];

const CHIP = "inline-flex shrink-0 items-center rounded border px-1.5 py-px text-[10px] leading-4";

// Batas baris tiap daftar sebelum "Tampilkan semua" (tangkapan Bagikan
// selalu memakai batas ini).
const BATAS_DAFTAR = 8;

const FMT_TGL = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });
const tglPendek = (s: string) => FMT_TGL.format(new Date(`${s}T00:00:00Z`));
const jamDariMs = (ms: number) => formatTime(new Date(ms).toISOString());
const normal = (s: string) => s.toLocaleLowerCase("id-ID").normalize("NFKD").replace(/[̀-ͯ]/g, "");

export function PenjualanPengiriman({
  jalur,
  waktuJalur,
  jadwalId,
  tanggal,
  kapasitas,
  muatan,
  ringkas,
  onFokus,
  onPenanda,
}: {
  jalur: Titik[];
  waktuJalur: (number | null)[];
  jadwalId: number;
  // Tanggal operasional (businessDate dialog), YYYY-MM-DD.
  tanggal: string;
  kapasitas: number | null;
  muatan: number;
  ringkas: boolean;
  onFokus: (f: Titik) => void;
  onPenanda: (p: PenandaPenjualan[]) => void;
}) {
  const sumber = useDataKesimpulan(jadwalId, tanggal);
  const data = sumber.keadaan === "siap" ? sumber.data : null;

  const [tab, setTab] = useState<"mitra" | "calon">("mitra");
  // Filter mitra
  const [cariMitra, setCariMitra] = useState("");
  const [kelompokPilih, setKelompokPilih] = useState<Set<KelompokMitra>>(new Set());
  const [marketingPilih, setMarketingPilih] = useState("");
  const [semuaMitra, setSemuaMitra] = useState(false);
  // Filter calon
  const [cariCalon, setCariCalon] = useState("");
  const [usahaPilih, setUsahaPilih] = useState<Set<string>>(new Set());
  const [jarakMaks, setJarakMaks] = useState<number | null>(null);
  const [semuaCalon, setSemuaCalon] = useState(false);

  const mitra = useMemo(
    () => (data && jalur.length > 1 ? pilihMitraSekitar(data.mitra, jalur, waktuJalur, data.tanggal, data.ambang) : []),
    [data, jalur, waktuJalur]
  );
  const calon = useMemo(
    () => (data && jalur.length > 1 ? pilihCalonMitra(data.overture, data.pinMitra, jalur, data.ambang) : []),
    [data, jalur]
  );

  const hitungKelompok = useMemo(() => {
    const n = new Map<KelompokMitra, number>();
    for (const m of mitra) n.set(m.kelompok, (n.get(m.kelompok) ?? 0) + 1);
    return n;
  }, [mitra]);
  const daftarMarketing = useMemo(
    () => [...new Set(mitra.map((m) => m.marketing ?? ""))].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, "id"))),
    [mitra]
  );
  const daftarUsaha = useMemo(() => {
    const n = new Map<string, number>();
    for (const c of calon) {
      const l = labelJenisUsaha(c.kategori);
      n.set(l, (n.get(l) ?? 0) + 1);
    }
    return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "id"));
  }, [calon]);

  // Di tangkapan Bagikan filter diabaikan: gambar memuat ringkasan apa adanya.
  const mitraTersaring = useMemo(() => {
    if (ringkas) return mitra;
    const q = normal(cariMitra.trim());
    return mitra.filter(
      (m) =>
        (kelompokPilih.size === 0 || kelompokPilih.has(m.kelompok)) &&
        (marketingPilih === "" || (m.marketing ?? "") === marketingPilih || (marketingPilih === "-" && !m.marketing)) &&
        (q === "" || normal(`${m.nama} ${m.marketing ?? ""}`).includes(q))
    );
  }, [ringkas, mitra, cariMitra, kelompokPilih, marketingPilih]);
  const calonTersaring = useMemo(() => {
    if (ringkas) return calon;
    const q = normal(cariCalon.trim());
    return calon.filter(
      (c) =>
        (usahaPilih.size === 0 || usahaPilih.has(labelJenisUsaha(c.kategori))) &&
        (jarakMaks == null || c.jarakM <= jarakMaks) &&
        (q === "" || normal(`${c.nama} ${c.alamat ?? ""} ${labelJenisUsaha(c.kategori)}`).includes(q))
    );
  }, [ringkas, calon, cariCalon, usahaPilih, jarakMaks]);

  // Penanda peta mengikuti daftar yang tampil (hasil filter, 8 teratas atau
  // semua setelah "Tampilkan semua"), untuk kedua daftar sekaligus.
  const batasMitra = ringkas || !semuaMitra ? BATAS_DAFTAR : Infinity;
  const batasCalon = ringkas || !semuaCalon ? BATAS_DAFTAR : Infinity;
  const penanda = useMemo<PenandaPenjualan[]>(
    () => [
      ...mitraTersaring.slice(0, batasMitra).map((m) => ({
        jenis: "mitra" as const, id: m.bpId, nama: m.nama, lat: m.lat, lng: m.lng, kelompok: m.kelompok,
        marketing: m.marketing, wilayah: m.wilayah ?? null, kecamatan: m.kecamatan ?? null,
        terakhirPesan: data ? (m.tanggalPesanan.find((d) => d < data.tanggal) ?? null) : null,
        hariSejakPesan: m.hariSejakPesan, intervalHari: m.intervalHari, rataKantong: m.rataKantong,
      })),
      ...calonTersaring.slice(0, batasCalon).map((c) => ({
        jenis: "calon" as const, id: c.id, nama: c.nama, lat: c.lat, lng: c.lng, jenisUsaha: labelJenisUsaha(c.kategori),
        marketing: c.marketing ?? null, wilayah: c.wilayah ?? null, kecamatan: c.kecamatan ?? null,
        alamat: c.alamat, telepon: c.telepon ?? null, jamBuka: c.jamBuka ?? null, acuanJarakM: c.acuanJarakM ?? null,
      })),
    ],
    [data, mitraTersaring, calonTersaring, batasMitra, batasCalon]
  );
  useEffect(() => {
    onPenanda(penanda);
  }, [penanda, onPenanda]);
  // Panel dilepas (ganti jadwal / Draft) → penanda di peta ikut hilang.
  useEffect(() => () => onPenanda([]), [onPenanda]);

  const kotak = "flex flex-col gap-2.5 rounded-lg border bg-muted/30 p-3 text-xs";
  const sisaKapasitas = kapasitas != null ? kapasitas - muatan : 0;
  const judul = (
    <span className="flex items-center gap-1.5 text-sm font-semibold">
      <TrendingUp className="size-4 text-primary" />
      Penjualan
    </span>
  );
  const tandaSiap = {
    "data-kesimpulan": jadwalId,
    "data-kesimpulan-siap": String(sumber.keadaan !== "memuat"),
  };

  if (sumber.keadaan === "memuat") {
    return (
      <div className={kotak} {...tandaSiap}>
        <div className="flex items-center justify-between gap-2">
          {judul}
          <span className="text-muted-foreground">Memuat peluang penjualan…</span>
        </div>
      </div>
    );
  }
  if (sumber.keadaan === "galat") {
    return (
      <div className={kotak} {...tandaSiap}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {judul}
          <span className="flex items-center gap-2 text-destructive">
            Gagal memuat: {sumber.galat}
            {!ringkas && (
              <Button size="xs" variant="outline" onClick={sumber.cobaLagi}>
                <RotateCcw /> Coba lagi
              </Button>
            )}
          </span>
        </div>
      </div>
    );
  }

  const koridor = formatJarakM(sumber.data.ambang.koridorM);
  const kepala = (
    <div className="flex flex-wrap items-center gap-2">
      {judul}
      <span className="text-[11px] text-muted-foreground">dalam {koridor} dari jalur</span>
      {sisaKapasitas > 0 && (
        <span
          className={cn(CHIP, "ml-auto border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400")}
          title="Sisa kapasitas armada bisa ditawarkan ke mitra di sekitar jalur"
        >
          Sisa {sisaKapasitas.toLocaleString("id-ID")} kantong
        </span>
      )}
    </div>
  );

  if (jalur.length < 2) {
    return (
      <div className={kotak} {...tandaSiap}>
        {kepala}
        <p className="text-muted-foreground">Belum ada jalur untuk mencari peluang di sekitar rute.</p>
      </div>
    );
  }

  // Tangkapan Bagikan: kedua daftar bertumpuk tanpa kontrol.
  if (ringkas) {
    return (
      <div className={kotak} {...tandaSiap}>
        {kepala}
        <JudulBagian ikon={<Users className="size-3.5" />} label="Mitra belum pesan" n={mitra.length} />
        <DaftarMitra daftar={mitra.slice(0, BATAS_DAFTAR)} tanggal={sumber.data.tanggal} />
        {mitra.length > BATAS_DAFTAR && (
          <p className="text-[11px] text-muted-foreground">+{mitra.length - BATAS_DAFTAR} mitra lainnya</p>
        )}
        <JudulBagian ikon={<Store className="size-3.5" />} label="Calon mitra" n={calon.length} />
        <DaftarCalon daftar={calon.slice(0, BATAS_DAFTAR)} />
        {calon.length > BATAS_DAFTAR && (
          <p className="text-[11px] text-muted-foreground">+{calon.length - BATAS_DAFTAR} calon lainnya</p>
        )}
      </div>
    );
  }

  const filterMitraAktif = cariMitra.trim() !== "" || kelompokPilih.size > 0 || marketingPilih !== "";
  const filterCalonAktif = cariCalon.trim() !== "" || usahaPilih.size > 0 || jarakMaks != null;

  return (
    <div className={kotak} {...tandaSiap}>
      {/* Kepala, tab, pencarian, dan filter tetap di atas saat daftar digulir. */}
      <div className="sticky top-0 z-10 -mx-3 -mt-3 flex flex-col gap-2 rounded-t-[inherit] border-b border-foreground/10 bg-popover px-3 pt-3 pb-2.5 shadow-[0_6px_10px_-8px_rgba(0,0,0,0.35)]">
      {kepala}

      {/* Pilihan daftar */}
      <div role="tablist" aria-label="Jenis peluang" className="grid grid-cols-2 gap-1 rounded-lg bg-muted/60 p-1">
        <TombolTab aktif={tab === "mitra"} onClick={() => setTab("mitra")} ikon={<Users className="size-3.5" />}>
          Belum pesan
          <Angka n={mitra.length} tersaring={filterMitraAktif ? mitraTersaring.length : null} />
        </TombolTab>
        <TombolTab aktif={tab === "calon"} onClick={() => setTab("calon")} ikon={<Store className="size-3.5" />}>
          Calon mitra
          <Angka n={calon.length} tersaring={filterCalonAktif ? calonTersaring.length : null} />
        </TombolTab>
      </div>

      {tab === "mitra" ? (
        <div className="flex flex-col gap-2">
          <KotakCari nilai={cariMitra} onUbah={setCariMitra} placeholder="Cari nama mitra atau marketing" />
          <div className="flex flex-wrap gap-1">
            {KELOMPOK.map((g) => {
              const n = hitungKelompok.get(g.k) ?? 0;
              if (n === 0) return null;
              return (
                <ChipFilter
                  key={g.k}
                  aktif={kelompokPilih.has(g.k)}
                  onClick={() => setKelompokPilih((s) => alih(s, g.k))}
                  titik={g.titik}
                  label={g.label}
                  n={n}
                />
              );
            })}
          </div>
          {daftarMarketing.length > 1 && (
            <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
              Marketing
              <select
                value={marketingPilih}
                onChange={(e) => setMarketingPilih(e.target.value)}
                className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs text-foreground"
              >
                <option value="">Semua marketing</option>
                {daftarMarketing.map((m) => (
                  <option key={m || "-"} value={m || "-"}>
                    {m || "Tanpa marketing"}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <KotakCari nilai={cariCalon} onUbah={setCariCalon} placeholder="Cari nama, alamat, atau jenis usaha" />
          <div className="flex flex-wrap gap-1">
            {JARAK_CALON.map((j) => (
              <ChipFilter
                key={j.m}
                aktif={jarakMaks === j.m}
                onClick={() => setJarakMaks((v) => (v === j.m ? null : j.m))}
                label={`${j.label} dari jalur`}
              />
            ))}
          </div>
          {daftarUsaha.length > 1 && (
            <div className="no-scrollbar -mx-1 flex gap-1 overflow-x-auto px-1 pb-0.5">
              {daftarUsaha.map(([label, n]) => (
                <ChipFilter
                  key={label}
                  aktif={usahaPilih.has(label)}
                  onClick={() => setUsahaPilih((s) => alih(s, label))}
                  label={label}
                  n={n}
                />
              ))}
            </div>
          )}
        </div>
      )}
      </div>

      {tab === "mitra" ? (
        <div role="tabpanel" className="flex flex-col gap-2">
          {mitra.length === 0 ? (
            <Kosong>Tidak ada mitra dalam {koridor} dari jalur yang belum pesan.</Kosong>
          ) : mitraTersaring.length === 0 ? (
            <Kosong
              onReset={() => {
                setCariMitra("");
                setKelompokPilih(new Set());
                setMarketingPilih("");
              }}
            >
              Tidak ada mitra yang cocok dengan filter.
            </Kosong>
          ) : (
            <>
              <DaftarMitra daftar={mitraTersaring.slice(0, batasMitra)} tanggal={sumber.data.tanggal} onFokus={onFokus} />
              {mitraTersaring.length > BATAS_DAFTAR && (
                <TombolSemua semua={semuaMitra} n={mitraTersaring.length} onClick={() => setSemuaMitra((v) => !v)} />
              )}
            </>
          )}
        </div>
      ) : (
        <div role="tabpanel" className="flex flex-col gap-2">
          {calon.length === 0 ? (
            <Kosong>Tidak ada calon mitra di sekitar jalur.</Kosong>
          ) : calonTersaring.length === 0 ? (
            <Kosong
              onReset={() => {
                setCariCalon("");
                setUsahaPilih(new Set());
                setJarakMaks(null);
              }}
            >
              Tidak ada calon mitra yang cocok dengan filter.
            </Kosong>
          ) : (
            <>
              <DaftarCalon daftar={calonTersaring.slice(0, batasCalon)} onFokus={onFokus} />
              {calonTersaring.length > BATAS_DAFTAR && (
                <TombolSemua semua={semuaCalon} n={calonTersaring.length} onClick={() => setSemuaCalon((v) => !v)} />
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function alih<T>(s: Set<T>, v: T): Set<T> {
  const baru = new Set(s);
  if (baru.has(v)) baru.delete(v);
  else baru.add(v);
  return baru;
}

function Angka({ n, tersaring }: { n: number; tersaring: number | null }) {
  return (
    <span className="rounded-full bg-foreground/10 px-1.5 text-[10px] font-semibold tabular-nums">
      {tersaring != null ? `${tersaring}/${n}` : n}
    </span>
  );
}

function TombolTab({
  aktif,
  onClick,
  ikon,
  children,
}: {
  aktif: boolean;
  onClick: () => void;
  ikon: ReactNode;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={aktif}
      onClick={onClick}
      className={cn(
        "flex min-w-0 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors",
        aktif ? "bg-background text-foreground shadow-sm ring-1 ring-foreground/10" : "text-muted-foreground hover:text-foreground"
      )}
    >
      {ikon}
      <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">{children}</span>
    </button>
  );
}

function KotakCari({ nilai, onUbah, placeholder }: { nilai: string; onUbah: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        value={nilai}
        onChange={(e) => onUbah(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-8 w-full rounded-md border bg-background pr-7 pl-7 text-xs outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&::-webkit-search-cancel-button]:hidden"
      />
      {nilai && (
        <button
          type="button"
          aria-label="Hapus pencarian"
          onClick={() => onUbah("")}
          className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function ChipFilter({
  aktif,
  onClick,
  label,
  n,
  titik,
}: {
  aktif: boolean;
  onClick: () => void;
  label: string;
  n?: number;
  titik?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={aktif}
      onClick={onClick}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors",
        aktif
          ? "border-primary/50 bg-primary/15 text-foreground"
          : "border-foreground/15 bg-background/60 text-muted-foreground hover:text-foreground"
      )}
    >
      {/* Pin tetes kecil, sama bentuknya dengan penanda mitra di peta. */}
      {titik && <span className={cn("size-2 -rotate-45 rounded-[50%_50%_50%_0]", titik)} />}
      {label}
      {n != null && <span className="tabular-nums opacity-70">{n}</span>}
    </button>
  );
}

function Kosong({ children, onReset }: { children: ReactNode; onReset?: () => void }) {
  return (
    <div className="flex flex-col items-start gap-1.5 rounded-md border border-dashed border-foreground/15 px-3 py-3 text-muted-foreground">
      <span>{children}</span>
      {onReset && (
        <button type="button" className="text-[11px] text-primary hover:underline" onClick={onReset}>
          Hapus filter
        </button>
      )}
    </div>
  );
}

// Sakelar "Tampilkan semua" yang menempel di dasar panel saat daftar digulir.
function TombolSemua({ semua, n, onClick }: { semua: boolean; n: number; onClick: () => void }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-3 -mb-3 mt-1 rounded-b-[inherit] border-t border-foreground/10 bg-popover px-3 py-2 shadow-[0_-6px_10px_-8px_rgba(0,0,0,0.35)]">
      <button
        type="button"
        role="switch"
        aria-checked={semua}
        onClick={onClick}
        className="flex w-full items-center gap-2 text-left text-[11px]"
      >
        <span
          className={cn(
            "relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors",
            semua ? "bg-primary" : "bg-muted-foreground/30"
          )}
        >
          <span
            className={cn(
              "absolute size-3 rounded-full bg-white shadow-sm transition-transform",
              semua ? "translate-x-3.5" : "translate-x-0.5"
            )}
          />
        </span>
        <span className={semua ? "text-foreground" : "text-muted-foreground"}>
          Tampilkan semua <span className="tabular-nums">({n})</span>
        </span>
        <span className="ml-auto text-muted-foreground tabular-nums">{semua ? n : BATAS_DAFTAR} tampil</span>
      </button>
    </div>
  );
}

function JudulBagian({ ikon, label, n }: { ikon: ReactNode; label: string; n: number }) {
  return (
    <p className="mt-1 flex items-center gap-1.5 font-medium">
      {ikon}
      {label} <span className="text-muted-foreground">({n})</span>
    </p>
  );
}

function DaftarMitra({ daftar, tanggal, onFokus }: { daftar: MitraSekitar[]; tanggal: string; onFokus?: (f: Titik) => void }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {daftar.map((m) => {
        const terakhir = m.tanggalPesanan.find((d) => d < tanggal);
        const g = GAYA[m.kelompok];
        return (
          <li key={m.bpId}>
            <button
              type="button"
              disabled={!onFokus}
              title={onFokus ? "Tampilkan di peta" : undefined}
              onClick={() => onFokus?.({ lat: m.lat, lng: m.lng })}
              className={cn(
                "relative flex w-full flex-col gap-1 overflow-hidden rounded-md border border-foreground/10 bg-background/50 py-1.5 pr-2 pl-3 text-left",
                "before:absolute before:inset-y-0 before:left-0 before:w-1",
                g.garis,
                "enabled:hover:border-foreground/20 enabled:hover:bg-background"
              )}
            >
              <span className="flex items-start gap-1.5">
                <span className="min-w-0 flex-1 truncate font-medium">{m.nama}</span>
                <span className={cn(CHIP, g.chip)}>{g.label}</span>
              </span>
              <span className="text-[11px] text-muted-foreground">
                {[
                  m.marketing ?? "Tanpa marketing",
                  terakhir ? `pesan terakhir ${tglPendek(terakhir)}` : "belum pernah pesan",
                  m.rataKantong != null ? `±${Math.round(m.rataKantong)} kantong/pesanan` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <MapPin className="size-3" />
                dilewati {formatJarakM(m.jarakM)}
                {m.lewatPada != null && ` · ${jamDariMs(m.lewatPada)}`}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function DaftarCalon({ daftar, onFokus }: { daftar: Calon[]; onFokus?: (f: Titik) => void }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {daftar.map((c) => (
        <li
          key={c.id}
          className="flex items-start gap-2 rounded-md border border-foreground/10 bg-background/50 px-2 py-1.5 hover:border-foreground/20"
        >
          <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
            <Store className="size-3.5" />
          </span>
          <button
            type="button"
            disabled={!onFokus}
            title={onFokus ? "Tampilkan di peta" : undefined}
            onClick={() => onFokus?.({ lat: c.lat, lng: c.lng })}
            className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
          >
            <span className="truncate font-medium">{c.nama}</span>
            <span className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
              <span className={cn(CHIP, "border-foreground/15 bg-background")}>{labelJenisUsaha(c.kategori)}</span>
              {formatJarakM(c.jarakM)} dari jalur
            </span>
            {c.alamat && <span className="truncate text-[11px] text-muted-foreground">{c.alamat}</span>}
          </button>
          {onFokus && <TautanGoogleMaps href={tautanGoogleMaps(c.lat, c.lng)} className="mt-0.5" />}
        </li>
      ))}
    </ul>
  );
}
