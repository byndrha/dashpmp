"use client";

// Ikon status Health Check driver untuk SATU pengiriman (jadwal+driver),
// dipakai di Validasi Rute dan Papan Pengiriman. Lingkaran berwarna berisi
// tanda + tebal (atau ikon orang di blok driver papan):
// - hijau : lolos (atau diambil alih dengan kode);
// - merah : tidak lolos — data kesehatan pengiriman ini perlu diperiksa ulang;
// - kuning: belum dilakukan cek kesehatan;
// - abu-abu "?" : status gagal dimuat;
// - kosong: status masih dimuat (`dimuat` false) — supaya status pengiriman
//   lain tidak sempat tampil saat berpindah pengiriman.
// Tooltip (komponen Tooltip aplikasi, bukan title bawaan browser) memuat
// status, waktu pemeriksaan, dan daftar periksa hasil tiap butir (tensi,
// alkohol, pandangan, SIM berlaku, SIM dibawa) dengan ikon bulat
// lolos/gagal/peringatan — dinilai dengan aturan yang sama dengan
// nilaiHealthCheck (lib/health-check-driver.ts). File terpisah dari dialog
// supaya papan tidak ikut memuat kode dialog/aksi server.
import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, CircleMinus, CircleX, Plus, User } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDate, formatTime } from "@/lib/format";
import { BATAS_TENSI, hariIniWibISO, statusSim } from "@/lib/health-check-driver";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export interface RingkasHealthCheck {
  Lolos: boolean;
  AmbilAlih: boolean;
  DiperiksaPada: string;
  AlasanGagal: string | null;
  AmbilAlihAlasan: string | null;
  // Nilai yang diperiksa — opsional supaya pemanggil lama yang hanya
  // membawa status tetap valid; tanpa nilai, tooltip memakai AlasanGagal.
  Sistolik?: number | null;
  Diastolik?: number | null;
  KadarAlkohol?: number | null;
  PandanganLolos?: boolean | null;
  SimDibawa?: boolean;
  SimBerlakuHingga?: string | null;
  Catatan?: string | null;
}

type Nada = "lolos" | "gagal" | "belum" | "galat";

const WARNA: Record<Nada, { lencana: string; teks: string }> = {
  lolos: { lencana: "bg-emerald-600 text-white", teks: "text-emerald-600 dark:text-emerald-400" },
  gagal: { lencana: "bg-red-600 text-white", teks: "text-red-600 dark:text-red-400" },
  belum: { lencana: "bg-amber-400 text-amber-950", teks: "text-amber-600 dark:text-amber-400" },
  galat: { lencana: "bg-muted-foreground/40 text-background", teks: "text-muted-foreground" },
};

// ---- Daftar periksa per butir ----

type HasilButir = "lolos" | "gagal" | "peringatan" | "kosong";

const IKON_BUTIR: Record<HasilButir, { ikon: typeof CircleCheck; warna: string }> = {
  lolos: { ikon: CircleCheck, warna: "text-emerald-600 dark:text-emerald-400" },
  gagal: { ikon: CircleX, warna: "text-red-600 dark:text-red-400" },
  peringatan: { ikon: CircleAlert, warna: "text-amber-600 dark:text-amber-400" },
  kosong: { ikon: CircleMinus, warna: "text-muted-foreground" },
};

interface Butir {
  label: string;
  nilai: string;
  hasil: HasilButir;
}

function butirHealthCheck(row: RingkasHealthCheck): Butir[] | null {
  // Baris lama tanpa nilai ukur → tidak bisa disusun per butir.
  if (row.Sistolik === undefined) return null;
  const b = BATAS_TENSI;
  const butir: Butir[] = [];

  if (row.Sistolik == null || row.Diastolik == null) {
    butir.push({ label: "Tekanan darah", nilai: "Belum diisi", hasil: "gagal" });
  } else {
    const ok =
      row.Sistolik >= b.sistolikMin &&
      row.Sistolik <= b.sistolikMaks &&
      row.Diastolik >= b.diastolikMin &&
      row.Diastolik <= b.diastolikMaks;
    butir.push({
      label: "Tekanan darah",
      nilai: `${row.Sistolik}/${row.Diastolik} mmHg`,
      hasil: ok ? "lolos" : "gagal",
    });
  }

  if (row.KadarAlkohol == null) {
    butir.push({ label: "Kadar alkohol", nilai: "Belum diisi", hasil: "gagal" });
  } else {
    butir.push({
      label: "Kadar alkohol",
      nilai: row.KadarAlkohol.toLocaleString("id-ID", { maximumFractionDigits: 3 }),
      hasil: row.KadarAlkohol === 0 ? "lolos" : "gagal",
    });
  }

  butir.push({
    label: "Fokus pandangan",
    nilai: row.PandanganLolos == null ? "Belum diisi" : row.PandanganLolos ? "Lolos" : "Tidak lolos",
    hasil: row.PandanganLolos ? "lolos" : "gagal",
  });

  // Masa berlaku SIM dinilai terhadap TANGGAL PEMERIKSAAN (bukan hari ini),
  // supaya tooltip menceritakan keadaan saat driver diperiksa.
  if (!row.SimBerlakuHingga) {
    butir.push({ label: "SIM berlaku", nilai: "Tidak ada", hasil: "gagal" });
  } else {
    const st = statusSim(
      { jenisSim: "", nomorSim: null, berlakuHingga: row.SimBerlakuHingga },
      hariIniWibISO(new Date(row.DiperiksaPada))
    );
    butir.push({
      label: "SIM berlaku",
      nilai: `s.d. ${formatDate(row.SimBerlakuHingga)}`,
      hasil: st === "berlaku" ? "lolos" : st === "hampir_habis" ? "peringatan" : "gagal",
    });
  }

  butir.push({
    label: "SIM fisik dibawa",
    nilai: row.SimDibawa ? "Ya" : "Tidak",
    hasil: row.SimDibawa ? "lolos" : "gagal",
  });

  return butir;
}

