"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FotoThumbnail } from "@/components/produksi/foto-thumbnail";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatDate, formatRupiah, formatTime } from "@/lib/format";
import { getPengajuanListAction, getPriceLevelOptionsAction } from "@/app/mkesindo/pemasaran-app/actions";
import type { PengajuanRow, PengajuanStatus } from "@/lib/queries/mitra-pengajuan";
// Value import (not just types) — kept from lib/mitra-classification.ts (a
// plain, DB-import-free module), NOT from queries/mitra-pengajuan.ts, which
// pulls in server-only mssql/pg code that would otherwise get bundled into
// this client component (every other @/lib/queries import in this codebase
// is type-only for exactly this reason).
import { AGEN_QTY_THRESHOLD, RPA_QTY_THRESHOLD } from "@/lib/mitra-classification";
import type { PriceLevelOption } from "@/lib/queries/mitra";

const MitraLocationMap = dynamic(
  () => import("@/components/dashboard/mitra-location-map").then((m) => m.MitraLocationMap),
  { ssr: false, loading: () => <Skeleton className="h-[260px] w-full rounded-lg" /> }
);

const LABEL_SUB_JENIS: Record<string, string> = {
  PEMBINAAN: "Pembinaan",
  ESKALASI: "Eskalasi",
};

const STATUS_VARIANT: Record<PengajuanStatus, "default" | "outline" | "destructive"> = {
  Menunggu: "outline",
  Diproses: "outline",
  Disetujui: "default",
  Ditolak: "destructive",
};

// Mirrors approvePengajuan()'s Gender classification in mitra-pengajuan.ts
// exactly: qty > RPA_QTY_THRESHOLD -> RPA ("Other"), qty > AGEN_QTY_THRESHOLD
// -> Agen ("Male"), else Outlet ("Female"). Imports the shared thresholds
// (see the import above) instead of duplicating the literals, so they can
// never drift apart.
function classifyPartnerType(qtyKantong: number | null): "Outlet" | "Agen" | "RPA" | null {
  if (qtyKantong == null) return null;
  if (qtyKantong > RPA_QTY_THRESHOLD) return "RPA";
  if (qtyKantong > AGEN_QTY_THRESHOLD) return "Agen";
  return "Outlet";
}

