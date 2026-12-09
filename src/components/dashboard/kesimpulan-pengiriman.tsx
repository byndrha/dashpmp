"use client";

// Panel "Kesimpulan Pengiriman" di Validasi Rute: penilaian berbasis aturan
// (src/lib/kesimpulan) + peluang penjualan (mitra sekitar belum pesan dan
// calon mitra Overture). Data mentah (ambang, catatan driver, mitra,
// Overture) dimuat lewat route handler — panel ini tidak pernah membuat
// dialog menunggu.

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  Info,
  MinusCircle,
  RotateCcw,
  Settings,
  Store,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatTime } from "@/lib/format";
import { formatJarakM } from "@/lib/klasifikasi-berhenti";
import { nilaiKesimpulan } from "@/lib/kesimpulan/aturan";
import { AMBANG_BAWAAN, type AmbangKesimpulan, type AmbangTiga } from "@/lib/kesimpulan/ambang";
import {
  pilihCalonMitra,
  pilihMitraSekitar,
  tautanGoogleMaps,
  type KelompokMitra,
} from "@/lib/kesimpulan/penjualan";
import type { Bahasan, Kesimpulan, MasukanKesimpulan, Pihak, Temuan, Tingkat } from "@/lib/kesimpulan/tipe";
// Hanya tipe — modul kueri menarik mssql dan tidak boleh masuk bundel klien.
import type { DataKesimpulan } from "@/lib/queries/kesimpulan-pengiriman";

/** Penanda peluang penjualan di peta (RouteMap). */
export interface PenandaPenjualan {
  jenis: "mitra" | "calon";
  id: string;
  nama: string;
  lat: number;
  lng: number;
  kelompok?: KelompokMitra;
}

type Titik = { lat: number; lng: number };

export const LABEL_KELOMPOK: Record<KelompokMitra, string> = {
  telat_pesan: "Telat pesan",
  tidur: "Tidur",
  belum_pernah: "Belum pernah pesan",
  belum_jadwal: "Belum jadwal pesan",
};

const KELAS_KELOMPOK: Record<KelompokMitra, string> = {
  telat_pesan: "border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400",
  tidur: "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  belum_pernah: "border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400",
  belum_jadwal: "border-foreground/15 bg-background text-muted-foreground",
};

const LABEL_PIHAK: Record<Pihak, string> = {
  driver: "Driver",
  muat: "Muat",
  satpam: "Satpam",
  data_mitra: "Data mitra",
  info: "Info",
};

const LABEL_BAHASAN: Record<Bahasan, string> = {
  waktu: "Ketepatan waktu",
  perilaku: "Perilaku di jalan",
  pengiriman: "Proses pengiriman",
  kendaraan: "Kendaraan",
  kelengkapan: "Kelengkapan pencatatan",
};
const URUTAN_BAHASAN: Bahasan[] = ["waktu", "perilaku", "pengiriman", "kendaraan", "kelengkapan"];