function DaftarPeriksa({ butir }: { butir: Butir[] }) {
  return (
    <ul className="mt-1.5 flex flex-col gap-1">
      {butir.map((x) => {
        const { ikon: Ikon, warna } = IKON_BUTIR[x.hasil];
        return (
          <li key={x.label} className="flex items-center gap-1.5">
            <Ikon className={cn("size-3.5 shrink-0", warna)} strokeWidth={2.5} />
            <span className="text-muted-foreground">{x.label}</span>
            <span
              className={cn(
                "ml-auto pl-3 font-medium tabular-nums",
                x.hasil === "gagal" && "text-red-600 dark:text-red-400",
                x.hasil === "peringatan" && "text-amber-600 dark:text-amber-400"
              )}
            >
              {x.nilai}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Lencana({
  nada,
  judul,
  waktu,
  rincian,
  className,
  ikon,
}: {
  nada: Nada;
  judul: string;
  waktu?: string;
  rincian?: ReactNode;
  className?: string;
  ikon: "plus" | "orang";
}) {
  const w = WARNA[nada];
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span />}
        aria-label={`Health Check: ${judul}`}
        className={cn(
          "inline-flex size-4 shrink-0 cursor-help items-center justify-center rounded-full shadow-sm",
          w.lencana,
          className
        )}
      >
        {nada === "galat" ? (
          <span className="text-[10px] leading-none font-black">?</span>
        ) : ikon === "orang" ? (
          <User className="size-3" strokeWidth={2.75} />
        ) : (
          <Plus className="size-3" strokeWidth={4} />
        )}
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-72 min-w-56">
        <p className="flex items-center gap-1.5 font-semibold">
          <span className={cn("size-2 shrink-0 rounded-full", w.lencana)} />
          <span className="text-muted-foreground">Health Check</span>
          <span className={w.teks}>{judul}</span>
        </p>
        {waktu && <p className="text-muted-foreground tabular-nums">Diperiksa {waktu}</p>}
        {rincian}
      </TooltipContent>
    </Tooltip>
  );
}

export function StatusHealthCheck({
  row,
  dimuat = true,
  galat = null,
  className,
  ikon = "plus",
}: {
  row: RingkasHealthCheck | null;
  className?: string;
  /** "orang": lingkaran status berisi ikon orang (dipakai di blok driver papan). */
  ikon?: "plus" | "orang";
  dimuat?: boolean;
  /** Status gagal dimuat dari server — abu-abu, bukan "belum dicek". */
  galat?: string | null;
}) {
  if (!dimuat) return null;
  const umum = { className, ikon };
  if (galat) {
    return <Lencana {...umum} nada="galat" judul="Gagal dimuat" rincian={<p className="text-muted-foreground">{galat}</p>} />;
  }
  if (!row) {
    return (
      <Lencana
        {...umum}
        nada="belum"
        judul="Belum dicek"
        rincian={<p className="text-muted-foreground">Belum dilakukan cek kesehatan untuk pengiriman ini.</p>}
      />
    );
  }
  const waktu = `${formatDate(row.DiperiksaPada)} ${formatTime(row.DiperiksaPada)}`;
  const butir = butirHealthCheck(row);
  const alasan = (row.AlasanGagal ?? "").split("; ").filter(Boolean);
  const catatan = row.Catatan ? <p className="mt-1.5 border-t pt-1.5 text-muted-foreground italic">{row.Catatan}</p> : null;

  const daftar = butir ? (
    <DaftarPeriksa butir={butir} />
  ) : alasan.length > 0 ? (
    <ul className="list-disc pl-4 text-foreground">
      {alasan.map((a) => (
        <li key={a}>{a}</li>
      ))}
    </ul>
  ) : null;

  if (row.Lolos) {
    return (
      <Lencana
        {...umum}
        nada="lolos"
        judul="Lolos"
        waktu={waktu}
        rincian={
          <>
            {daftar}
            {catatan}
          </>
        }
      />
    );
  }
  if (row.AmbilAlih) {
    return (
      <Lencana
        {...umum}
        nada="lolos"
        judul="Diambil alih"
        waktu={waktu}
        rincian={
          <>
            {daftar}
            <p className="mt-1.5 text-muted-foreground">
              Lolos lewat kode ambil alih{row.AmbilAlihAlasan ? ` — ${row.AmbilAlihAlasan}` : ""}
            </p>
            {catatan}
          </>
        }
      />
    );
  }
  return (
    <Lencana
      {...umum}
      nada="gagal"
      judul="Tidak lolos"
      waktu={waktu}
      rincian={
        <>
          {daftar}
          <p className="mt-1.5 text-muted-foreground">Perlu periksa ulang data kesehatan pengiriman ini.</p>
          {catatan}
        </>
      }
    />
  );
}
