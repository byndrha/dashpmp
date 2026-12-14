"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Loader2 } from "lucide-react";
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
// sengaja netral terang (gray-*), bukan token tema seperti bg-muted. Gaya
// sengaja polos (teks, garis tipis) mengikuti popup peta lainnya.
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
    <div className="w-64 text-[12px] leading-snug text-gray-800">
      <div className="flex items-center gap-1.5 text-[11px] text-gray-500">
        <span aria-hidden className="size-2 rounded-full" style={{ background: warna }} />
        Dugaan lokasi drop · <span className="tabular-nums">{waktu}</span>
      </div>
      <div className="mt-0.5 pr-3 text-[14px] font-semibold">
        {dugaan.nomor}. {dugaan.nama}
      </div>
      <div className="text-gray-600">
        Armada singgah <span className="tabular-nums">{formatJarakM(jarakPinM)}</span> dari pin mitra.
      </div>
      {perbarui && <PilihMitra lat={lat} lng={lng} bawaanId={dugaan.id} perbarui={perbarui} />}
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
  perbarui,
}: {
  lat: number;
  lng: number;
  bawaanId: number;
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
      <div className="mt-2 border-t border-gray-200 pt-2 text-emerald-700">
        Titik <span className="font-semibold">{tersimpan}</span> sudah dipindah ke sini. Berlaku mulai pengiriman berikutnya.
      </div>
    );
  }

  const gantiMode = (m: "jadwal" | "lain") => {
    if (m === mode) return;
    setMode(m);
    setCari("");
  };

  return (
    <div className="mt-2 border-t border-gray-200 pt-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-medium">Titik ini milik</span>
        <span role="tablist" aria-label="Sumber daftar mitra" className="flex gap-2 text-[11px]">
          {(
            [
              ["jadwal", "Pengiriman ini"],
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
                "underline-offset-2 focus-visible:outline-2 focus-visible:outline-gray-400",
                mode === m ? "font-semibold text-gray-900 underline decoration-2" : "text-gray-500 hover:text-gray-800 hover:underline"
              )}
            >
              {label}
            </button>
          ))}
        </span>
      </div>
      {(mode === "lain" || daftarJadwal.length >= BATAS_CARI) && (
        <input
          key={mode}
          autoFocus={mode === "lain"}
          value={cari}
          onChange={(e) => setCari(e.target.value)}
          aria-label="Cari mitra"
          placeholder={mode === "jadwal" ? `Cari di ${daftarJadwal.length} tujuan` : "Ketik nama mitra"}
          className="mt-1.5 h-7 w-full rounded-sm border border-gray-300 bg-white px-2 text-[12px] text-gray-800 outline-none placeholder:text-gray-400 focus:border-gray-500"
        />
      )}
      <div role="radiogroup" aria-label="Pilih mitra untuk titik ini" className="mt-1 max-h-36 overflow-y-auto border-y border-gray-200">
        {baris.length === 0 && (
          <p className="py-2.5 text-center text-[11px] text-gray-400">
            {mode === "jadwal"
              ? "Tidak ada tujuan yang cocok."
              : kata.length < 2
                ? "Ketik minimal 2 huruf."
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
                "flex w-full items-baseline gap-1.5 border-b border-gray-100 px-1 py-1 text-left last:border-b-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gray-400",
                aktif ? "bg-gray-100" : "hover:bg-gray-50"
              )}
            >
              <span className="w-3 shrink-0 text-center text-gray-900">{aktif ? <Check className="inline size-3" aria-hidden /> : null}</span>
              {t.nomor != null && <span className="w-5 shrink-0 text-right tabular-nums text-gray-400">{t.nomor}.</span>}
              <span className="min-w-0 flex-1 truncate">
                <span className={aktif ? "font-semibold text-gray-900" : "text-gray-700"}>{t.nama}</span>
                {t.sub && <span className="text-gray-400"> · {t.sub}</span>}
              </span>
              <span className={cn("shrink-0 tabular-nums", t.jarak == null ? "text-gray-400" : "text-gray-500")}>
                {t.jarak != null ? formatJarakM(t.jarak) : "—"}
              </span>
            </button>
          );
        })}
      </div>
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
        className="mt-2 flex h-7 w-full items-center justify-center gap-1.5 rounded-sm bg-gray-900 px-2 text-[12px] font-medium text-white hover:bg-gray-700 disabled:bg-gray-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-500"
      >
        {menyimpan && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
        <span className="truncate">{menyimpan ? "Menyimpan…" : siapSimpan ? `Pindahkan titik ${namaPilih} ke sini` : "Pilih mitra"}</span>
      </button>
      <p className="mt-1 text-[10px] text-gray-400">
        {pilih.jenis === "lain" && mode === "lain" ? "Mengganti titik utama mitra. " : ""}Perubahan tercatat di riwayat titik mitra.
      </p>
    </div>
  );
}