const STATUS: Record<Kesimpulan["status"], { label: string; kelas: string }> = {
  baik: { label: "Baik", kelas: "border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
  perlu_perhatian: { label: "Perlu Perhatian", kelas: "border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  bermasalah: { label: "Bermasalah", kelas: "border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-400" },
  belum_berangkat: { label: "Belum berangkat", kelas: "border-foreground/20 bg-muted text-muted-foreground" },
};

const IKON_TINGKAT: Record<Tingkat, { Ikon: typeof CheckCircle2; kelas: string; label: string }> = {
  baik: { Ikon: CheckCircle2, kelas: "text-emerald-600 dark:text-emerald-400", label: "Baik" },
  perhatian: { Ikon: AlertTriangle, kelas: "text-amber-600 dark:text-amber-400", label: "Perhatian" },
  masalah: { Ikon: XCircle, kelas: "text-red-600 dark:text-red-400", label: "Masalah" },
  info: { Ikon: Info, kelas: "text-sky-600 dark:text-sky-400", label: "Info" },
  tidak_dinilai: { Ikon: MinusCircle, kelas: "text-muted-foreground", label: "Tidak dinilai" },
};

const CHIP = "inline-flex shrink-0 items-center rounded border px-1.5 py-px text-[10px] leading-4";

// Batas baris daftar penjualan sebelum "tampilkan semua" (tangkapan Bagikan
// selalu memakai batas ini).
const BATAS_DAFTAR = 8;
// Data mentah disimpan sebentar per jadwal+tanggal supaya pindah tata letak
// (mis. tangkapan Bagikan memasang ulang panel) tidak memuat ulang.
const UMUR_CACHE_MS = 5 * 60_000;
const cache = new Map<string, { data: DataKesimpulan; pada: number }>();

function ambilCache(kunci: string): DataKesimpulan | null {
  const c = cache.get(kunci);
  if (!c) return null;
  if (Date.now() - c.pada > UMUR_CACHE_MS) {
    cache.delete(kunci);
    return null;
  }
  return c.data;
}

function simpanCache(kunci: string, data: DataKesimpulan) {
  cache.set(kunci, { data, pada: Date.now() });
  if (cache.size > 20) cache.delete(cache.keys().next().value as string);
}

// "1 Des" dari "YYYY-MM-DD" (tanggal kalender, tanpa geser zona waktu).
const FMT_TGL = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });
const tglPendek = (s: string) => FMT_TGL.format(new Date(`${s}T00:00:00Z`));
const jamDariMs = (ms: number) => formatTime(new Date(ms).toISOString());

