"use client";

// Laci Penjualan Validasi Rute Es Balok: mitra di sekitar jalur yang belum
// pesan (telat pesan, tidur, belum pernah, belum jadwal) dan calon mitra
// (Overture). Data dimuat sekali per jalur; pemilihan di klien. Daftar yang
// tampil juga dikirim ke peta sebagai penanda.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Loader2, MapPin, RotateCw, Store, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TautanGoogleMaps } from "@/components/ui/ikon-google-maps";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/lib/action-result";
import type { AmbangKesimpulan } from "@/lib/kesimpulan/ambang";
import {
  labelJenisUsaha,
  pilihCalonMitra,
  pilihMitraSekitar,
  tautanGoogleMaps,
  type KelompokMitra,
  type MitraSekitar,
} from "@/lib/kesimpulan/penjualan";
import { formatJarakM } from "@/lib/klasifikasi-berhenti";
import type { DataPenjualanEsBalok } from "@/lib/validasi-rute-es-balok-handlers";
import type { FokusPeta } from "./log-pergerakan";
import type { PenandaPenjualanEsBalok } from "./peta";

type Titik = { lat: number; lng: number };
type Calon = ReturnType<typeof pilihCalonMitra>[number];

const KELOMPOK: { k: KelompokMitra; label: string; garis: string; chip: string }[] = [
  { k: "telat_pesan", label: "Telat pesan", garis: "before:bg-rose-500", chip: "border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400" },
  { k: "tidur", label: "Tidur", garis: "before:bg-amber-500", chip: "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400" },
  { k: "belum_pernah", label: "Belum pernah pesan", garis: "before:bg-sky-500", chip: "border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400" },
  { k: "belum_jadwal", label: "Belum jadwal pesan", garis: "before:bg-slate-400", chip: "border-foreground/15 bg-background text-muted-foreground" },
];

const CHIP = "inline-flex shrink-0 items-center rounded border px-1.5 py-px text-[10px] leading-4";
const BATAS = 8;
const FMT_TGL = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });
const tglPendek = (s: string) => FMT_TGL.format(new Date(`${s}T00:00:00Z`));
const jamWib = (ms: number) =>
  new Date(ms).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

