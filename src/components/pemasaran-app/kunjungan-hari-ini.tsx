"use client";

import { useEffect, useState } from "react";
import { ClipboardCheck, Loader2, UserPlus } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Kosong } from "@/components/ui/kosong";
import { formatRupiah, formatTime } from "@/lib/format";
import { getKunjunganHariIniAction } from "@/app/mkesindo/pemasaran-app/actions";
import type { KunjunganHariIniRow } from "@/lib/queries/marketing-visit-log";
import { subscribeKunjunganConfirmed } from "@/lib/kunjungan-refresh-bus";

const LABEL_JENIS: Record<string, string> = {
  PENAGIHAN: "Penagihan",
  PEMESANAN: "Pemesanan",
  LAINNYA: "Lainnya",
};

const WARNA_JENIS: Record<string, string> = {
  PENAGIHAN: "bg-chart-3/15 text-chart-3",
  PEMESANAN: "bg-primary/15 text-primary",
  LAINNYA: "bg-muted text-muted-foreground",
};

function JenisChips({ raw }: { raw: string }) {
  const jenisList = raw.split(",").filter(Boolean);
  if (jenisList.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {jenisList.map((j) => (
        <Badge key={j} variant="outline" className={`text-[10px] px-1.5 py-0 font-medium border-0 ${WARNA_JENIS[j] ?? "bg-muted text-muted-foreground"}`}>
          {LABEL_JENIS[j] ?? j}
        </Badge>
      ))}
    </span>
  );
}

function KunjunganCard({ row }: { row: KunjunganHariIniRow }) {
  const waktu = row.waktu ? formatTime(row.waktu) : "";
  const penagihanBerhasil = row.hasilPenagihan === true;
  return (
    <Card className="gap-0 py-0">
      <CardContent className="px-3 py-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-medium">{row.namaMitra}</span>
              {row.mitraBaru && (
                <Badge variant="outline" className="shrink-0 gap-0.5 border-0 bg-warning/15 px-1.5 py-0 text-[10px] font-medium text-warning">
                  <UserPlus className="size-2.5" />
                  Baru
                </Badge>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-2">
              <JenisChips raw={row.jenisKunjungan} />
              {waktu && <span className="text-xs text-muted-foreground">{waktu}</span>}
            </div>
            {penagihanBerhasil && row.jumlahBayar != null && row.jumlahBayar > 0 && (
              <p className="mt-1 text-xs text-chart-3">Bayar {formatRupiah(row.jumlahBayar)}</p>
            )}
            {row.catatan && (
              <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{row.catatan}</p>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function KunjunganHariIni() {
  const [data, setData] = useState<KunjunganHariIniRow[] | null>(null);
  const [error, setError] = useState(false);

  const muat = () => {
    getKunjunganHariIniAction()
      .then(setData)
      .catch(() => setError(true));
  };

  useEffect(() => {
    muat();
    return subscribeKunjunganConfirmed(muat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="px-4 pb-2">
      <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
        <ClipboardCheck className="size-4" />
        Kunjungan Hari Ini
      </h2>
      {error ? (
        <p className="py-4 text-center text-sm text-destructive">Gagal memuat kunjungan.</p>
      ) : data == null ? (
        <div className="flex justify-center py-6"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
      ) : data.length === 0 ? (
        <Kosong ikon={ClipboardCheck} judul="Belum ada kunjungan hari ini" />
      ) : (
        <div className="flex flex-col gap-2">
          {data.map((row, i) => (
            <KunjunganCard key={i} row={row} />
          ))}
        </div>
      )}
    </section>
  );
}
