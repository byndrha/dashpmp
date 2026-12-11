"use client";

// Papan Pengiriman Es Balok: satu baris per kendaraan, kartu per rit (DO
// ERP) berisi mitra tujuannya, kapasitas terisi (balok setara) per rit, dan
// keadaan GPS truk. Kunjungan ke mitra dideteksi otomatis dari jejak
// SoloFleet bila pin mitra sudah dipasang. Tahap 1: baca-saja dari ERP.

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  MapPinOff,
  RefreshCw,
  UserRound,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/lib/format";
import type { ActionResult } from "@/lib/action-result";
import type { PapanEsBalok } from "@/lib/papan-pengiriman-es-balok-handlers";
import type { RitBalok } from "@/lib/queries/papan-pengiriman-es-balok";
import type { PesananBalok } from "@/lib/queries/pemesanan-es-balok";
import type { VehiclePositionRow } from "@/lib/queries/armada-gps";
import { LegendaTimeline, TimelinePapanEsBalok } from "@/components/dashboard/timeline-papan-es-balok";

const INTERVAL_MS = 60_000;
const LAMA_MS = 15 * 60_000;

const ribuan = (n: number) => n.toLocaleString("id-ID");
const setara = (p: PesananBalok) => Math.max(0, p.realKecil - p.returKecil + 2 * (p.realBesar - p.returBesar));
const jamWib = (ms: number) =>
  new Date(ms).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

function geserTanggal(iso: string, hari: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + hari);
  return d.toISOString().slice(0, 10);
}

function labelTanggal(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function Qty({ p }: { p: PesananBalok }) {
  const k = p.realKecil - p.returKecil;
  const b = p.realBesar - p.returBesar;
  return (
    <span className="shrink-0 tabular-nums text-muted-foreground">
      {k > 0 && <span>K {ribuan(k)}</span>}
      {k > 0 && b > 0 && " · "}
      {b > 0 && <span>B {ribuan(b)}</span>}
      {k <= 0 && b <= 0 && "—"}
    </span>
  );
}

function ChipGps({ v, sekarang }: { v: VehiclePositionRow | undefined; sekarang: number }) {
  if (!v) return <span className="text-[11px] text-muted-foreground">Tanpa GPS</span>;
  const aktif = sekarang - Date.parse(v.recordedAt) <= LAMA_MS;
  const jalan = aktif && (v.speedKmh ?? 0) > 3;
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[11px] leading-4" title={`Update ${formatRelativeTime(v.recordedAt, new Date(sekarang))}`}>
      <span className={cn("size-1.5 shrink-0 rounded-full", !aktif ? "bg-muted-foreground" : jalan ? "bg-emerald-500" : "bg-amber-500")} />
      <span className="truncate">
        <span className="font-medium">
          {!aktif
            ? `Posisi ${formatRelativeTime(v.recordedAt, new Date(sekarang))}`
            : jalan
              ? `${Math.round(v.speedKmh ?? 0)} km/j`
              : "Diam"}
        </span>
        {v.rincian.lokasi && <span className="text-muted-foreground"> · {v.rincian.lokasi}</span>}
      </span>
    </span>
  );
}

