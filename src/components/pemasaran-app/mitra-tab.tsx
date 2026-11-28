"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { History, Loader2, Pencil, Plus, Search } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MitraDetailDialog } from "@/components/dashboard/mitra-detail-dialog";
import { RiwayatPengajuanSheet } from "@/components/pemasaran-app/riwayat-pengajuan-sheet";
import { ChipStatusTitik } from "@/components/riwayat-titik-mitra";
import {
  getMitraListAction,
  getPriceLevelOptionsAction,
  getStatusTitikMitraSayaAction,
  getWilayahDeliveryAction,
} from "@/app/mkesindo/pemasaran-app/actions";
import { URUTAN_PERLU_DICEK, type StatusTitik } from "@/lib/titik-mitra";
import { formatRupiah } from "@/lib/format";
import type { MitraRow, PriceLevelOption } from "@/lib/queries/mitra";
import type { PemasaranWilayahDeliveryRow } from "@/lib/queries/pemasaran-wilayah-delivery";

export function MitraTab() {
  const [mitra, setMitra] = useState<MitraRow[] | null>(null);
  const [wilayahStats, setWilayahStats] = useState<PemasaranWilayahDeliveryRow[] | null>(null);
  const [priceLevels, setPriceLevels] = useState<PriceLevelOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"daftar" | "perlu" | "wilayah">("daftar");
  // Status titik dimuat terpisah — gagal/lambat tidak menahan daftar.
  // null = masih memuat.
  const [statusTitik, setStatusTitik] = useState<Record<string, StatusTitik> | null>(null);
  const [galatStatus, setGalatStatus] = useState<string | null>(null);
  const [detailMitraId, setDetailMitraId] = useState<string | null>(null);
  const [riwayatOpen, setRiwayatOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getMitraListAction(), getWilayahDeliveryAction(), getPriceLevelOptionsAction()]).then(
      ([mitraResult, wilayahResult, priceLevelResult]) => {
        if (cancelled) return;
        if (!mitraResult.success) {
          setError(mitraResult.error);
          return;
        }
        setMitra(mitraResult.data);
        if (!wilayahResult.success) {
          setError(wilayahResult.error);
          return;
        }
        setWilayahStats(wilayahResult.data);
        // Non-fatal if this one fails — the Harga line just falls back to
        // "-" per-card (see priceByLevel below), not worth blocking the
        // whole tab over.
        if (priceLevelResult.success) setPriceLevels(priceLevelResult.data);
      }
    );
    getStatusTitikMitraSayaAction()
      .then((r) => {
        if (cancelled) return;
        if (r.success) setStatusTitik(r.data);
        else setGalatStatus(r.error);
      })
      .catch(() => {
        if (!cancelled) setGalatStatus("Gagal memuat status titik mitra.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const priceByLevel = useMemo(() => new Map(priceLevels.map((p) => [p.Level, p.Price])), [priceLevels]);

  const filtered = useMemo(() => {
    if (!mitra) return [];
    const q = search.trim().toLowerCase();
    if (!q) return mitra;
    return mitra.filter((m) => m.Name.toLowerCase().includes(q));
  }, [mitra, search]);

  // "Perlu dicek": Baru dipindah → Belum ada titik → Belum terverifikasi,
  // lalu nama. Mitra nonaktif & Stok Cadangan (memang tanpa titik) tidak ikut.
  const perluDicek = useMemo(() => {
    if (!mitra || !statusTitik) return [];
    const prioritas = (id: string) => {
      const s = statusTitik[id];
      return s ? URUTAN_PERLU_DICEK.indexOf(s) : -1;
    };
    return mitra
      .filter((m) => !m.IsSuspended && !m.IsCadangan && prioritas(m.BusinessPartnerID) >= 0)
      .sort((a, b) => prioritas(a.BusinessPartnerID) - prioritas(b.BusinessPartnerID) || a.Name.localeCompare(b.Name, "id"));
  }, [mitra, statusTitik]);

  const mitraCountByWilayah = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of mitra ?? []) {
      if (!m.Wilayah) continue;
      map.set(m.Wilayah, (map.get(m.Wilayah) ?? 0) + 1);
    }
    return map;
  }, [mitra]);

  if (error) return <p className="p-4 text-sm text-destructive">{error}</p>;
  if (!mitra) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">{mitra.length} mitra terdaftar</p>
        <div className="flex items-center gap-1.5">
          <Button size="sm" render={<Link href="/mkesindo/pemasaran-app/pengajuan/baru" />} className="gap-1.5">
            <Plus className="size-3.5" /> Ajukan Mitra
          </Button>
          <Button size="icon" variant="outline" onClick={() => setRiwayatOpen(true)} title="Riwayat Pengajuan">
            <History className="size-4" />
          </Button>
        </div>
      </div>

      <div className="flex gap-1.5">
        <Button size="sm" variant={view === "daftar" ? "default" : "outline"} onClick={() => setView("daftar")}>
          Daftar Mitra
        </Button>
        <Button size="sm" variant={view === "perlu" ? "default" : "outline"} onClick={() => setView("perlu")}>
          Perlu dicek{statusTitik && perluDicek.length > 0 ? ` (${perluDicek.length})` : ""}
        </Button>
        <Button size="sm" variant={view === "wilayah" ? "default" : "outline"} onClick={() => setView("wilayah")}>
          Peta Wilayah
        </Button>
      </div>

      {view === "daftar" ? (
        <>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input placeholder="Cari nama mitra..." className="pl-8" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          {filtered.map((m) => (
            <Card key={m.BusinessPartnerID}>
              <CardContent className="flex items-start gap-1 p-3">
                <button
                  type="button"
                  onClick={() => setDetailMitraId(m.BusinessPartnerID)}
                  className="flex min-w-0 flex-1 flex-col gap-1 text-left"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="truncate text-sm font-medium">{m.Name}</p>
                    <div className="flex shrink-0 items-center gap-1">
                      {statusTitik?.[m.BusinessPartnerID] && <ChipStatusTitik status={statusTitik[m.BusinessPartnerID]} />}
                      <Badge variant="outline" className="shrink-0 text-[10px]">
                        {m.PartnerType}
                      </Badge>
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {m.Kontak ?? "-"} · {m.Wilayah ?? "-"}
                    {m.Kecamatan ? ` - ${m.Kecamatan}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">{m.Capacity ?? 0} kantong/hari</p>
                  <p className="text-xs text-muted-foreground">
                    Harga:{" "}
                    <span className="font-medium text-foreground">
                      {m.PriceLevel != null && priceByLevel.has(m.PriceLevel)
                        ? formatRupiah(priceByLevel.get(m.PriceLevel)!)
                        : "-"}
                    </span>
                  </p>
                </button>
                <Link
                  href={`/mkesindo/pemasaran-app/mitra/${m.BusinessPartnerID}/edit`}
                  title="Edit Data Mitra"
                  className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-muted"
                >
                  <Pencil className="size-3.5" />
                </Link>
              </CardContent>
            </Card>
          ))}
        </>
      ) : view === "perlu" ? (
        <>
          <p className="text-xs text-muted-foreground">
            Mitra yang titik lokasinya perlu dicek saat kunjungan: baru dipindah, belum ada titik, atau belum terverifikasi
            (kunjungan/drop dalam 100 m pada 60 hari terakhir).
          </p>
          {galatStatus ? (
            <p className="py-6 text-center text-sm text-destructive">{galatStatus}</p>
          ) : !statusTitik ? (
            <p className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Memuat status titik…
            </p>
          ) : perluDicek.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Semua titik mitra sudah terverifikasi.</p>
          ) : (
            perluDicek.map((m) => (
              <Card key={m.BusinessPartnerID}>
                <CardContent className="p-0">
                  <Link
                    href={`/mkesindo/pemasaran-app/mitra/${m.BusinessPartnerID}`}
                    className="flex items-start justify-between gap-2 p-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{m.Name}</p>
                      <p className="text-xs text-muted-foreground">
                        {m.Wilayah ?? "-"}
                        {m.Kecamatan ? ` - ${m.Kecamatan}` : ""}
                      </p>
                    </div>
                    <ChipStatusTitik status={statusTitik[m.BusinessPartnerID]} />
                  </Link>
                </CardContent>
              </Card>
            ))
          )}
        </>
      ) : (
        (wilayahStats ?? []).map((w) => (
          <Card key={w.Wilayah}>
            <CardContent className="flex items-center justify-between p-3">
              <p className="font-medium">{w.Wilayah}</p>
              <p className="text-sm tabular-nums text-muted-foreground">{mitraCountByWilayah.get(w.Wilayah) ?? 0} mitra</p>
            </CardContent>
          </Card>
        ))
      )}

      <MitraDetailDialog businessPartnerId={detailMitraId} onOpenChange={(open) => !open && setDetailMitraId(null)} />
      {riwayatOpen && <RiwayatPengajuanSheet onClose={() => setRiwayatOpen(false)} />}
    </div>
  );
}
