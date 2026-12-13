"use client";

// Papan Pengiriman Es Balok — padanan Papan Pengiriman Es Kristal: kartu
// berkepala menempel, baris per kendaraan (ubin, GPS, kapasitas, total balok
// & km), kartu rit di sumbu jam, lajur sopir, dan dialog detail rit berpeta.
// Kunjungan ke mitra dideteksi otomatis dari jejak SoloFleet bila pin mitra
// sudah dipasang. Tahap 1: baca-saja dari ERP.

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, MapPinOff, RefreshCw, Truck } from "lucide-react";
import { TombolMelebar } from "@/components/ui/tombol-melebar";
import { AngkaBerjalan } from "@/components/dashboard/angka-berjalan";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { mergeImagesGrid, shareImageBlob, shareTextBlock } from "@/lib/share-image";
import { MenuBagikan, tungguSampai, type ModeBagikan } from "@/components/dashboard/validasi-rute-es-balok/bagikan";
import type {
  ActionsValidasiEsBalok,
  DialogValidasiEsBalokProps,
  HandleDialogValidasiEsBalok,
} from "@/components/dashboard/validasi-rute-es-balok/dialog";
import type { ActionResult } from "@/lib/action-result";
import type { PapanEsBalok } from "@/lib/papan-pengiriman-es-balok-handlers";
import type { KendaraanPapan } from "@/lib/queries/papan-pengiriman-es-balok";
import { keadaanRit, LegendaTimeline, susunBlok, TimelinePapanEsBalok } from "@/components/dashboard/timeline-papan-es-balok";

// Leaflet menyentuh `window` saat impor — dialog berpeta hanya di klien.
const DialogValidasiEsBalok = dynamic<DialogValidasiEsBalokProps>(
  () => import("@/components/dashboard/validasi-rute-es-balok/dialog").then((m) => m.DialogValidasiEsBalok),
  { ssr: false }
);

const INTERVAL_MS = 60_000;

const ribuan = (n: number) => n.toLocaleString("id-ID");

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

