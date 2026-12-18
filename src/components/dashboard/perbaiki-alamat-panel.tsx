"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Loader2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/lib/action-result";
import type { HasilSaranAlamatMitra, SaranAlamatMitra } from "@/lib/perbaiki-alamat-server";

const LABEL_YAKIN: Record<HasilSaranAlamatMitra["yakin"], { teks: string; kelas: string }> = {
  tinggi: { teks: "Yakin", kelas: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
  sedang: { teks: "Perlu dicek", kelas: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  rendah: { teks: "Tidak dikenali", kelas: "bg-muted text-muted-foreground" },
};

function ringkas(s: SaranAlamatMitra): string {
  return [s.kabupaten, s.kecamatan ? `Kec. ${s.kecamatan}` : null, s.desa ? `Desa ${s.desa}` : null].filter(Boolean).join(" · ");
}

// Tombol "Perbaiki alamat otomatis" + hasilnya di form Mitra Es Balok.
// Hanya mengisi isian form (Wilayah → kabupaten ERP, Kecamatan, Alamat);
// tersimpan baru setelah pengguna menekan Simpan.
export function PanelPerbaikiAlamat({
  minta,
  onTerapkan,
  mulaiOtomatis,
  terapkanOtomatis,
  wilayahLama,
  disabled,
}: {
  minta: () => Promise<ActionResult<HasilSaranAlamatMitra>>;
  onTerapkan: (s: SaranAlamatMitra) => void;
  /** Langsung cari saran saat panel siap (dibuka dari tombol "Perbaiki alamat" kartu). */
  mulaiOtomatis?: boolean;
  /** Hasil pencarian otomatis langsung diterapkan bila tidak "Tidak dikenali". */
  terapkanOtomatis?: boolean;
  /** Nama Wilayah ERP lama yang sedang dibakukan (untuk keterangan). */
  wilayahLama?: string | null;
  disabled?: boolean;
}) {
  const [memuat, setMemuat] = useState(false);
  const [hasil, setHasil] = useState<HasilSaranAlamatMitra | null>(null);
  const [galat, setGalat] = useState<string | null>(null);
  const [pilih, setPilih] = useState(0);
  const [diterapkan, setDiterapkan] = useState<number | null>(null);
  const sudahOtomatis = useRef(false);

  async function cari(terapkan = false) {
    setMemuat(true);
    setGalat(null);
    setDiterapkan(null);
    const r = await minta();
    setMemuat(false);
    if (!r.success) {
      setGalat(r.error);
      return;
    }
    setHasil(r.data);
    setPilih(0);
    if (terapkan && r.data.terbaik && r.data.yakin !== "rendah") {
      onTerapkan(r.data.kandidat[0] ?? r.data.terbaik);
      setDiterapkan(0);
    }
  }

  useEffect(() => {
    if (!mulaiOtomatis || disabled || sudahOtomatis.current) return;
    sudahOtomatis.current = true;
    void cari(terapkanOtomatis);
    // cari() memakai `minta` terbaru; cukup sekali setelah form siap.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mulaiOtomatis, disabled]);

  const kandidat = hasil?.kandidat ?? [];
  const dipilih = kandidat[pilih] ?? null;

  return (
    <div className="col-span-full flex flex-col gap-2 rounded-lg border border-dashed p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => cari()} disabled={disabled || memuat}>
          {memuat ? <Loader2 className="size-3.5 animate-spin" /> : <Wand2 className="size-3.5" />}
          Perbaiki alamat otomatis
        </Button>
        <p className="text-xs text-muted-foreground">Wilayah dibakukan ke Kabupaten/Kota, plus Kecamatan &amp; Desa (data Kemendagri).</p>
      </div>
      {wilayahLama && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Wilayah &quot;{wilayahLama}&quot; dari ERP belum baku — padanan Kabupaten/Kota-nya dicarikan otomatis.
        </p>
      )}
      {galat && <p className="text-xs text-destructive">{galat}</p>}
      {hasil && !hasil.terbaik && (
        <p className="text-xs text-muted-foreground">
          Nama di Alamat/Wilayah tidak dikenali sebagai kabupaten, kecamatan, atau desa di Jawa Timur, Jawa Tengah, dan DIY. Isi
          Kecamatan atau nama desa di Alamat, lalu coba lagi.
        </p>
      )}
      {hasil && dipilih && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", LABEL_YAKIN[hasil.yakin].kelas)}>
              {LABEL_YAKIN[hasil.yakin].teks}
            </span>
            {kandidat.length > 1 && <span className="text-xs text-muted-foreground">Pilih yang benar:</span>}
          </div>
          <div role="radiogroup" aria-label="Saran alamat" className="flex flex-col gap-1">
            {kandidat.map((k, i) => (
              <button
                key={`${k.kabupaten}|${k.kecamatan}|${k.desa}`}
                type="button"
                role="radio"
                aria-checked={i === pilih}
                onClick={() => {
                  setPilih(i);
                  setDiterapkan(null);
                }}
                className={cn(
                  "flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors",
                  i === pilih ? "border-primary bg-primary/5" : "hover:bg-muted"
                )}
              >
                <span
                  className={cn(
                    "mt-0.5 size-3 shrink-0 rounded-full border",
                    i === pilih ? "border-[4px] border-primary" : "border-muted-foreground/50"
                  )}
                />
                <span className="min-w-0">
                  <span className="font-medium">{ringkas(k)}</span>
                  <span className="block text-[11px] text-muted-foreground">{k.alasan.join(" · ")}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="rounded-md bg-muted/50 px-2.5 py-2 text-xs">
            <p>
              Wilayah → <span className="font-medium">{dipilih.wilayahStandar}</span>
              {" · "}Kecamatan → <span className="font-medium">{dipilih.kecamatan ?? "(tidak diubah)"}</span>
              {dipilih.alamatBaru != null && (
                <>
                  {" · "}Alamat → <span className="font-medium">{dipilih.alamatBaru}</span>
                </>
              )}
            </p>
            {!dipilih.wilayahId && (
              <p className="mt-1 flex items-start gap-1 text-muted-foreground">
                <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                Wilayah &quot;{dipilih.wilayahStandar}&quot; belum ada di daftar Wilayah ERP PT ini — dibuat otomatis saat Simpan.
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                onTerapkan(dipilih);
                setDiterapkan(pilih);
              }}
              disabled={disabled}
            >
              Terapkan ke form
            </Button>
            {diterapkan === pilih && (
              <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                <Check className="size-3.5" /> Diterapkan — periksa lalu tekan Simpan.
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
