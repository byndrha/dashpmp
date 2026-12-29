"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Loader2, MapPinOff, MapPinned, RouteOff, Search, Store, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { formatJarakM } from "@/lib/klasifikasi-berhenti";
import { jarakMeter } from "@/lib/titik-mitra";
import type { MitraUntukTitik } from "@/lib/queries/mitra-titik-log";

export interface PilihanTujuanTitik {
  id: number; // JadwalDetailID
  nomor: number;
  nama: string;
  lat: number | null;
  lng: number | null;
}

export interface PerbaruiTitikMitra {
  tujuan: PilihanTujuanTitik[];
  // true = tersimpan (pemanggil yang menampilkan toast & memuat ulang data).
  simpan: (jadwalDetailId: number, lat: number, lng: number) => Promise<boolean>;
  // Pilihan "Mitra lain" (di luar jadwal): cari mitra lalu pindahkan titik utamanya.
  cariMitra: (kata: string) => Promise<MitraUntukTitik[]>;
  simpanMitraLain: (businessPartnerId: string, lat: number, lng: number) => Promise<boolean>;
}

// Kolom cari baru muncul bila daftar tujuan sepanjang ini.
const BATAS_CARI = 7;

// Dipasang di dalam <Popup className="popup-dash"> (globals.css) supaya
// latar popup ikut tema dashpmp; karena itu token tema (muted, primary,
// border) aman dipakai di sini.
//
// Popup titik singgah "Dugaan lokasi drop": kepala (chip + waktu, tujuan
// dugaan, jarak ke pin) lalu — bila `perbarui` ada — pilih tujuan mana yang
// sebenarnya dilayani di sini dan jadikan titik ini titik mitranya. Urutan
// pilihan = jarak pin tujuan ke titik singgah (terdekat dulu); tujuan tanpa
// pin di akhir. Pilihan awal = tujuan dugaan analisis.
export function PopupDugaanDrop({
  lat,
  lng,
  waktu,
  dugaan,
  jarakPinM,
  warna,
  perbarui,
}: {
  lat: number;
  lng: number;
  waktu: string; // "04.59–05.07 · 8 mnt"
  dugaan: { id: number; nomor: number; nama: string };
  jarakPinM: number;
  warna: string;
  perbarui?: PerbaruiTitikMitra;
}) {
  return (
    <div className="w-64">
      <div className="flex items-center gap-1.5 pr-5 text-[11px]">
        <MapPinOff className="size-3.5 shrink-0" style={{ color: warna }} aria-hidden />
        <span className="whitespace-nowrap font-semibold" style={{ color: warna }}>
          Dugaan lokasi drop
        </span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
          {dugaan.nomor}
        </span>
        <span className="min-w-0 truncate text-sm font-semibold">{dugaan.nama}</span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
        <span className="font-mono tabular-nums">{waktu}</span>
        <span aria-hidden>·</span>
        <Truck className="size-3 shrink-0" aria-label="Armada" />
        singgah
        <span className="rounded bg-foreground/10 px-1 py-px font-medium tabular-nums text-foreground">{formatJarakM(jarakPinM)}</span>
        dari pin
      </div>
      {perbarui && <PilihMitra lat={lat} lng={lng} bawaanId={dugaan.id} judul="Titik ini milik" perbarui={perbarui} />}
    </div>
  );
}

// Popup titik singgah "Di luar rute": kepala (jarak dari rute rencana, waktu)
// lalu daftar "Dicurigai Mitra" — tujuan jadwal urut jarak pin terdekat,
// tanpa pilihan awal — dan opsi memindahkan titik mitra yang dipilih ke sini.
export function PopupDiLuarRute({
  lat,
  lng,
  waktu,
  jarakRencanaM,
  warna,
  perbarui,
}: {
  lat: number;
  lng: number;
  waktu: string;
  jarakRencanaM: number | null;
  warna: string;
  perbarui?: PerbaruiTitikMitra;
}) {
  return (
    <div className="w-64">
      <div className="flex items-center gap-1.5 pr-5 text-[11px]">
        <RouteOff className="size-3.5 shrink-0" style={{ color: warna }} aria-hidden />
        <span className="whitespace-nowrap font-semibold" style={{ color: warna }}>
          Di luar rute
        </span>
      </div>
      <div className="mt-1.5 text-sm font-semibold">
        {jarakRencanaM != null ? (
          <>
            <span className="tabular-nums">{formatJarakM(jarakRencanaM)}</span> dari rute rencana
          </>
        ) : (
          "Singgah di luar rute rencana"
        )}
      </div>
      <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
        <Truck className="size-3 shrink-0" aria-label="Armada" />
        singgah <span className="font-mono tabular-nums">{waktu}</span>
      </div>
      {perbarui && <PilihMitra lat={lat} lng={lng} bawaanId={null} judul="Dicurigai Mitra" perbarui={perbarui} />}
    </div>
  );
}