export function PengajuanSubTab() {
  const [rows, setRows] = useState<PengajuanRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [priceLevels, setPriceLevels] = useState<PriceLevelOption[]>([]);
  const [mapRow, setMapRow] = useState<PengajuanRow | null>(null);

  useEffect(() => {
    let cancelled = false;
    getPengajuanListAction().then((result) => {
      if (cancelled) return;
      if (!result.success) {
        setError(result.error);
        return;
      }
      setRows(result.data);
    });
    getPriceLevelOptionsAction().then((result) => {
      if (cancelled) return;
      if (result.success) setPriceLevels(result.data);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const priceByLevel = useMemo(() => new Map(priceLevels.map((p) => [p.Level, p.Price])), [priceLevels]);

  return (
    <div className="flex flex-col gap-2 p-4">
      <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
        Untuk mengajukan mitra baru, gunakan tombol Tambah Kunjungan (+) lalu pilih &quot;Mitra Baru&quot;.
      </p>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {!rows && !error && (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      )}
      {rows?.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Belum ada pengajuan.</p>}
      {rows?.map((r) => {
        const partnerType = classifyPartnerType(r.QtyKantong);
        const hasLocation = r.Latitude != null && r.Longitude != null;
        const harga =
          r.PriceLevel != null && priceByLevel.has(r.PriceLevel) ? formatRupiah(priceByLevel.get(r.PriceLevel)!) : "-";

        return (
          <Card
            key={r.PengajuanID}
            className={cn(hasLocation && "cursor-pointer transition-colors hover:bg-accent/50")}
            onClick={hasLocation ? () => setMapRow(r) : undefined}
          >
            <CardContent className="flex flex-col gap-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-medium">{r.NamaCalon}</p>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                  {partnerType && (
                    <Badge variant="outline" className="text-[10px]">
                      {partnerType}
                    </Badge>
                  )}
                  {r.SubJenisLainnya?.split(",")
                    .filter(Boolean)
                    .map((s) => (
                      <Badge key={s} variant="outline" className="text-[10px]">
                        {LABEL_SUB_JENIS[s] ?? s}
                      </Badge>
                    ))}
                  {r.QtyKantong != null && (
                    <Badge variant="secondary" className="text-[10px]">
                      Potensial
                    </Badge>
                  )}
                  <Badge variant={STATUS_VARIANT[r.Status]} className="shrink-0 text-[10px]">
                    {r.Status}
                  </Badge>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {r.Wilayah ?? "Belum ada wilayah"}
                {r.Kecamatan ? ` - ${r.Kecamatan}` : ""} · {formatDate(r.CreatedAt)}
              </p>
              {r.Alamat && <p className="text-xs text-muted-foreground">{r.Alamat}</p>}
              {r.NoHP && <p className="text-xs text-muted-foreground">{r.NoHP}</p>}
              {r.NamaPJ && <p className="text-xs text-muted-foreground">PJ: {r.NamaPJ}</p>}
              {r.NIK && <p className="text-xs text-muted-foreground">NIK: {r.NIK}</p>}
              {(r.Segmentasi || r.Kompetitor) && (
                <p className="text-xs text-muted-foreground">
                  {r.Segmentasi && <>{r.Segmentasi}</>}
                  {r.Segmentasi && r.Kompetitor && " · "}
                  {r.Kompetitor && <>Kompetitor: {r.Kompetitor}</>}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Diminta sampai{" "}
                {r.WaktuPermintaanSampai
                  ? `${formatDate(r.WaktuPermintaanSampai)} ${formatTime(r.WaktuPermintaanSampai)}`
                  : "-"}
              </p>
              <p className="text-xs text-muted-foreground">
                {r.QtyKantong != null ? `${r.QtyKantong.toLocaleString("id-ID")} kantong` : "-"} · {harga}
              </p>
              {r.CatatanKunjungan?.trim() && (
                <p className="text-xs whitespace-pre-wrap text-muted-foreground">Catatan: {r.CatatanKunjungan}</p>
              )}
              {(r.FotoDepanPath || r.FotoPenagihanPath || r.FotoNIKPath) && (
                // Klik foto (dan dialog pratinjaunya) tidak boleh ikut membuka peta kartu.
                <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
                  {r.FotoDepanPath && <FotoThumbnail path={r.FotoDepanPath} alt="Tampak depan" size={64} />}
                  {r.FotoPenagihanPath && <FotoThumbnail path={r.FotoPenagihanPath} alt="Penagihan/penawaran" size={64} />}
                  {r.FotoNIKPath && <FotoThumbnail path={r.FotoNIKPath} alt="Foto NIK" size={64} />}
                </div>
              )}
              {r.Status !== "Menunggu" && (r.Keterangan ?? r.CatatanTolak) && (
                <p
                  className={cn(
                    "rounded-md px-2 py-1.5 text-xs",
                    r.Status === "Ditolak" ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"
                  )}
                >
                  {r.Keterangan ?? r.CatatanTolak}
                </p>
              )}
            </CardContent>
          </Card>
        );
      })}

      <Dialog open={!!mapRow} onOpenChange={(open) => !open && setMapRow(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Lokasi — {mapRow?.NamaCalon}</DialogTitle>
            <DialogDescription className="sr-only">Lokasi pengajuan pada peta.</DialogDescription>
          </DialogHeader>
          {mapRow?.Latitude != null && mapRow?.Longitude != null && (
            <div className="flex flex-col gap-2">
              <MitraLocationMap latitude={mapRow.Latitude} longitude={mapRow.Longitude} onChange={() => {}} recenterKey={0} readOnly />
              <Button
                variant="outline"
                size="sm"
                className="w-fit"
                render={
                  <a href={`https://www.google.com/maps?q=${mapRow.Latitude},${mapRow.Longitude}`} target="_blank" rel="noopener noreferrer" />
                }
              >
                Buka di Google Maps
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