function BarisPesanan({
  p,
  adaPin,
  tiba,
}: {
  p: PesananBalok;
  adaPin: boolean;
  tiba: { tiba: number; pergi: number } | undefined;
}) {
  return (
    <li className="flex items-start gap-2 py-1.5">
      <span className="mt-0.5 shrink-0">
        {p.tahap === "retur" ? (
          <CornerDownLeft className="size-3.5 text-orange-500" aria-label="Ada retur" />
        ) : p.tahap === "selesai" || tiba ? (
          <CheckCircle2 className="size-3.5 text-emerald-500" aria-label="Selesai" />
        ) : !adaPin ? (
          <MapPinOff className="size-3.5 text-muted-foreground/60" aria-label="Titik mitra belum dipasang" />
        ) : (
          <span className="block size-3.5 rounded-full border-2 border-muted-foreground/40" aria-label="Belum tiba" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2 text-xs">
          <span className="truncate font-medium">{p.agen}</span>
          <Qty p={p} />
        </div>
        <div className="flex items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
          <span className="truncate">{p.wilayah ?? "Wilayah tidak diketahui"}</span>
          {tiba && (
            <span className="shrink-0 font-medium text-emerald-600 dark:text-emerald-400">
              · tiba {jamWib(tiba.tiba)}
            </span>
          )}
          {!adaPin && !tiba && p.tahap !== "selesai" && <span className="shrink-0">· tanpa titik</span>}
        </div>
      </div>
    </li>
  );
}

function KartuRit({ r, urutan, kapasitas, data }: { r: RitBalok; urutan: number; kapasitas: number | null; data: PapanEsBalok }) {
  const persen = kapasitas ? Math.round((r.setara / kapasitas) * 100) : null;
  const berpin = r.pesanan.filter((p) => p.agenId && data.pin[p.agenId]);
  const tiba = r.pesanan.filter((p) => data.kunjungan[p.id]).length;
  return (
    <div className="flex w-80 max-w-[calc(100vw-2rem)] flex-col rounded-lg bg-background">
      <div className="flex items-start justify-between gap-2 border-b px-3 py-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold leading-5">
            Rit {urutan} <span className="font-normal text-muted-foreground">· DO {r.nomor}</span>
          </div>
          <div className="flex items-center gap-1 truncate text-[11px] leading-4 text-muted-foreground">
            <UserRound className="size-3 shrink-0" />
            <span className="truncate">{[r.sopir ?? "Sopir belum diisi", r.kernet].filter(Boolean).join(" · ")}</span>
          </div>
        </div>
        {berpin.length > 0 && (
          <Badge variant="secondary" className="shrink-0 text-[11px]">
            {tiba}/{berpin.length} tiba
          </Badge>
        )}
      </div>
      <div className="px-3 pt-2">
        <div className="flex items-baseline justify-between text-[11px] leading-4">
          <span className="text-muted-foreground">Muatan</span>
          <span className={cn("font-medium tabular-nums", persen != null && persen > 100 && "text-destructive")}>
            {ribuan(r.setara)}
            {kapasitas ? ` / ${ribuan(kapasitas)} balok` : " balok"}
            {persen != null && <span className="text-muted-foreground"> · {persen}%</span>}
          </span>
        </div>
        {persen != null && (
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className={cn("h-full rounded-full", persen > 100 ? "bg-destructive" : persen >= 90 ? "bg-amber-500" : "bg-primary")}
              style={{ width: `${Math.min(100, persen)}%` }}
            />
          </div>
        )}
      </div>
      <ul className="divide-y px-3 pb-1">
        {r.pesanan.length === 0 && <li className="py-2 text-xs text-muted-foreground">Tidak ada pesanan di DO ini.</li>}
        {r.pesanan.map((p) => (
          <BarisPesanan key={p.id} p={p} adaPin={!!(p.agenId && data.pin[p.agenId])} tiba={data.kunjungan[p.id]} />
        ))}
      </ul>
      {r.catatan && <p className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">Catatan: {r.catatan}</p>}
    </div>
  );
}

export function PapanPengirimanEsBalok({
  awal,
  muatPapan,
}: {
  awal: PapanEsBalok;
  muatPapan: (tanggal: string) => Promise<ActionResult<PapanEsBalok>>;
}) {
  const [data, setData] = useState(awal);
  const [tanggal, setTanggal] = useState(awal.tanggal);
  const [memuat, setMemuat] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const [sekarang, setSekarang] = useState(() => Date.now());
  const [tampilKosong, setTampilKosong] = useState(false);

  async function muat(t: string) {
    setMemuat(true);
    const r = await muatPapan(t);
    setMemuat(false);
    setSekarang(Date.now());
    if (!r.success) {
      setGalat(r.error);
      return;
    }
    setGalat(null);
    setData(r.data);
  }

  function pilihTanggal(t: string) {
    if (!t) return;
    setTanggal(t);
    void muat(t);
  }

  // Segarkan berkala (status ERP, posisi & deteksi tiba).
  useEffect(() => {
    // Render awal tanpa jejak GPS (supaya halaman cepat) — muat sekarang.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- muat jejak sekali saat dipasang
    if (!awal.denganJejak) void muat(tanggal);
    const id = setInterval(() => void muat(tanggal), INTERVAL_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- muat stabil cukup per tanggal
  }, [tanggal]);

  const aktif = useMemo(() => data.kendaraan.filter((k) => k.rit.length > 0), [data]);
  const kosong = useMemo(() => data.kendaraan.filter((k) => k.rit.length === 0), [data]);
  const semuaPesanan = useMemo(() => [...aktif.flatMap((k) => k.rit.flatMap((r) => r.pesanan)), ...data.belumTerjadwal], [aktif, data]);
  const totalSetara = semuaPesanan.reduce((n, p) => n + setara(p), 0);
  const jumlahRit = aktif.reduce((n, k) => n + k.rit.length, 0);
  const jumlahPin = semuaPesanan.filter((p) => p.agenId && data.pin[p.agenId]).length;
  const jumlahTiba = semuaPesanan.filter((p) => data.kunjungan[p.id]).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button type="button" variant="outline" size="icon-sm" onClick={() => pilihTanggal(geserTanggal(tanggal, -1))} aria-label="Hari sebelumnya">
            <ChevronLeft />
          </Button>
          <Input type="date" value={tanggal} onChange={(e) => pilihTanggal(e.target.value)} className="h-8 w-40" />
          <Button type="button" variant="outline" size="icon-sm" onClick={() => pilihTanggal(geserTanggal(tanggal, 1))} aria-label="Hari berikutnya">
            <ChevronRight />
          </Button>
        </div>
        <span className="text-sm font-medium">{labelTanggal(tanggal)}</span>
        <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={() => void muat(tanggal)} disabled={memuat}>
          <RefreshCw className={cn("size-3.5", memuat && "animate-spin")} />
          Perbarui
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: "Pesanan", nilai: ribuan(semuaPesanan.length) },
          { label: "Belum dijadwalkan", nilai: ribuan(data.belumTerjadwal.length), peringatan: data.belumTerjadwal.length > 0 },
          { label: "Kendaraan · rit", nilai: `${aktif.length} · ${jumlahRit}` },
          { label: "Balok setara", nilai: ribuan(totalSetara) },
          { label: "Tiba (terdeteksi GPS)", nilai: jumlahPin ? `${jumlahTiba}/${jumlahPin}` : "—" },
        ].map((s) => (
          <div key={s.label} className="rounded-lg border bg-card px-3 py-2">
            <div className={cn("text-lg font-semibold tabular-nums", s.peringatan && "text-amber-600 dark:text-amber-400")}>{s.nilai}</div>
            <div className="text-[11px] text-muted-foreground">{s.label}</div>
          </div>
        ))}
      </div>

      {galat && (
        <p className="flex items-center gap-1.5 text-sm text-destructive">
          <AlertTriangle className="size-4" /> Gagal memuat papan: {galat}
        </p>
      )}
      {semuaPesanan.length > 0 && jumlahPin === 0 && (
        <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
          <MapPinOff className="mr-1 inline size-3.5" />
          Belum ada mitra tujuan yang punya titik GPS, jadi kedatangan truk belum bisa dideteksi otomatis. Pasang titik
          mitra di menu Mitra — deteksi &quot;tiba&quot; langsung aktif untuk mitra itu.
        </p>
      )}

      {data.belumTerjadwal.length > 0 && (
        <Card size="sm" className="py-0 ring-amber-500/40">
          <CardContent className="flex flex-col gap-2 px-3 py-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="size-4 text-amber-500" />
              <span className="text-sm font-semibold">Belum dijadwalkan</span>
              <Badge variant="secondary">{data.belumTerjadwal.length}</Badge>
              <span className="text-[11px] text-muted-foreground">pesanan belum masuk DO mana pun</span>
            </div>
            <ul className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
              {data.belumTerjadwal.map((p) => (
                <li key={p.id} className="border-t py-1.5">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="truncate font-medium">{p.agen}</span>
                    <Qty p={p} />
                  </div>
                  <div className="truncate text-[11px] text-muted-foreground">{p.wilayah ?? "Wilayah tidak diketahui"}</div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <div className={cn("flex flex-col gap-3 transition-opacity", memuat && "opacity-60")}>
          {aktif.length === 0 && (
            <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
              Belum ada jadwal pengiriman (DO) di ERP untuk tanggal ini.
            </p>
          )}
          {aktif.length > 0 && (
            <>
              <TimelinePapanEsBalok
                kendaraan={aktif}
                data={data}
                sekarang={sekarang}
                infoGps={(k) => <ChipGps v={data.gps[k.id]} sekarang={sekarang} />}
                detailRit={(r, urutan) => {
                  const k = aktif.find((x) => x.rit.includes(r));
                  return <KartuRit r={r} urutan={urutan} kapasitas={k?.kapasitas ?? null} data={data} />;
                }}
              />
              <LegendaTimeline />
              {data.denganJejak && !data.pabrik && (
                <p className="text-xs text-muted-foreground">
                  Lokasi pabrik belum bisa ditebak dari GPS (data posisi kurang), jadi jam keluar/kembali rit belum
                  tampil.
                </p>
              )}
            </>
          )}
          {kosong.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setTampilKosong((x) => !x)}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                {tampilKosong ? "Sembunyikan" : "Tampilkan"} {kosong.length} kendaraan tanpa jadwal
              </button>
              {tampilKosong && (
                <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {kosong.map((k) => (
                    <div key={k.id} className="flex flex-col gap-0.5 rounded-lg border px-3 py-2">
                      <span className="truncate text-xs font-semibold">{k.nama}</span>
                      <ChipGps v={data.gps[k.id]} sekarang={sekarang} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
      </div>
    </div>
  );
}