export function PapanPengirimanEsBalok({
  awal,
  muatPapan,
  onData,
  onBukaTerbuka,
  actionsValidasi,
}: {
  awal: PapanEsBalok;
  muatPapan: (tanggal: string) => Promise<ActionResult<PapanEsBalok>>;
  /** Data terbaru (tanggal dipilih) — dipakai tab Pengiriman Terbuka. */
  onData?: (data: PapanEsBalok) => void;
  onBukaTerbuka?: () => void;
  /** Action Validasi Rute PT ini (dialog rit + "Bagikan Semua Rute"). */
  actionsValidasi: ActionsValidasiEsBalok;
}) {
  const [data, setData] = useState(awal);
  const [tanggal, setTanggal] = useState(awal.tanggal);
  const [memuat, setMemuat] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const [sekarang, setSekarang] = useState(() => Date.now());
  const [tampilKosong, setTampilKosong] = useState(false);
  const [dibuka, setDibuka] = useState<{ kendaraanId: string; ritId: string; lanjutanDari?: string } | null>(null);

  // Bagikan Semua Rute: satu dialog potret digilir per rit (urut kendaraan, lalu rit).
  const [batch, setBatch] = useState<{ n: number; total: number; ritId: string } | null>(null);
  const batalRef = useRef(false);
  const kepalaRef = useRef<HTMLDivElement>(null);
  const dialogBatchRef = useRef<HandleDialogValidasiEsBalok>(null);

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
    onData?.(r.data);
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

  // Kendaraan tanpa rit hari ini tetap tampil di timeline bila punya kartu
  // lanjutan rit ber-DO (perjalanan kemarin yang belum kembali saat 00.00).
  const adaKartu = useCallback(
    (k: KendaraanPapan) => k.rit.length > 0 || (data.lanjutan?.[k.id]?.some((l) => l.rit) ?? false),
    [data]
  );
  const aktif = useMemo(() => data.kendaraan.filter(adaKartu), [data, adaKartu]);
  const kosong = useMemo(() => data.kendaraan.filter((k) => !adaKartu(k)), [data, adaKartu]);
  const semuaPesanan = useMemo(() => [...aktif.flatMap((k) => k.rit.flatMap((r) => r.pesanan)), ...data.belumTerjadwal], [aktif, data]);
  const totalSetara = aktif.reduce((n, k) => n + k.setara, 0);
  const jumlahRit = aktif.reduce((n, k) => n + k.rit.length, 0);
  const jumlahPin = semuaPesanan.filter((p) => p.agenId && data.pin[p.agenId]).length;
  const jumlahTiba = semuaPesanan.filter((p) => data.kunjungan[p.id]).length;
  const awalHari = Date.parse(`${data.tanggal}T00:00:00+07:00`);
  const hariIni = sekarang >= awalHari && sekarang < awalHari + 24 * 3600_000;

  async function bagikanSemua(mode: ModeBagikan) {
    if (batch || !actionsValidasi) return;
    const sasaran = aktif.flatMap((k) => k.rit.map((r, i) => ({ ritId: r.id, label: `${k.nama} · Rit ${i + 1}` })));
    if (sasaran.length === 0) {
      toast.error("Tidak ada rit untuk dibagikan pada tanggal ini.");
      return;
    }
    batalRef.current = false;
    const gambar: { label: string; blob: Blob }[] = [];
    const teks: string[] = [];
    let gagal = 0;
    const batal = () => batalRef.current;
    try {
      for (let i = 0; i < sasaran.length && !batal(); i++) {
        const s = sasaran[i];
        try {
          setBatch({ n: i + 1, total: sasaran.length, ritId: s.ritId });
          // Dialog dipasang oleh setBatch di atas; tunggu handle-nya tersedia.
          if (!(await tungguSampai(() => dialogBatchRef.current != null, 10000, batal))) {
            if (!batal()) gagal++;
            continue;
          }
          const h = dialogBatchRef.current!;
          if (mode === "detail") {
            const t = await h.teksUntukBatch(s.ritId, batal);
            if (batal()) break;
            if (t) teks.push(t);
            else gagal++;
          } else {
            const blob = await h.tangkapUntukBatch(s.ritId, mode, batal);
            if (batal()) break;
            if (blob) gambar.push({ label: s.label, blob });
            else gagal++;
          }
        } catch {
          if (!batal()) gagal++;
        }
      }
    } finally {
      setBatch(null);
    }
    if (batalRef.current) {
      toast.info("Dibatalkan.");
      return;
    }
    if (gagal > 0) toast.error(`${gagal} rit gagal ditangkap`);
    const judul = `Validasi Rute — ${labelTanggal(data.tanggal)}`;
    try {
      if (mode === "detail") {
        if (teks.length === 0) return void toast.error("Tidak ada rit yang berhasil diproses.");
        await shareTextBlock(teks.join("\n\n"), judul);
        return;
      }
      if (gambar.length === 0) return void toast.error("Tidak ada rit yang berhasil diproses.");
      await shareImageBlob(await mergeImagesGrid(gambar), `validasi-rute-${data.tanggal}.png`, judul);
    } catch {
      toast.error("Gagal membagikan.");
    }
  }

  // Rit yang dibuka dicari ulang dari data terbaru (muat ulang berkala).
  const kendaraanDibuka = dibuka ? aktif.find((k) => k.id === dibuka.kendaraanId) : undefined;
  const blokDibuka = kendaraanDibuka
    ? susunBlok(kendaraanDibuka, data, awalHari, sekarang).find((b) => b.rit?.id === dibuka!.ritId)
    : undefined;

  return (
    <Card className="relative gap-0 overflow-visible pt-0">
      <div ref={kepalaRef} className="sticky top-(--tinggi-kepala-halaman,0px) z-30 rounded-t-xl border-b bg-card pt-4 pb-3">
        {memuat && (
          <div className="absolute inset-x-0 bottom-0 z-10 h-0.5 overflow-hidden bg-primary/15">
            <div className="h-full w-1/3 animate-indeterminate rounded-full bg-primary" />
          </div>
        )}
        <CardHeader className="flex flex-col gap-2">
          <div className="flex w-full flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="font-display">Papan Pengiriman {hariIni ? "Hari Ini" : labelTanggal(data.tanggal)}</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                <Button type="button" variant="outline" size="icon" className="size-8" disabled={memuat} onClick={() => pilihTanggal(geserTanggal(tanggal, -1))} aria-label="Hari sebelumnya">
                  <ChevronLeft className="size-4" />
                </Button>
                <Input type="date" value={tanggal} disabled={memuat} onChange={(e) => pilihTanggal(e.target.value)} className="h-8 w-40 text-xs" />
                <Button type="button" variant="outline" size="icon" className="size-8" disabled={memuat} onClick={() => pilihTanggal(geserTanggal(tanggal, 1))} aria-label="Hari berikutnya">
                  <ChevronRight className="size-4" />
                </Button>
              </div>
              {actionsValidasi && (
                <>
                  <MenuBagikan
                    ukuran="sm"
                    label={batch ? `${batch.n} / ${batch.total}` : "Bagikan Semua Rute"}
                    sibuk={batch != null}
                    onPilih={(m) => void bagikanSemua(m)}
                  />
                  {batch && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => (batalRef.current = true)}>
                      Batal
                    </Button>
                  )}
                </>
              )}
              <TombolMelebar
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void muat(tanggal)}
                disabled={memuat}
                ikon={<RefreshCw className={cn("size-3.5", memuat && "animate-spin")} />}
                label="Perbarui"
              />
            </div>
          </div>
          <div className="flex w-full flex-row flex-wrap items-center justify-between gap-2">
            <CardDescription className="tabular-nums">
              <AngkaBerjalan teks={String(aktif.length)} /> kendaraan &middot; <AngkaBerjalan teks={String(jumlahRit)} /> rit &middot;{" "}
              <AngkaBerjalan teks={ribuan(totalSetara)} /> balok setara &middot; <AngkaBerjalan teks={ribuan(semuaPesanan.length)} /> pesanan
              {jumlahPin > 0 && (
                <>
                  {" "}
                  &middot; tiba terdeteksi {jumlahTiba}/{jumlahPin}
                </>
              )}
            </CardDescription>
            {data.belumTerjadwal.length > 0 && (
              <button
                type="button"
                onClick={onBukaTerbuka}
                className="flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-1 text-xs font-medium text-amber-700 hover:bg-amber-500/25 dark:text-amber-400"
              >
                <AlertTriangle className="size-3.5" />
                {data.belumTerjadwal.length} pesanan belum dijadwalkan
              </button>
            )}
          </div>
        </CardHeader>
      </div>

      <CardContent className={cn("flex flex-col gap-3 pt-3 transition-opacity", memuat && "opacity-70")}>
        {galat && (
          <p className="flex items-center gap-1.5 text-sm text-destructive">
            <AlertTriangle className="size-4" /> Gagal memuat papan: {galat}
          </p>
        )}
        {semuaPesanan.length > 0 && jumlahPin === 0 && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <MapPinOff className="size-3.5 shrink-0" />
            Lengkapi pin lokasi mitra agar pengiriman terdeteksi otomatis.
          </p>
        )}
        {aktif.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Belum ada jadwal pengiriman (DO) di ERP untuk tanggal ini.</p>
        ) : (
          <>
            <TimelinePapanEsBalok
              kepalaRef={kepalaRef}
              kendaraan={aktif}
              data={data}
              sekarang={sekarang}
              onBukaRit={(k, b) => setDibuka({ kendaraanId: k.id, ritId: b.rit!.id, lanjutanDari: b.lanjutanDari })}
            />
            <LegendaTimeline />
            {data.denganJejak && !data.pabrik && (
              <p className="text-xs text-muted-foreground">
                Lokasi pabrik belum bisa ditebak dari GPS (data posisi kurang), jadi jam keluar/kembali rit belum tampil.
              </p>
            )}
          </>
        )}
        {kosong.length > 0 && (
          <div>
            <button type="button" onClick={() => setTampilKosong((x) => !x)} className="text-xs text-muted-foreground hover:text-foreground">
              {tampilKosong ? "Sembunyikan" : "Tampilkan"} {kosong.length} kendaraan tanpa jadwal
            </button>
            {tampilKosong && (
              <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {kosong.map((k) => (
                  <div key={k.id} className="flex items-center gap-2 rounded-lg border px-3 py-2">
                    <Truck className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate font-mono text-xs font-semibold">{k.nama}</span>
                    <span className="ml-auto text-[11px] text-muted-foreground">{data.gps[k.id] ? "GPS" : "Tanpa GPS"}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>

      {dibuka && (
        <DialogValidasiEsBalok
          buka
          onTutup={() => setDibuka(null)}
          ritId={dibuka.ritId}
          lanjutanDari={dibuka.lanjutanDari}
          actions={actionsValidasi}
          keadaan={
            kendaraanDibuka && blokDibuka
              ? keadaanRit(blokDibuka, data, !!data.gps[kendaraanDibuka.id], awalHari, sekarang)
              : undefined
          }
          onBerubah={() => void muat(tanggal)}
        />
      )}
      {actionsValidasi && batch && (
        <DialogValidasiEsBalok
          ref={dialogBatchRef}
          buka
          paksaTumpuk
          ritId={batch.ritId}
          actions={actionsValidasi}
          progresBatch={{ n: batch.n, total: batch.total, onBatal: () => (batalRef.current = true) }}
          onTutup={() => {
            batalRef.current = true;
          }}
          onBerubah={() => {}}
        />
      )}
    </Card>
  );
}