export function PenjualanEsBalok({
  aktif,
  ritId,
  tanggal,
  jalur,
  waktuJalur,
  kapasitas,
  muatan,
  ambang,
  muat,
  onFokus,
  onPenanda,
}: {
  // Laci terbuka; saat tidak aktif penanda dikosongkan, data tetap tersimpan.
  aktif: boolean;
  ritId: string;
  // Tanggal rit (YYYY-MM-DD) — pembanding "pesan terakhir".
  tanggal: string;
  jalur: Titik[];
  waktuJalur: (number | null)[];
  kapasitas: number | null;
  muatan: number;
  ambang: AmbangKesimpulan;
  muat: (ritId: string, jalur: Titik[]) => Promise<ActionResult<DataPenjualanEsBalok>>;
  onFokus: (f: FokusPeta) => void;
  onPenanda: (p: PenandaPenjualanEsBalok[]) => void;
}) {
  // Kunci jalur: muat ulang hanya bila jalur sungguh berubah (bukan tiap refresh data dialog).
  const kunci = `${ritId}|${jalur.length}|${jalur[0]?.lat},${jalur[0]?.lng}|${jalur.at(-1)?.lat},${jalur.at(-1)?.lng}`;
  const [percobaan, setPercobaan] = useState(0);
  const [hasil, setHasil] = useState<{ kunci: string; percobaan: number; r: ActionResult<DataPenjualanEsBalok> } | null>(null);
  const [semua, setSemua] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!aktif || jalur.length < 2) return;
    if (hasil?.kunci === kunci && hasil.percobaan === percobaan) return;
    let batal = false;
    muat(ritId, jalur)
      .catch((): ActionResult<DataPenjualanEsBalok> => ({ success: false, error: "Gagal memuat peluang penjualan — periksa koneksi." }))
      .then((r) => {
        if (!batal) setHasil({ kunci, percobaan, r });
      });
    return () => {
      batal = true;
    };
    // `hasil` sengaja tidak jadi dependensi: efek hanya dipicu perubahan kunci/percobaan/aktif.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aktif, kunci, percobaan, muat, ritId]);

  const sesuai = hasil?.kunci === kunci && hasil.percobaan === percobaan ? hasil.r : null;
  const data = sesuai?.success ? sesuai.data : null;
  const galat = sesuai && !sesuai.success ? sesuai.error : null;

  const mitra = useMemo(
    () => (data && jalur.length > 1 ? pilihMitraSekitar(data.mitra, jalur, waktuJalur, tanggal, ambang) : []),
    [data, jalur, waktuJalur, tanggal, ambang]
  );
  const calon = useMemo(
    () => (data && jalur.length > 1 ? pilihCalonMitra(data.overture, data.mitra, jalur, ambang) : []),
    [data, jalur, ambang]
  );
  const perKelompok = useMemo(
    () => KELOMPOK.map((g) => ({ ...g, daftar: mitra.filter((m) => m.kelompok === g.k) })).filter((g) => g.daftar.length > 0),
    [mitra]
  );

  const batas = (id: string) => (semua.has(id) ? Infinity : BATAS);
  const penanda = useMemo<PenandaPenjualanEsBalok[]>(() => {
    if (!aktif) return [];
    const dariMitra = perKelompok.flatMap((g) =>
      g.daftar.slice(0, semua.has(g.k) ? Infinity : BATAS).map((m) => ({
        jenis: "mitra" as const,
        id: m.bpId,
        nama: m.nama,
        lat: m.lat,
        lng: m.lng,
        keterangan: `${g.label} · ${keteranganMitra(m, tanggal)}`,
      }))
    );
    const dariCalon = calon.slice(0, semua.has("calon") ? Infinity : BATAS).map((c) => ({
      jenis: "calon" as const,
      id: c.id,
      nama: c.nama,
      lat: c.lat,
      lng: c.lng,
      keterangan: `${labelJenisUsaha(c.kategori)} · ${formatJarakM(c.jarakM)} dari jalur`,
    }));
    return [...dariMitra, ...dariCalon];
  }, [aktif, perKelompok, calon, semua, tanggal]);
  useEffect(() => {
    onPenanda(penanda);
  }, [penanda, onPenanda]);
  useEffect(() => () => onPenanda([]), [onPenanda]);

  const alih = (id: string) =>
    setSemua((s) => {
      const b = new Set(s);
      if (!b.delete(id)) b.add(id);
      return b;
    });

  const sisa = kapasitas != null ? kapasitas - muatan : 0;
  const kepala = (
    <div className="flex flex-wrap items-center gap-2">
      <span className="flex items-center gap-1.5 text-sm font-semibold">
        <TrendingUp className="size-4 text-primary" />
        Penjualan
      </span>
      <span className="text-[11px] text-muted-foreground">dalam {formatJarakM(ambang.koridorM)} dari jalur</span>
      {sisa > 0 && (
        <span
          className={cn(CHIP, "ml-auto border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400")}
          title="Sisa kapasitas armada bisa ditawarkan ke mitra di sekitar jalur"
        >
          Sisa {sisa.toLocaleString("id-ID")} balok
        </span>
      )}
    </div>
  );

  let isi: ReactNode;
  if (jalur.length < 2) {
    isi = <p className="text-muted-foreground">Belum ada jalur (jejak GPS atau rute rencana) untuk mencari peluang.</p>;
  } else if (galat) {
    isi = (
      <div className="flex flex-col items-start gap-2">
        <p className="text-destructive">{galat}</p>
        <Button size="xs" variant="outline" onClick={() => setPercobaan((n) => n + 1)}>
          <RotateCw /> Coba lagi
        </Button>
      </div>
    );
  } else if (!data) {
    isi = (
      <p className="flex items-center gap-1.5 text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" /> Memuat peluang penjualan…
      </p>
    );
  } else {
    isi = (
      <>
        {perKelompok.length === 0 && <Kosong>Tidak ada mitra di sekitar jalur yang belum pesan.</Kosong>}
        {perKelompok.map((g) => (
          <section key={g.k} className="flex flex-col gap-1.5">
            <Judul n={g.daftar.length}>{g.label}</Judul>
            <ul className="flex flex-col gap-1.5">
              {g.daftar.slice(0, batas(g.k)).map((m) => (
                <li key={m.bpId} className={cn("relative flex items-start gap-1 overflow-hidden rounded-md border border-foreground/10 bg-background/50 before:absolute before:inset-y-0 before:left-0 before:w-1", g.garis)}>
                  <button
                    type="button"
                    title="Tampilkan di peta"
                    onClick={() => onFokus({ lat: m.lat, lng: m.lng })}
                    className="flex min-w-0 flex-1 flex-col gap-0.5 py-1.5 pr-1 pl-3 text-left hover:bg-background"
                  >
                    <span className="flex items-start gap-1.5">
                      <span className="min-w-0 flex-1 truncate font-medium">{m.nama}</span>
                      <span className={cn(CHIP, g.chip)}>{g.label}</span>
                    </span>
                    <span className="text-[11px] text-muted-foreground">{keteranganMitra(m, tanggal)}</span>
                    <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <MapPin className="size-3" />
                      dilewati {formatJarakM(m.jarakM)}
                      {m.lewatPada != null && ` · ${jamWib(m.lewatPada)}`}
                    </span>
                  </button>
                  <TautanGoogleMaps href={tautanGoogleMaps(m.lat, m.lng)} className="mt-1 mr-1" />
                </li>
              ))}
            </ul>
            <Lainnya id={g.k} n={g.daftar.length} semua={semua.has(g.k)} onClick={alih} />
          </section>
        ))}

        <section className="flex flex-col gap-1.5">
          <Judul n={calon.length}>Calon mitra</Judul>
          {calon.length === 0 ? (
            <Kosong>Tidak ada calon mitra di sekitar jalur.</Kosong>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {calon.slice(0, batas("calon")).map((c) => (
                <BarisCalon key={c.id} c={c} onFokus={onFokus} />
              ))}
            </ul>
          )}
          <Lainnya id="calon" n={calon.length} semua={semua.has("calon")} onClick={alih} />
        </section>
      </>
    );
  }

  return (
    <div className="flex flex-col gap-2.5 text-xs">
      {kepala}
      {isi}
    </div>
  );
}

