"use client";

// Log Pergerakan Validasi Rute Es Balok: catatan perjalanan (berhenti,
// keluar jalur, sinyal hilang, ngebut) + urutan kunjungan aktual, dan baris
// kejanggalan per tujuan (dipakai daftar tujuan). Sumber: analisisJejak
// (src/lib/analisis-jejak.ts). Klik baris → peta terbang ke titiknya.

import {
  ArrowDownUp,
  CircleAlert,
  Gauge,
  MapPinOff,
  Route,
  SignalLow,
  Timer,
  TriangleAlert,
  Warehouse,
} from "lucide-react";
import type { ComponentType, CSSProperties, ReactNode } from "react";
import { formatJarakM, type BerhentiTerklasifikasi, type JenisBerhenti } from "@/lib/klasifikasi-berhenti";
import type { AnalisisJejak, CatatanPerjalanan, MasalahTujuan } from "@/lib/analisis-jejak";

export interface FokusPeta {
  lat: number;
  lng: number;
}

const WARNA_BERHENTI: Record<JenisBerhenti, string> = {
  bongkar: "#059669",
  pabrik: "#64748b",
  di_jalur: "#d97706",
  menyimpang: "#dc2626",
};
const LABEL_BERHENTI: Record<JenisBerhenti, string> = {
  bongkar: "Bongkar",
  pabrik: "Di pabrik",
  di_jalur: "Berhenti di jalur",
  menyimpang: "Di luar rute",
};
const WARNA_DROP = "#7c3aed";
const WARNA_KELUAR = "#dc2626";

// Waktu analisis = ISO dari epoch GPS → tampil jam WIB.
const jam = (isoStr: string) =>
  new Date(isoStr).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
const rentang = (a: string, b: string) => (a === b ? jam(a) : `${jam(a)}–${jam(b)}`);

function keteranganBerhenti(b: BerhentiTerklasifikasi): string {
  switch (b.jenis) {
    case "bongkar":
      return `#${b.tujuan?.nomor} ${b.tujuan?.nama}`;
    case "pabrik":
      return "Area pabrik";
    case "di_jalur":
      return b.tujuan && b.jarakTujuanM != null
        ? `Di jalur rute · ${formatJarakM(b.jarakTujuanM)} dari #${b.tujuan.nomor} ${b.tujuan.nama}`
        : "Di jalur rute";
    case "menyimpang":
      return b.jarakRencanaM != null ? `${formatJarakM(b.jarakRencanaM)} dari rute rencana` : "Tanpa rute rencana";
  }
}

function Baris({
  warna,
  ikon: Ikon,
  waktu,
  label,
  children,
  onClick,
}: {
  warna: string;
  ikon: ComponentType<{ className?: string; style?: CSSProperties }> | null;
  waktu?: ReactNode;
  label: ReactNode;
  children?: ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      title={onClick ? "Tampilkan di peta" : undefined}
      className="flex w-full items-start gap-2 rounded-lg border border-dashed px-2 py-1 text-left text-[11px] transition-colors enabled:hover:brightness-110"
      style={{
        borderColor: `${warna}80`,
        background: `linear-gradient(${warna}1a, ${warna}1a), color-mix(in oklab, var(--popover) 88%, transparent)`,
      }}
    >
      {Ikon ? (
        <Ikon className="mt-0.5 size-3.5 shrink-0" style={{ color: warna }} />
      ) : (
        <span className="mt-1 size-2.5 shrink-0 rounded-full" style={{ background: warna }} />
      )}
      <span className="flex min-w-0 flex-col">
        <span className="flex flex-wrap items-center gap-x-1.5">
          {waktu && <span className="font-semibold tabular-nums">{waktu}</span>}
          <span className="font-semibold" style={{ color: warna }}>
            {label}
          </span>
        </span>
        {children && <span className="text-muted-foreground">{children}</span>}
      </span>
    </button>
  );
}