type Pilihan = { jenis: "jadwal"; id: number } | { jenis: "lain"; id: string };

interface BarisPilihan {
  kunci: string;
  nomor: number | null;
  nama: string;
  sub: string | null;
  jarak: number | null;
}

function PilihMitra({
  lat,
  lng,
  bawaanId,
  judul,
  perbarui,
}: {
  lat: number;
  lng: number;
  bawaanId: number | null;
  judul: string;
  perbarui: PerbaruiTitikMitra;
}) {
  const [mode, setMode] = useState<"jadwal" | "lain">("jadwal");
  const [pilih, setPilih] = useState<Pilihan | null>(bawaanId != null ? { jenis: "jadwal", id: bawaanId } : null);
  const [cari, setCari] = useState("");
  const [menyimpan, setMenyimpan] = useState(false);
  const [tersimpan, setTersimpan] = useState<string | null>(null);
  // Hasil pencarian "Mitra lain" — dicocokkan dengan kata yang dicari supaya
  // jawaban lama yang datang terlambat tidak menimpa.
  const [hasilLain, setHasilLain] = useState<{ kata: string; data: MitraUntukTitik[] } | null>(null);

  const jarakKe = (t: { lat: number | null; lng: number | null }) =>
    t.lat != null && t.lng != null ? jarakMeter({ lat, lng }, { lat: t.lat, lng: t.lng }) : null;

  const daftarJadwal = useMemo(
    () =>
      perbarui.tujuan
        .map((t) => ({ ...t, jarak: t.lat != null && t.lng != null ? jarakMeter({ lat, lng }, { lat: t.lat, lng: t.lng }) : null }))
        .sort((a, b) => (a.jarak ?? Infinity) - (b.jarak ?? Infinity) || a.nomor - b.nomor),
    [perbarui.tujuan, lat, lng]
  );

  const kata = cari.trim();
  const kataKecil = kata.toLowerCase();
  const { cariMitra } = perbarui;
  useEffect(() => {
    if (mode !== "lain" || kata.length < 2) return;
    let batal = false;
    const t = setTimeout(async () => {
      const data = await cariMitra(kata);
      if (!batal) setHasilLain({ kata, data });
    }, 300);
    return () => {
      batal = true;
      clearTimeout(t);
    };
  }, [mode, kata, cariMitra]);

  const memuatLain = mode === "lain" && kata.length >= 2 && hasilLain?.kata !== kata;
  const baris: BarisPilihan[] =
    mode === "jadwal"
      ? daftarJadwal
          .filter((t) => !kataKecil || t.nama.toLowerCase().includes(kataKecil) || String(t.nomor) === kataKecil.replace("#", ""))
          .map((t) => ({ kunci: String(t.id), nomor: t.nomor, nama: t.nama, sub: null, jarak: t.jarak }))
      : kata.length >= 2 && hasilLain?.kata === kata
        ? hasilLain.data.map((m) => ({ kunci: m.id, nomor: null, nama: m.nama, sub: m.wilayah, jarak: jarakKe(m) }))
        : [];
  const kunciPilih = pilih && pilih.jenis === mode ? String(pilih.id) : null;
  const namaPilih =
    pilih == null
      ? undefined
      : pilih.jenis === "jadwal"
        ? daftarJadwal.find((t) => t.id === pilih.id)?.nama
        : hasilLain?.data.find((m) => m.id === pilih.id)?.nama;
  const siapSimpan = kunciPilih != null && namaPilih != null;

  if (tersimpan != null) {
    return (
      <div className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-[12px]">
        <CheckCircle2 className="mt-px size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
        <span>
          Perubahan titik <span className="font-semibold">{tersimpan}</span> diajukan, menunggu persetujuan.
          <span className="block text-[11px] text-muted-foreground">Titik belum berubah sampai disetujui.</span>
        </span>
      </div>
    );
  }

  return (
    <div className="mt-3 border-t pt-2.5">
      <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">{judul}</div>
      <Tabs
        value={mode}
        onValueChange={(v) => {
          if (v === mode) return;
          setMode(v as "jadwal" | "lain");
          setCari("");
        }}
      >
        <TabsList className="h-7 w-full">
          <TabsTrigger value="jadwal" disabled={menyimpan} className="text-xs">
            Pengiriman ini
            <span className="font-mono text-[10px] tabular-nums text-muted-foreground">{daftarJadwal.length}</span>
          </TabsTrigger>
          <TabsTrigger value="lain" disabled={menyimpan} className="text-xs">
            Mitra lain
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {(mode === "lain" || daftarJadwal.length >= BATAS_CARI) && (
        <div className="relative mt-1.5">
          {memuatLain ? (
            <Loader2 className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground" aria-hidden />
          ) : (
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          )}
          <Input
            key={mode}
            autoFocus={mode === "lain"}
            value={cari}
            onChange={(e) => setCari(e.target.value)}
            aria-label="Cari mitra"
            placeholder={mode === "jadwal" ? `Cari di ${daftarJadwal.length} tujuan…` : "Ketik nama mitra…"}
            className="h-7 pl-7 text-xs"
          />
        </div>
      )}
      <div role="radiogroup" aria-label="Pilih mitra untuk titik ini" className="-mx-1 mt-1.5 max-h-40 overflow-y-auto">
        {baris.length === 0 && (
          <p className="px-2 py-3 text-center text-[11px] text-muted-foreground">
            {mode === "jadwal"
              ? "Tidak ada tujuan yang cocok."
              : kata.length < 2
                ? "Ketik minimal 2 huruf nama mitra."
                : memuatLain
                  ? "Mencari…"
                  : "Mitra tidak ditemukan."}
          </p>
        )}
        {baris.map((t) => {
          const aktif = t.kunci === kunciPilih;
          return (
            <button
              key={t.kunci}
              type="button"
              role="radio"
              aria-checked={aktif}
              disabled={menyimpan}
              onClick={() => setPilih(mode === "jadwal" ? { jenis: "jadwal", id: Number(t.kunci) } : { jenis: "lain", id: t.kunci })}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                aktif ? "bg-primary/10" : "hover:bg-muted"
              )}
            >
              {t.nomor != null ? (
                <span
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold",
                    aktif ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                  )}
                >
                  {t.nomor}
                </span>
              ) : (
                <span
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-full",
                    aktif ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                  )}
                >
                  <Store className="size-3" aria-hidden />
                </span>
              )}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={cn("truncate", aktif ? "font-semibold text-primary" : "text-foreground")}>{t.nama}</span>
                {t.sub && <span className="truncate text-[10px] text-muted-foreground">{t.sub}</span>}
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                {t.jarak != null ? formatJarakM(t.jarak) : "tanpa pin"}
              </span>
            </button>
          );
        })}
      </div>
      <Button
        size="sm"
        className="mt-2 w-full"
        disabled={menyimpan || !siapSimpan}
        onClick={async () => {
          if (!siapSimpan || namaPilih == null || pilih == null) return;
          setMenyimpan(true);
          const ok =
            pilih.jenis === "jadwal" ? await perbarui.simpan(pilih.id, lat, lng) : await perbarui.simpanMitraLain(pilih.id, lat, lng);
          setMenyimpan(false);
          if (ok) setTersimpan(namaPilih);
        }}
      >
        {menyimpan ? <Loader2 className="animate-spin" aria-hidden /> : <MapPinned aria-hidden />}
        <span className="truncate">{menyimpan ? "Menyimpan…" : siapSimpan ? "Pindahkan titik ke sini" : "Pilih mitra"}</span>
      </Button>
      <p className="mt-1.5 text-center text-[10px] text-muted-foreground">
        {pilih?.jenis === "lain" && mode === "lain" ? "Mengganti titik utama mitra · " : ""}Tercatat di riwayat titik mitra
      </p>
    </div>
  );
}
