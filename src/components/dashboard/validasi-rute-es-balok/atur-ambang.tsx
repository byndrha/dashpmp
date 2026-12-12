"use client";

// Pengaturan ambang Kesimpulan & Penjualan (berlaku untuk seluruh PT ini).
// Formulir angka untuk tiap field numerik AmbangKesimpulan dan AmbangTiga.

import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AMBANG_BAWAAN, type AmbangKesimpulan, type AmbangTiga } from "@/lib/kesimpulan/ambang";

type KunciAmbang = keyof AmbangKesimpulan;

const KELOMPOK: { judul: string; isi: { kunci: KunciAmbang; label: string }[] }[] = [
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
    judul: "Kendaraan & catatan",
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

type Form = Record<string, string>;

function keForm(a: AmbangKesimpulan): Form {
  const f: Form = {};
  for (const [k, v] of Object.entries(a)) {
    if (typeof v === "number") f[k] = String(v);
    else {
      f[`${k}.baikMaks`] = String((v as AmbangTiga).baikMaks);
      f[`${k}.perhatianMaks`] = String((v as AmbangTiga).perhatianMaks);
    }
  }
  return f;
}

function dariForm(f: Form): { ambang: AmbangKesimpulan } | { galat: string } {
  const angka = (s: string | undefined) => {
    const n = Number(String(s ?? "").replace(",", "."));
    return s != null && s.trim() !== "" && Number.isFinite(n) && n >= 0 ? n : null;
  };
  // Batas atas: label "(0–1)" ≤ 1, label persen ≤ 100.
  const maks = (label: string) => (label.includes("0–1") ? 1 : label.includes("%") ? 100 : Infinity);
  const hasil: Record<string, unknown> = {};
  for (const [k, bawaan] of Object.entries(AMBANG_BAWAAN)) {
    const label = KELOMPOK.flatMap((g) => g.isi).find((x) => x.kunci === k)?.label ?? k;
    if (typeof bawaan === "number") {
      const n = angka(f[k]);
      if (n == null) return { galat: `${label}: isi angka ≥ 0` };
      if (n > maks(label)) return { galat: `${label}: tidak boleh lebih dari ${maks(label)}` };
      hasil[k] = n;
    } else {
      const b = angka(f[`${k}.baikMaks`]);
      const p = angka(f[`${k}.perhatianMaks`]);
      if (b == null || p == null) return { galat: `${label}: isi angka ≥ 0` };
      if (p > maks(label)) return { galat: `${label}: tidak boleh lebih dari ${maks(label)}` };
      if (b > p) return { galat: `${label}: batas Baik tidak boleh melebihi batas Perhatian` };
      hasil[k] = { baikMaks: b, perhatianMaks: p };
    }
  }
  return { ambang: hasil as unknown as AmbangKesimpulan };
}

// Dipasang hanya saat dibuka → formulir selalu mulai dari ambang tersimpan.
export function AturAmbang({
  ambang,
  sibuk,
  simpan,
  onTutup,
}: {
  ambang: AmbangKesimpulan;
  sibuk: boolean;
  // true bila tersimpan (dialog ditutup); galat sudah ditampilkan pembungkus tulis.
  simpan: (a: AmbangKesimpulan) => Promise<boolean>;
  onTutup: () => void;
}) {
  const [form, setForm] = useState<Form>(() => keForm(ambang));
  const [menyimpan, setMenyimpan] = useState(false);
  const periksa = dariForm(form);
  const galat = "galat" in periksa ? periksa.galat : null;
  const kunci = sibuk || menyimpan;

  async function kirim() {
    if (!("ambang" in periksa)) return;
    setMenyimpan(true);
    try {
      if (await simpan(periksa.ambang)) onTutup();
    } finally {
      setMenyimpan(false);
    }
  }

  const masukan = (nama: string, label: string) => (
    <Input
      aria-label={label}
      inputMode="decimal"
      disabled={kunci}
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
            Berlaku untuk seluruh perusahaan ini. Nilai tiga tingkat: ≤ Baik → baik, ≤ Perhatian → perlu perhatian, selebihnya masalah.
          </DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto pr-1 text-xs">
          {KELOMPOK.map((g) => (
            <div key={g.judul} className="flex flex-col gap-1.5">
              <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{g.judul}</p>
              {g.isi.map(({ kunci: k, label }) =>
                typeof AMBANG_BAWAAN[k] === "number" ? (
                  <div key={k} className="flex items-center justify-between gap-3">
                    <span>{label}</span>
                    {masukan(k, label)}
                  </div>
                ) : (
                  <div key={k} className="flex items-center justify-between gap-3">
                    <span>{label}</span>
                    <span className="flex items-center gap-1.5 text-muted-foreground">
                      Baik ≤ {masukan(`${k}.baikMaks`, `${label} — batas baik`)}
                      Perhatian ≤ {masukan(`${k}.perhatianMaks`, `${label} — batas perhatian`)}
                    </span>
                  </div>
                )
              )}
            </div>
          ))}
        </div>
        {galat && <p className="text-xs text-destructive">{galat}</p>}
        <DialogFooter>
          <Button variant="outline" className="sm:mr-auto" onClick={() => setForm(keForm(AMBANG_BAWAAN))} disabled={kunci}>
            <RotateCcw /> Kembalikan bawaan
          </Button>
          <Button variant="outline" onClick={onTutup} disabled={menyimpan}>
            Batal
          </Button>
          <Button onClick={kirim} disabled={kunci || galat != null}>
            {menyimpan ? "Menyimpan…" : "Simpan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
