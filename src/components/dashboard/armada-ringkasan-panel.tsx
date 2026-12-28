"use client";

// Panel "Ketersediaan Armada" di halaman Pemesanan: ikhtisar status dan isi
// batch semua armada. Tertutup secara default; data baru dimuat saat dibuka
// (CollapsibleCard tidak memasang isinya selama tertutup) lalu disegarkan tiap
// 60 detik.
import { useEffect, useState } from "react";
import { Truck } from "lucide-react";
import { CollapsibleCard } from "@/components/dashboard/collapsible-card";
import { sortArmadaByKetersediaan } from "@/lib/armada-sort";
import { cn } from "@/lib/utils";
import type { ArmadaRow } from "@/lib/queries/armada";
import type { ArmadaKetersediaan, ArmadaOperationalStatus } from "@/lib/queries/pengiriman-jadwal";
import { getRingkasanArmadaAction } from "@/app/mkesindo/(dashboard)/pemesanan/actions";

const SEGARKAN_MS = 60_000;

const jamWib = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

// Kantong 5 KG dihitung setengah, jadi bisa pecahan — maksimal 1 desimal.
const angka = (v: number) => v.toLocaleString("id-ID", { maximumFractionDigits: 1 });

export function ArmadaRingkasanPanel({ tanggal }: { tanggal: string }) {
  return (
    <CollapsibleCard
      title={
        <span className="flex items-center gap-2">
          <Truck className="size-4" />
          Ketersediaan Armada
        </span>
      }
      description="Status dan isi muatan semua armada."
      defaultOpen={false}
    >
      {/* key: ganti tanggal = mulai dari keadaan memuat, bukan data tanggal lama. */}
      <DaftarArmada key={tanggal} tanggal={tanggal} />
    </CollapsibleCard>
  );
}

type Ringkasan = Awaited<ReturnType<typeof getRingkasanArmadaAction>>;

function DaftarArmada({ tanggal }: { tanggal: string }) {
  const [data, setData] = useState<Ringkasan | null>(null);
  const [gagal, setGagal] = useState(false);

  useEffect(() => {
    let batal = false;
    // Server action diantre satu per satu oleh Next.js — jangan menumpuk
    // permintaan bila yang sebelumnya belum selesai.
    let berjalan = false;
    async function muat() {
      if (berjalan) return;
      berjalan = true;
      try {
        const hasil = await getRingkasanArmadaAction(tanggal);
        if (!batal) {
          setData(hasil);
          setGagal(false);
        }
      } catch {
        if (!batal) setGagal(true);
      } finally {
        berjalan = false;
      }
    }
    void muat();
    const timer = setInterval(() => void muat(), SEGARKAN_MS);
    return () => {
      batal = true;
      clearInterval(timer);
    };
  }, [tanggal]);

  if (data === null) {
    return (
      <p className={cn("py-4 text-center text-sm", gagal ? "text-destructive" : "text-muted-foreground")}>
        {gagal ? "Gagal memuat ketersediaan armada. Dicoba lagi otomatis." : "Memuat data..."}
      </p>
    );
  }
  if (data.length === 0) return <p className="py-4 text-center text-sm text-muted-foreground">Belum ada armada</p>;

  const perArmada = new Map(data.map((d) => [d.armada.ArmadaID, d.ketersediaan]));
  const terurut = sortArmadaByKetersediaan(
    data.map((d) => d.armada),
    perArmada,
    0
  );

  return (
    <div className="flex flex-col gap-2">
      {gagal && <p className="text-xs text-destructive">Gagal menyegarkan — menampilkan data terakhir.</p>}
      <ul className="grid grid-cols-2 gap-2 lg:grid-cols-3">
        {terurut.map(({ armada }) => (
          <KartuArmada key={armada.ArmadaID} armada={armada} ketersediaan={perArmada.get(armada.ArmadaID)} />
        ))}
      </ul>
    </div>
  );
}