/** Kejanggalan satu tujuan (di kartu tujuannya). */
export function MasalahTujuanBaris({ m, onFokus }: { m: MasalahTujuan; onFokus: (f: FokusPeta) => void }) {
  switch (m.jenis) {
    case "drop_meleset":
      return (
        <Baris
          warna={WARNA_DROP}
          ikon={MapPinOff}
          waktu={`${rentang(m.kandidat.mulai, m.kandidat.selesai)} · ${m.kandidat.menit} mnt`}
          label="Titik drop diragukan"
          onClick={() => onFokus({ lat: m.kandidat.lat, lng: m.kandidat.lng })}
        >
          Singgah {formatJarakM(m.jarakM)} di {m.arah} pin
          {m.lintasM != null && ` · melintas ±${formatJarakM(m.lintasM)}`}
        </Baris>
      );
    case "pin_di_pabrik":
      return (
        <Baris warna="#d97706" ikon={Warehouse} label="Pin mitra di area pabrik">
          Pin hanya ±{formatJarakM(m.jarakM)} dari pabrik — kemungkinan pin salah.
        </Baris>
      );
    case "hanya_melintas":
      return (
        <Baris
          warna="#d97706"
          ikon={Route}
          waktu={m.waktu ? jam(m.waktu) : undefined}
          label="Hanya melintas"
          onClick={() => onFokus({ lat: m.lat, lng: m.lng })}
        >
          Lewat ±{formatJarakM(m.jarakM)} dari pin tanpa singgah.
        </Baris>
      );
    case "tidak_didatangi":
      return (
        <Baris warna={WARNA_KELUAR} ikon={CircleAlert} label="Tidak didatangi" onClick={() => onFokus({ lat: m.lat, lng: m.lng })}>
          Truk tidak mendekati pin (terdekat {formatJarakM(m.jarakM)}
          {m.waktu ? `, ${jam(m.waktu)}` : ""}).
        </Baris>
      );
    case "bongkar_lama":
      return (
        <Baris warna="#d97706" ikon={Timer} label={`Singgah lama · ${m.menit} mnt`}>
          Jauh di atas waktu bongkar biasa.
        </Baris>
      );
  }
}

function BarisCatatan({ c, onFokus }: { c: CatatanPerjalanan; onFokus: (f: FokusPeta) => void }) {
  switch (c.jenis) {
    case "berhenti":
      return (
        <Baris
          warna={WARNA_BERHENTI[c.b.jenis]}
          ikon={c.b.jenis === "menyimpang" ? TriangleAlert : null}
          waktu={`${rentang(c.b.mulai, c.b.selesai)} · ${c.b.menit} mnt`}
          label={LABEL_BERHENTI[c.b.jenis]}
          onClick={() => onFokus({ lat: c.b.lat, lng: c.b.lng })}
        >
          {keteranganBerhenti(c.b)}
        </Baris>
      );
    case "keluar_jalur":
      return (
        <Baris
          warna={c.menujuDrop.length > 0 ? WARNA_DROP : WARNA_KELUAR}
          ikon={Route}
          waktu={`${rentang(c.mulai, c.selesai)} · ${c.menit} mnt`}
          label="Keluar jalur rencana"
          onClick={() => onFokus({ lat: c.lat, lng: c.lng })}
        >
          Menempuh {formatJarakM(c.tempuhM)}, terjauh {formatJarakM(c.maksM)} dari rute
          {c.singgah.length > 0 && ` · singgah ${c.singgah.length}×`}
          {c.menujuDrop.length > 0 && ` · menuju ${c.menujuDrop.map((t) => `#${t.nomor}`).join(", ")}`}
        </Baris>
      );
    case "sinyal_hilang":
      return (
        <Baris
          warna="#64748b"
          ikon={SignalLow}
          waktu={`${rentang(c.mulai, c.selesai)} · ${c.menit} mnt`}
          label="Sinyal GPS terputus"
          onClick={() => onFokus({ lat: c.lat, lng: c.lng })}
        >
          Muncul lagi {formatJarakM(c.lompatM)} dari posisi terakhir.
        </Baris>
      );
    case "ngebut":
      return (
        <Baris
          warna="#ea580c"
          ikon={Gauge}
          waktu={rentang(c.mulai, c.selesai)}
          label={`Melaju ${Math.round(c.maksKmj)} km/j`}
          onClick={() => onFokus({ lat: c.lat, lng: c.lng })}
        />
      );
  }
}

/**
 * Log perjalanan satu rit. `analisis` null = perjalanan belum terdeteksi
 * dari GPS (tidak dinilai).
 */
export function LogPergerakanEsBalok({
  analisis,
  adaGps,
  onFokus,
}: {
  analisis: AnalisisJejak | null;
  adaGps: boolean;
  onFokus: (f: FokusPeta) => void;
}) {
  if (!analisis) {
    return (
      <p className="rounded-lg border border-dashed px-2.5 py-2 text-xs text-muted-foreground">
        {adaGps ? "Perjalanan rit ini belum terdeteksi dari GPS — tidak dinilai." : "Kendaraan tanpa GPS — tidak dinilai."}
      </p>
    );
  }
  if (analisis.catatan.length === 0 && !analisis.urutanAktual) {
    return <p className="px-1 text-xs text-muted-foreground">Tidak ada catatan perjalanan.</p>;
  }
  return (
    <div className="flex flex-col gap-1">
      {analisis.urutanAktual && (
        <Baris warna="#0284c7" ikon={ArrowDownUp} label="Urutan kunjungan berbeda dari rencana">
          Aktual: {analisis.urutanAktual.map((t) => `#${t.nomor}`).join(" → ")}
        </Baris>
      )}
      {analisis.catatan.map((c, i) => (
        <BarisCatatan key={`${c.jenis}-${c.mulai}-${i}`} c={c} onFokus={onFokus} />
      ))}
    </div>
  );
}
