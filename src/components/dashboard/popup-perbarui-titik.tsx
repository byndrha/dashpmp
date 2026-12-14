"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, MapPinOff, MapPinned, Search } from "lucide-react";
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

// Popup Leaflet selalu berlatar putih (tidak ikut tema), jadi warna di sini
// sengaja netral terang (gray-*), bukan token tema seperti bg-muted.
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
    <div className="w-64 text-gray-800">
      <span
        className="inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
        style={{ background: `${warna}18`, color: warna }}
      >
        <MapPinOff className="size-3" aria-hidden />
        Dugaan lokasi drop
      </span>
      <p className="mt-1.5 pr-3 text-[15px] font-semibold leading-snug">
        <span className="font-mono text-gray-400">#{dugaan.nomor}</span> {dugaan.nama}
      </p>
      <p className="mt-0.5 text-[12px] text-gray-500">
        <span className="font-mono tabular-nums">{waktu}</span> · singgah{" "}
        <strong className="font-semibold text-gray-700">{formatJarakM(jarakPinM)}</strong> dari pin
      </p>
      {perbarui && <PilihMitra lat={lat} lng={lng} bawaanId={dugaan.id} warna={warna} perbarui={perbarui} />}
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
  warna,
  perbarui,
}: {
  lat: number;
  lng: number;
  bawaanId: number;
  warna: string;
  perbarui: PerbaruiTitikMitra;
}) {
  const [mode, setMode] = useState<"jadwal" | "lain">("jadwal");
  const [pilih, setPilih] = useState<Pilihan>({ jenis: "jadwal", id: bawaanId });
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
  const kunciPilih = pilih.jenis === mode ? String(pilih.id) : null;
  const namaPilih =
    pilih.jenis === "jadwal"
      ? daftarJadwal.find((t) => t.id === pilih.id)?.nama
      : hasilLain?.data.find((m) => m.id === pilih.id)?.nama;
  const siapSimpan = kunciPilih != null && namaPilih != null;

  if (tersimpan != null) {
    return (
      <div className="mt-3 flex items-start gap-2 rounded-lg bg-emerald-50 px-2.5 py-2 text-[12px] text-emerald-800">
        <span className="mt-px flex size-4 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
          <Check className="size-3" aria-hidden />
        </span>
        <span>
          Titik <strong>{tersimpan}</strong> dipindah ke sini. Berlaku mulai pengiriman berikutnya.
        </span>
      </div>
    );
  }

  const gantiMode = (m: "jadwal" | "lain") => {
    if (m === mode) return;
    setMode(m);
    setCari("");
  };

  return (
    <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50/70">
      <div className="px-2.5 pt-2 text-[11px] font-semibold text-gray-600">Sebenarnya ini lokasi mitra</div>
      <div role="tablist" aria-label="Sumber daftar mitra" className="mx-2 mt-1.5 grid grid-cols-2 gap-0.5 rounded-md bg-gray-200/70 p-0.5">
        {(
          [
            ["jadwal", `Di pengiriman ini · ${daftarJadwal.length}`],
            ["lain", "Mitra lain"],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            disabled={menyimpan}
            onClick={() => gantiMode(m)}
            className={cn(
              "rounded px-1.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-violet-500",
              mode === m ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-800"
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {(mode === "lain" || daftarJadwal.length >= BATAS_CARI) && (
        <label className="mx-2 mt-1.5 flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2 focus-within:border-violet-400">
          {memuatLain ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin text-gray-400" aria-hidden />
          ) : (
            <Search className="size-3.5 shrink-0 text-gray-400" aria-hidden />
          )}
          <span className="sr-only">Cari mitra</span>
          <input
            key={mode}
            autoFocus={mode === "lain"}
            value={cari}
            onChange={(e) => setCari(e.target.value)}
            placeholder={mode === "jadwal" ? `Cari di ${daftarJadwal.length} tujuan…` : "Ketik nama mitra…"}
            className="h-7 min-w-0 flex-1 bg-transparent text-[12px] text-gray-800 outline-none placeholder:text-gray-400"
          />
        </label>
      )}
      <div role="radiogroup" aria-label="Pilih mitra untuk titik ini" className="mt-1 max-h-36 min-h-12 overflow-y-auto px-1 pb-1">
        {baris.length === 0 && (
          <p className="px-2 py-3 text-center text-[11px] text-gray-400">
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
              className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-violet-500"
              style={aktif ? { background: "white", boxShadow: `inset 0 0 0 1px ${warna}55` } : undefined}
            >
              <span
                aria-hidden
                className="flex size-3.5 shrink-0 items-center justify-center rounded-full border-2 bg-white"
                style={{ borderColor: aktif ? warna : "#d1d5db" }}
              >
                {aktif && <span className="size-1.5 rounded-full" style={{ background: warna }} />}
              </span>
              {t.nomor != null && <span className="w-6 shrink-0 font-mono text-[11px] tabular-nums text-gray-400">#{t.nomor}</span>}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={cn("truncate", aktif ? "font-semibold" : "text-gray-700")} style={aktif ? { color: warna } : undefined}>
                  {t.nama}
                </span>
                {t.sub && <span className="truncate text-[10px] text-gray-400">{t.sub}</span>}
              </span>
              <span className={cn("shrink-0 font-mono text-[11px] tabular-nums", t.jarak == null ? "italic text-gray-400" : "text-gray-500")}>
                {t.jarak != null ? formatJarakM(t.jarak) : "tanpa pin"}
              </span>
            </button>
          );
        })}
      </div>
      <div className="border-t border-gray-200 p-2">
        <button
          type="button"
          disabled={menyimpan || !siapSimpan}
          onClick={async () => {
            if (!siapSimpan || namaPilih == null) return;
            setMenyimpan(true);
            const ok =
              pilih.jenis === "jadwal" ? await perbarui.simpan(pilih.id, lat, lng) : await perbarui.simpanMitraLain(pilih.id, lat, lng);
            setMenyimpan(false);
            if (ok) setTersimpan(namaPilih);
          }}
          className="flex w-full items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[12px] font-semibold text-white shadow-sm transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500"
          style={{ background: warna }}
        >
          {menyimpan ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <MapPinned className="size-3.5" aria-hidden />}
          <span className="truncate">
            {menyimpan ? "Menyimpan…" : siapSimpan ? "Pindahkan titik ke sini" : "Pilih mitra dulu"}
          </span>
        </button>
        <p className="mt-1 text-center text-[10px] text-gray-400">
          {pilih.jenis === "lain" && mode === "lain" ? "Titik utama mitra · tercatat di riwayat titik" : "Tercatat di riwayat titik mitra"}
        </p>
      </div>
    </div>
  );
}