function labelOperasional(s: ArmadaOperationalStatus | null | undefined): { teks: string; kelas: string } {
  if (!s) return { teks: "Status belum diketahui", kelas: "bg-muted text-muted-foreground" };
  switch (s.kind) {
    case "diam":
      return { teks: "Tersedia", kelas: "bg-primary/15 text-primary" };
    case "tiba":
      return { teks: "Tersedia · baru kembali", kelas: "bg-primary/15 text-primary" };
    case "proses_muat":
      return { teks: "Sedang dimuat", kelas: "bg-warning/15 text-warning" };
    case "menunggu_keberangkatan":
      return { teks: "Menunggu berangkat", kelas: "bg-warning/15 text-warning" };
    case "dalam_pengiriman":
      return { teks: `Dalam pengiriman${s.mitraTujuan ? ` → ${s.mitraTujuan}` : ""}`, kelas: "bg-chart-3/15 text-chart-3" };
    case "perjalanan_kembali":
      return { teks: "Perjalanan kembali", kelas: "bg-chart-3/15 text-chart-3" };
    case "maintenance":
      return { teks: s.label, kelas: "bg-destructive/15 text-destructive" };
  }
}

// Armada yang kondisinya bukan "Baik" tidak boleh terbaca "Tersedia": bila
// sedang diam, yang ditampilkan kondisinya.
function labelKartu(armada: ArmadaRow, s: ArmadaOperationalStatus | null | undefined) {
  if (armada.Status !== "Baik" && (!s || s.kind === "diam" || s.kind === "tiba")) {
    return { teks: armada.Status, kelas: "bg-destructive/15 text-destructive" };
  }
  return labelOperasional(s);
}

function KartuArmada({ armada, ketersediaan }: { armada: ArmadaRow; ketersediaan: ArmadaKetersediaan | undefined }) {
  const label = labelKartu(armada, ketersediaan?.operasional);
  return (
    <li className={cn("flex min-w-0 flex-col gap-2 rounded-lg border p-2", armada.Status !== "Baik" && "opacity-50")}>
      <div className="flex min-w-0 items-start gap-2">
        <Foto armada={armada} />
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
          <span className="max-w-full truncate text-sm font-semibold">{armada.Nama}</span>
          {armada.PlatNomor && <Plat nomor={armada.PlatNomor} />}
        </div>
      </div>
      <span className={cn("max-w-full self-start truncate rounded px-1.5 py-0.5 text-[11px] font-medium", label.kelas)} title={label.teks}>
        {label.teks}
      </span>
      <BarKapasitas maks={armada.KapasitasMaks} batch={ketersediaan?.batch ?? null} />
    </li>
  );
}

function BarKapasitas({ maks, batch }: { maks: number | null; batch: ArmadaKetersediaan["batch"] }) {
  const terisi = batch?.terisi ?? 0;
  const persen = maks ? (terisi / maks) * 100 : 0;
  return (
    <div className="mt-auto flex flex-col gap-1 text-[11px] text-muted-foreground tabular-nums">
      {maks == null ? (
        <span>Kapasitas belum diatur</span>
      ) : (
        <>
          <span>
            <span className={cn("font-semibold", terisi > maks ? "text-destructive" : "text-foreground")}>{angka(terisi)}</span> /{" "}
            <span className="font-semibold text-foreground">{angka(maks)}</span> kantong
          </span>
          <span className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <span
              className={cn("block h-full rounded-full", persen > 90 ? "bg-destructive" : persen >= 70 ? "bg-warning" : "bg-primary")}
              style={{ width: `${Math.min(100, persen)}%` }}
            />
          </span>
        </>
      )}
      <span>{batch ? `Batch ${jamWib.format(new Date(batch.jamJadwal))}` : "Tidak ada batch di jam ini"}</span>
    </div>
  );
}

// Plat nomor sebagai chip hitam bertulisan putih (sama dengan armada-pilihan.tsx).
function Plat({ nomor }: { nomor: string }) {
  return (
    <span className="shrink-0 rounded-[3px] bg-neutral-900 px-1.5 py-px font-mono text-[10px] font-semibold tracking-wide text-white">
      {nomor}
    </span>
  );
}

function Foto({ armada }: { armada: ArmadaRow }) {
  return armada.FotoPath ? (
    // eslint-disable-next-line @next/next/no-img-element -- foto unggahan bebas ukuran, sama dengan armada-pilihan.tsx
    <img src={armada.FotoPath} alt={armada.Nama} className="size-10 shrink-0 rounded-md object-cover" />
  ) : (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
      <Truck className="size-5" />
    </span>
  );
}
