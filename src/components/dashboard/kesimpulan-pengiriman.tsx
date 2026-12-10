"use client";

// Panel "Kesimpulan Pengiriman" di Validasi Rute: penilaian berbasis aturan
// (src/lib/kesimpulan). Peluang penjualan ada di panel terpisah
// (penjualan-pengiriman.tsx); keduanya berbagi data lewat kesimpulan-data.
// Data dimuat lewat route handler — panel ini tidak pernah membuat dialog
// menunggu.

import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Info,
  MinusCircle,
  RotateCcw,
  Settings,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { nilaiKesimpulan } from "@/lib/kesimpulan/aturan";
import { AMBANG_BAWAAN, type AmbangKesimpulan, type AmbangTiga } from "@/lib/kesimpulan/ambang";
import type { Bahasan, Kesimpulan, MasukanKesimpulan, Pihak, Temuan, Tingkat } from "@/lib/kesimpulan/tipe";
import { useDataKesimpulan } from "@/components/dashboard/kesimpulan-data";

type Titik = { lat: number; lng: number };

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
  kendaraan: "Driver & muatan",
  inspeksi: "Inspeksi kendaraan",
  kelengkapan: "Kelengkapan pencatatan",
};
const URUTAN_BAHASAN: Bahasan[] = ["waktu", "perilaku", "pengiriman", "kendaraan", "inspeksi", "kelengkapan"];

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


export function KesimpulanPengiriman({
  masukan,
  jadwalId,
  tanggal,
  bolehAtur,
  ringkas,
  onFokus,
}: {
  masukan: Omit<MasukanKesimpulan, "catatan"> | null;
  jadwalId: number;
  // Tanggal operasional (businessDate dialog), YYYY-MM-DD.
  tanggal: string;
  bolehAtur: boolean;
  ringkas: boolean;
  onFokus: (f: Titik) => void;
}) {
  const muatan = useDataKesimpulan(jadwalId, tanggal);
  const [aturBuka, setAturBuka] = useState(false);
  const data = muatan.keadaan === "siap" ? muatan.data : null;

  const kesimpulan = useMemo(
    () => (data && masukan ? nilaiKesimpulan({ ...masukan, catatan: data.catatan }, data.ambang) : null),
    [data, masukan]
  );

  const kotak = "flex flex-col gap-2 rounded-lg border bg-muted/30 p-3 text-xs";
  const judul = (
    <span className="flex items-center gap-1.5 text-sm font-semibold">
      <ClipboardCheck className="size-4 text-primary" />
      Kesimpulan Pengiriman
    </span>
  );

  // Penanda siap untuk tangkapan Bagikan (lihat tungguKesimpulanSiap di
  // route-validation-dialog): data + penilaian selesai, atau galat.
  const tandaSiap = {
    "data-kesimpulan": jadwalId,
    "data-kesimpulan-siap": String(muatan.keadaan === "galat" || !!kesimpulan),
  };

  if (muatan.keadaan === "memuat") {
    return (
      <div className={kotak} {...tandaSiap}>
        <div className="flex items-center justify-between gap-2">
          {judul}
          <span className="text-muted-foreground">Memuat kesimpulan…</span>
        </div>
      </div>
    );
  }
  if (muatan.keadaan === "galat") {
    return (
      <div className={kotak} {...tandaSiap}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {judul}
          <span className="flex items-center gap-2 text-destructive">
            Gagal memuat kesimpulan: {muatan.galat}
            {!ringkas && (
              <Button size="xs" variant="outline" onClick={muatan.cobaLagi}>
                <RotateCcw /> Coba lagi
              </Button>
            )}
          </span>
        </div>
      </div>
    );
  }

  const adaTemuan = kesimpulan?.temuan.some((t) => t.tingkat === "masalah" || t.tingkat === "perhatian") ?? false;

  return (
    <div className={kotak} {...tandaSiap}>
      {/* Kepala menempel di atas saat isi panel digulir. */}
      <div className="sticky top-0 z-10 -mx-3 -mt-3 flex flex-wrap items-center gap-2 rounded-t-[inherit] border-b border-foreground/10 bg-popover px-3 pt-3 pb-2.5 shadow-[0_6px_10px_-8px_rgba(0,0,0,0.35)]">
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
          {!adaTemuan && (
            <p className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="size-3.5" /> Tidak ada temuan masalah atau perhatian.
            </p>
          )}

          <div className="flex flex-col gap-1">
            {URUTAN_BAHASAN.map((b) => {
              const daftar = kesimpulan.temuan.filter((t) => t.bahasan === b);
              if (daftar.length === 0) return null;
              const hitung = (tk: Tingkat) => daftar.filter((t) => t.tingkat === tk).length;
              // Bahasan dengan Masalah/Perhatian terbuka sejak awal (juga di
              // tangkapan Bagikan) — satu-satunya tempat temuan ditampilkan.
              const buka = hitung("masalah") + hitung("perhatian") > 0;
              return (
                <details key={b} open={buka} className="group rounded-md border border-foreground/10 bg-background/40">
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

      {/* Dipasang hanya saat dibuka → formulir selalu mulai dari ambang tersimpan. */}
      {bolehAtur && !ringkas && aturBuka && data && (
        <DialogAmbang onTutup={() => setAturBuka(false)} ambang={data.ambang} onTersimpan={muatan.simpanAmbang} />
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
    judul: "Inspeksi kendaraan",
    isi: [
      { kunci: "banKurangPersen", label: "Kekurangan tekanan ban (% dari patokan)" },
      { kunci: "bbmBerangkatBar", label: "BBM berangkat perlu perhatian bila ≤ (bar)" },
      { kunci: "bbmDatangBar", label: "BBM datang perlu isi bila ≤ (bar)" },
      { kunci: "selisihKmPersen", label: "Selisih odometer vs jarak GPS (%)" },
    ],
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