export function KesimpulanPengiriman({
  masukan,
  jalur,
  waktuJalur,
  jadwalId,
  tanggal,
  kapasitas,
  muatan,
  bolehAtur,
  ringkas,
  onFokus,
  onPenanda,
}: {
  masukan: Omit<MasukanKesimpulan, "catatan"> | null;
  jalur: Titik[];
  waktuJalur: (number | null)[];
  jadwalId: number;
  // Tanggal operasional (businessDate dialog), YYYY-MM-DD.
  tanggal: string;
  kapasitas: number | null;
  muatan: number;
  bolehAtur: boolean;
  ringkas: boolean;
  onFokus: (f: Titik) => void;
  onPenanda: (p: PenandaPenjualan[]) => void;
}) {
  const kunci = `${jadwalId}|${tanggal}`;
  // Hasil muat disimpan bersama kuncinya; kunci tak cocok = sedang memuat.
  const [hasil, setHasil] = useState<{ kunci: string; data: DataKesimpulan | null; galat: string | null } | null>(() => {
    const c = ambilCache(kunci);
    return c ? { kunci, data: c, galat: null } : null;
  });
  const [cobaUlang, setCobaUlang] = useState(0);
  const [aturBuka, setAturBuka] = useState(false);
  const [semuaMitra, setSemuaMitra] = useState(false);
  const [semuaCalon, setSemuaCalon] = useState(false);

  const siap = hasil?.kunci === kunci ? hasil : null;
  const data = siap?.data ?? null;

  useEffect(() => {
    if (hasil?.kunci === kunci && (hasil.data || hasil.galat)) return;
    const kendali = new AbortController();
    const qs = new URLSearchParams({ jadwalId: String(jadwalId), tanggal });
    fetch(`/api/mkesindo/kesimpulan-pengiriman?${qs}`, { signal: kendali.signal })
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok) throw new Error(body?.error ?? `Status ${r.status}`);
        return body as DataKesimpulan;
      })
      .then((d) => {
        simpanCache(kunci, d);
        setHasil({ kunci, data: d, galat: null });
      })
      .catch((e: unknown) => {
        if (kendali.signal.aborted) return;
        setHasil({ kunci, data: null, galat: e instanceof Error ? e.message : "Gagal memuat" });
      });
    return () => kendali.abort();
    // `hasil` sengaja tidak jadi dependensi: efek hanya berjalan per kunci / coba ulang.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kunci, jadwalId, tanggal, cobaUlang]);

  const kesimpulan = useMemo(
    () => (data && masukan ? nilaiKesimpulan({ ...masukan, catatan: data.catatan }, data.ambang) : null),
    [data, masukan]
  );

  const mitra = useMemo(
    () => (data && jalur.length > 1 ? pilihMitraSekitar(data.mitra, jalur, waktuJalur, data.tanggal, data.ambang) : []),
    [data, jalur, waktuJalur]
  );
  const calon = useMemo(
    () => (data && jalur.length > 1 ? pilihCalonMitra(data.overture, data.pinMitra, jalur, data.ambang) : []),
    [data, jalur]
  );

  // Penanda peta mengikuti isi daftar: 8 teratas per bagian, atau semua
  // setelah "Tampilkan semua" bagian itu dibuka.
  const batasMitra = ringkas || !semuaMitra ? BATAS_DAFTAR : Infinity;
  const batasCalon = ringkas || !semuaCalon ? BATAS_DAFTAR : Infinity;
  const penanda = useMemo<PenandaPenjualan[]>(
    () => [
      ...mitra.slice(0, batasMitra).map((m) => ({ jenis: "mitra" as const, id: m.bpId, nama: m.nama, lat: m.lat, lng: m.lng, kelompok: m.kelompok })),
      ...calon.slice(0, batasCalon).map((c) => ({ jenis: "calon" as const, id: c.id, nama: c.nama, lat: c.lat, lng: c.lng })),
    ],
    [mitra, calon, batasMitra, batasCalon]
  );
  useEffect(() => {
    onPenanda(penanda);
  }, [penanda, onPenanda]);
  // Panel dilepas (ganti jadwal / Draft) → penanda di peta ikut hilang.
  useEffect(() => () => onPenanda([]), [onPenanda]);

  function simpanAmbang(ambang: AmbangKesimpulan) {
    if (!data) return;
    const baru = { ...data, ambang };
    simpanCache(kunci, baru);
    setHasil({ kunci, data: baru, galat: null });
  }

  const kotak = "flex flex-col gap-2 rounded-lg border bg-muted/30 p-3 text-xs";
  const judul = (
    <span className="flex items-center gap-1.5 text-sm font-semibold">
      <ClipboardCheck className="size-4 text-primary" />
      Kesimpulan Pengiriman
    </span>
  );

  // Penanda siap untuk tangkapan Bagikan (lihat tungguKesimpulanSiap di
  // route-validation-dialog): data + penilaian selesai, atau galat.
  const tandaSiap = { "data-kesimpulan": jadwalId, "data-kesimpulan-siap": String(!!siap && (!!siap.galat || !!kesimpulan)) };

  if (!siap || (!data && !siap.galat)) {
    return (
      <div className={kotak} {...tandaSiap}>
        <div className="flex items-center justify-between gap-2">
          {judul}
          <span className="text-muted-foreground">Memuat kesimpulan…</span>
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className={kotak} {...tandaSiap}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {judul}
          <span className="flex items-center gap-2 text-destructive">
            Gagal memuat kesimpulan: {siap.galat}
            {!ringkas && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setHasil(null);
                  setCobaUlang((n) => n + 1);
                }}
              >
                <RotateCcw /> Coba lagi
              </Button>
            )}
          </span>
        </div>
      </div>
    );
  }

  const utama = kesimpulan?.temuan.filter((t) => t.tingkat === "masalah" || t.tingkat === "perhatian") ?? [];
  const sisaKapasitas = kapasitas != null ? kapasitas - muatan : 0;

  return (
    <div className={kotak} {...tandaSiap}>
      <div className="flex flex-wrap items-center gap-2">
        {judul}
        {kesimpulan && (
          <span className={cn(CHIP, "px-2 py-0.5 text-[11px] font-semibold", STATUS[kesimpulan.status].kelas)}>
            {STATUS[kesimpulan.status].label}
          </span>
        )}
        {kesimpulan?.sementara && kesimpulan.status !== "belum_berangkat" && (
          <span
            className={cn(CHIP, "border-dashed border-foreground/25 text-muted-foreground")}
            title="Armada belum tiba — kesimpulan masih bisa berubah"
          >
            sementara
          </span>
        )}
        {bolehAtur && !ringkas && (
          <Button
            size="icon-xs"
            variant="ghost"
            className="ml-auto"
            title="Pengaturan ambang"
            aria-label="Pengaturan ambang"
            onClick={() => setAturBuka(true)}
          >
            <Settings />
          </Button>
        )}
      </div>

      {!kesimpulan ? (
        <p className="text-muted-foreground">Menyiapkan penilaian…</p>
      ) : (
        <>
          {utama.length === 0 ? (
            <p className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="size-3.5" /> Tidak ada temuan masalah atau perhatian.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {utama.map((t, i) => (
                <BarisTemuan key={`${t.kode}-${i}`} t={t} onFokus={ringkas ? undefined : onFokus} />
              ))}
            </ul>
          )}

          <div className="flex flex-col gap-1">
            {URUTAN_BAHASAN.map((b) => {
              const daftar = kesimpulan.temuan.filter((t) => t.bahasan === b);
              if (daftar.length === 0) return null;
              const hitung = (tk: Tingkat) => daftar.filter((t) => t.tingkat === tk).length;
              return (
                <details key={b} className="group rounded-md border border-foreground/10 bg-background/40">
                  <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1 [&::-webkit-details-marker]:hidden">
                    <ChevronRight className="size-3 text-muted-foreground transition-transform group-open:rotate-90" />
                    <span className="font-medium">{LABEL_BAHASAN[b]}</span>
                    <span className="ml-auto flex items-center gap-1.5 tabular-nums">
                      {(["masalah", "perhatian", "baik"] as const).map((tk) => {
                        const n = hitung(tk);
                        if (n === 0) return null;
                        const { Ikon, kelas, label } = IKON_TINGKAT[tk];
                        return (
                          <span key={tk} className={cn("flex items-center gap-0.5", kelas)} title={label}>
                            <Ikon className="size-3" />
                            {n}
                          </span>
                        );
                      })}
                    </span>
                  </summary>
                  <ul className="flex flex-col gap-1 border-t border-foreground/10 px-2 py-1.5">
                    {daftar.map((t, i) => (
                      <BarisTemuan key={`${t.kode}-${i}`} t={t} onFokus={ringkas ? undefined : onFokus} />
                    ))}
                  </ul>
                </details>
              );
            })}
          </div>
        </>
      )}

      <div className="flex flex-col gap-1.5 border-t border-foreground/10 pt-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Penjualan</span>
        {jalur.length < 2 ? (
          <p className="text-muted-foreground">Belum ada jalur untuk mencari mitra di sekitar rute.</p>
        ) : (
          <>
            <p className="font-medium">
              Mitra sekitar belum pesan <span className="text-muted-foreground">({mitra.length})</span>
            </p>
            {mitra.length === 0 ? (
              <p className="text-muted-foreground">Tidak ada mitra dalam {formatJarakM(data.ambang.koridorM)} dari jalur yang belum pesan.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {mitra.slice(0, batasMitra).map((m) => {
                  const terakhir = m.tanggalPesanan.find((d) => d < data.tanggal);
                  return (
                    <li key={m.bpId}>
                      <button
                        type="button"
                        disabled={ringkas}
                        onClick={() => onFokus({ lat: m.lat, lng: m.lng })}
                        className="flex w-full flex-col gap-0.5 rounded px-1 py-0.5 text-left enabled:hover:bg-muted/60"
                      >
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium">{m.nama}</span>
                          <span className={cn(CHIP, KELAS_KELOMPOK[m.kelompok])}>{LABEL_KELOMPOK[m.kelompok]}</span>
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {[
                            m.marketing,
                            terakhir ? `pesan terakhir ${tglPendek(terakhir)}` : "belum pernah pesan",
                            m.rataKantong != null ? `±${Math.round(m.rataKantong)} kantong/pesanan` : null,
                            `dilewati ${formatJarakM(m.jarakM)}${m.lewatPada != null ? ` · ${jamDariMs(m.lewatPada)}` : ""}`,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {!ringkas && mitra.length > BATAS_DAFTAR && (
              <button type="button" className="self-start text-[11px] text-primary hover:underline" onClick={() => setSemuaMitra((v) => !v)}>
                {semuaMitra ? "Ringkas" : `Tampilkan semua (${mitra.length})`}
              </button>
            )}
            {ringkas && mitra.length > BATAS_DAFTAR && (
              <p className="text-[11px] text-muted-foreground">+{mitra.length - BATAS_DAFTAR} mitra lainnya</p>
            )}
            {sisaKapasitas > 0 && (
              <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                Sisa kapasitas {sisaKapasitas.toLocaleString("id-ID")} kantong — bisa ditawarkan ke mitra di atas.
              </p>
            )}

            <p className="mt-1 font-medium">
              Calon mitra (Overture) <span className="text-muted-foreground">({calon.length})</span>
            </p>
            {calon.length === 0 ? (
              <p className="text-muted-foreground">Tidak ada calon mitra di sekitar jalur.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {calon.slice(0, batasCalon).map((c) => (
                  <li key={c.id} className="flex items-start gap-1.5 px-1 py-0.5">
                    <Store className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    <button
                      type="button"
                      disabled={ringkas}
                      onClick={() => onFokus({ lat: c.lat, lng: c.lng })}
                      className="flex min-w-0 flex-1 flex-col text-left enabled:hover:underline"
                    >
                      <span className="font-medium">{c.nama}</span>
                      <span className="text-[11px] text-muted-foreground">
                        {[c.kategori.replace(/_/g, " "), `${formatJarakM(c.jarakM)} dari jalur`, c.alamat].filter(Boolean).join(" · ")}
                      </span>
                    </button>
                    {!ringkas && (
                      <a
                        href={tautanGoogleMaps(c.lat, c.lng)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex shrink-0 items-center gap-0.5 text-[11px] text-primary hover:underline"
                      >
                        Buka di Google Maps <ExternalLink className="size-3" />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {!ringkas && calon.length > BATAS_DAFTAR && (
              <button type="button" className="self-start text-[11px] text-primary hover:underline" onClick={() => setSemuaCalon((v) => !v)}>
                {semuaCalon ? "Ringkas" : `Tampilkan semua (${calon.length})`}
              </button>
            )}
            {ringkas && calon.length > BATAS_DAFTAR && (
              <p className="text-[11px] text-muted-foreground">+{calon.length - BATAS_DAFTAR} calon lainnya</p>
            )}
          </>
        )}
      </div>

      {/* Dipasang hanya saat dibuka → formulir selalu mulai dari ambang tersimpan. */}
      {bolehAtur && !ringkas && aturBuka && (
        <DialogAmbang onTutup={() => setAturBuka(false)} ambang={data.ambang} onTersimpan={simpanAmbang} />
      )}
    </div>
  );
}

function BarisTemuan({ t, onFokus }: { t: Temuan; onFokus?: (f: Titik) => void }) {
  const { Ikon, kelas, label } = IKON_TINGKAT[t.tingkat];
  const bisaFokus = !!(t.fokus && onFokus);
  const isi = (
    <>
      <Ikon className={cn("mt-px size-3.5 shrink-0", kelas)} aria-label={label} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn(bisaFokus && "underline decoration-dotted underline-offset-2")}>{t.judul}</span>
        {t.rincian && <span className="text-[11px] text-muted-foreground">{t.rincian}</span>}
      </span>
      {t.pihak !== "info" && <span className={cn(CHIP, "border-foreground/15 bg-background text-muted-foreground")}>{LABEL_PIHAK[t.pihak]}</span>}
    </>
  );
  return (
    <li>
      {bisaFokus ? (
        <button
          type="button"
          title="Tampilkan di peta"
          onClick={() => onFokus!(t.fokus!)}
          className="flex w-full items-start gap-1.5 rounded px-1 py-0.5 text-left hover:bg-muted/60"
        >
          {isi}
        </button>
      ) : (
        <div className="flex items-start gap-1.5 px-1 py-0.5">{isi}</div>
      )}
    </li>
  );
}

// ---- Pengaturan ambang ----

type KunciAmbang = keyof AmbangKesimpulan;
const KELOMPOK_AMBANG: { judul: string; isi: { kunci: KunciAmbang; label: string }[] }[] = [
  {
    judul: "Ketepatan waktu",
    isi: [
      { kunci: "berangkatTelatMnt", label: "Berangkat terlambat dari jadwal (menit)" },
      { kunci: "tungguBerangkatMnt", label: "Tunggu berangkat setelah selesai muat (menit)" },
      { kunci: "lamaMuatMnt", label: "Lama muat (menit)" },
      { kunci: "tibaTelatMnt", label: "Tiba terlambat dari estimasi kembali (menit)" },
    ],
  },
  {
    judul: "Perilaku di jalan",
    isi: [
      { kunci: "ngebutKmj", label: "Batas ngebut (km/j)" },
      { kunci: "ngebutMasalahKmj", label: "Ngebut bermasalah bila puncak ≥ (km/j)" },
      { kunci: "ngebutMasalahMnt", label: "Ngebut bermasalah bila total ≥ (menit)" },
      { kunci: "berhentiTanpaCatatanMnt", label: "Berhenti tanpa catatan (menit total)" },
      { kunci: "berhentiMinMnt", label: "Berhenti dihitung mulai (menit)" },
      { kunci: "keluarJalurKm", label: "Keluar jalur ringan bila tambahan < (km)" },
      { kunci: "keluarJalurMnt", label: "Keluar jalur ringan bila ≤ (menit)" },
    ],
  },
  {
    judul: "Proses pengiriman",
    isi: [
      { kunci: "bongkarLamaMnt", label: "Bongkar dianggap lama mulai (menit)" },
      { kunci: "returPersen", label: "Retur (% dari muatan)" },
    ],
  },
  {
    judul: "Kendaraan",
    isi: [
      { kunci: "banKurangPersen", label: "Kekurangan tekanan ban (% dari patokan)" },
      { kunci: "bbmDatangBar", label: "BBM datang perlu isi bila ≤ (bar)" },
    ],
  },
  {
    judul: "Kelengkapan pencatatan",
    isi: [{ kunci: "selisihKmPersen", label: "Selisih odometer vs jarak GPS (%)" }],
  },
  {
    judul: "Penjualan",
    isi: [
      { kunci: "koridorM", label: "Jarak maksimal dari jalur (m)" },
      { kunci: "mitraTelatFaktor", label: "Telat pesan bila lewat × median interval" },
      { kunci: "mitraTidurHari", label: "Tidur bila tidak pesan lebih dari (hari)" },
      { kunci: "mitraMinPesanan", label: "Minimal pesanan untuk hitung interval" },
      { kunci: "calonConfidenceMin", label: "Confidence minimal calon mitra (0–1)" },
      { kunci: "calonJarakMitraM", label: "Abaikan calon dalam jarak pin mitra (m)" },
    ],
  },
];

type FormAmbang = Record<string, string>;

function keForm(a: AmbangKesimpulan): FormAmbang {
  const f: FormAmbang = {};
  for (const [k, v] of Object.entries(a)) {
    if (typeof v === "number") f[k] = String(v);
    else {
      f[`${k}.baikMaks`] = String((v as AmbangTiga).baikMaks);
      f[`${k}.perhatianMaks`] = String((v as AmbangTiga).perhatianMaks);
    }
  }
  return f;
}

function dariForm(f: FormAmbang): { ambang: AmbangKesimpulan } | { galat: string } {
  const angka = (s: string | undefined) => {
    const n = Number(String(s ?? "").replace(",", "."));
    return s != null && s.trim() !== "" && Number.isFinite(n) && n >= 0 ? n : null;
  };
  const hasil: Record<string, unknown> = {};
  for (const [k, bawaan] of Object.entries(AMBANG_BAWAAN)) {
    const label = KELOMPOK_AMBANG.flatMap((g) => g.isi).find((x) => x.kunci === k)?.label ?? k;
    if (typeof bawaan === "number") {
      const n = angka(f[k]);
      if (n == null) return { galat: `${label}: isi angka ≥ 0` };
      hasil[k] = n;
    } else {
      const b = angka(f[`${k}.baikMaks`]);
      const p = angka(f[`${k}.perhatianMaks`]);
      if (b == null || p == null) return { galat: `${label}: isi angka ≥ 0` };
      if (b > p) return { galat: `${label}: batas Baik tidak boleh melebihi batas Perhatian` };
      hasil[k] = { baikMaks: b, perhatianMaks: p };
    }
  }
  return { ambang: hasil as unknown as AmbangKesimpulan };
}

function DialogAmbang({
  onTutup,
  ambang,
  onTersimpan,
}: {
  onTutup: () => void;
  ambang: AmbangKesimpulan;
  onTersimpan: (a: AmbangKesimpulan) => void;
}) {
  const [form, setForm] = useState<FormAmbang>(() => keForm(ambang));
  const [menyimpan, setMenyimpan] = useState(false);
  const periksa = dariForm(form);
  const galat = "galat" in periksa ? periksa.galat : null;

  async function simpan() {
    if (!("ambang" in periksa)) return;
    setMenyimpan(true);
    try {
      const res = await fetch("/api/mkesindo/kesimpulan-pengiriman", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(periksa.ambang),
      });
      const body = (await res.json().catch(() => null)) as AmbangKesimpulan | { error: string } | null;
      if (!res.ok || !body || "error" in body) throw new Error(body && "error" in body ? body.error : `Status ${res.status}`);
      onTersimpan(body);
      toast.success("Ambang kesimpulan disimpan");
      onTutup();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan ambang");
    } finally {
      setMenyimpan(false);
    }
  }

  const masukan = (nama: string, label: string) => (
    <Input
      aria-label={label}
      inputMode="decimal"
      className="h-7 w-20 text-right text-xs tabular-nums"
      value={form[nama] ?? ""}
      onChange={(e) => setForm((f) => ({ ...f, [nama]: e.target.value }))}
    />
  );

  return (
    <Dialog open onOpenChange={(v) => !v && !menyimpan && onTutup()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Ambang Kesimpulan Pengiriman</DialogTitle>
          <DialogDescription>
            Berlaku untuk seluruh perusahaan ini. Nilai tiga tingkat: ≤ Baik → baik, ≤ Perhatian → perlu perhatian, selebihnya
            masalah.
          </DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto pr-1 text-xs">
          {KELOMPOK_AMBANG.map((g) => (
            <div key={g.judul} className="flex flex-col gap-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{g.judul}</p>
              {g.isi.map(({ kunci, label }) =>
                typeof AMBANG_BAWAAN[kunci] === "number" ? (
                  <div key={kunci} className="flex items-center justify-between gap-3">
                    <span>{label}</span>
                    {masukan(kunci, label)}
                  </div>
                ) : (
                  <div key={kunci} className="flex items-center justify-between gap-3">
                    <span>{label}</span>
                    <span className="flex items-center gap-1.5 text-muted-foreground">
                      Baik ≤ {masukan(`${kunci}.baikMaks`, `${label} — batas baik`)}
                      Perhatian ≤ {masukan(`${kunci}.perhatianMaks`, `${label} — batas perhatian`)}
                    </span>
                  </div>
                )
              )}
            </div>
          ))}
        </div>
        {galat && <p className="text-xs text-destructive">{galat}</p>}
        <DialogFooter>
          <Button variant="outline" className="sm:mr-auto" onClick={() => setForm(keForm(AMBANG_BAWAAN))} disabled={menyimpan}>
            <RotateCcw /> Kembalikan bawaan
          </Button>
          <Button variant="outline" onClick={onTutup} disabled={menyimpan}>
            Batal
          </Button>
          <Button onClick={simpan} disabled={menyimpan || galat != null}>
            {menyimpan ? "Menyimpan…" : "Simpan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