function keteranganMitra(m: MitraSekitar, tanggal: string): string {
  const terakhir = m.tanggalPesanan.find((d) => d < tanggal);
  return [
    m.marketing ?? "Tanpa marketing",
    terakhir ? `pesan terakhir ${tglPendek(terakhir)}` : "belum pernah pesan",
    m.rataKantong != null ? `±${Math.round(m.rataKantong)} per pesanan` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Judul({ n, children }: { n: number; children: string }) {
  return (
    <p className="flex items-center gap-1.5 font-medium">
      {children} <span className="text-muted-foreground">({n})</span>
    </p>
  );
}

function Kosong({ children }: { children: string }) {
  return <p className="rounded-md border border-dashed border-foreground/15 px-3 py-2 text-muted-foreground">{children}</p>;
}

function Lainnya({ id, n, semua, onClick }: { id: string; n: number; semua: boolean; onClick: (id: string) => void }) {
  if (n <= BATAS) return null;
  return (
    <button type="button" className="self-start text-[11px] text-primary hover:underline" onClick={() => onClick(id)}>
      {semua ? "Tampilkan lebih sedikit" : `Tampilkan semua (${n})`}
    </button>
  );
}

function BarisCalon({ c, onFokus }: { c: Calon; onFokus: (f: FokusPeta) => void }) {
  return (
    <li className="flex items-start gap-2 rounded-md border border-foreground/10 bg-background/50 px-2 py-1.5 hover:border-foreground/20">
      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <Store className="size-3.5" />
      </span>
      <button
        type="button"
        title="Tampilkan di peta"
        onClick={() => onFokus({ lat: c.lat, lng: c.lng })}
        className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
      >
        <span className="truncate font-medium">{c.nama}</span>
        <span className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
          <span className={cn(CHIP, "border-foreground/15 bg-background")}>{labelJenisUsaha(c.kategori)}</span>
          {formatJarakM(c.jarakM)} dari jalur
        </span>
        {c.alamat && <span className="truncate text-[11px] text-muted-foreground">{c.alamat}</span>}
      </button>
      <TautanGoogleMaps href={tautanGoogleMaps(c.lat, c.lng)} className="mt-0.5" />
    </li>
  );
}
