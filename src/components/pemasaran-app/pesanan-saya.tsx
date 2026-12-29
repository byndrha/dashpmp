"use client";

// Daftar "Pesanan saya" di tab Pemasaran: SO yang dibuat marketing ini dari
// Aplikasi Marketing (30 hari terakhir) beserta tahapnya. Pembatalan hanya
// selama masih Belum Dijadwalkan; sesudah dijadwalkan perubahan lewat OO.
import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { ClipboardList, Loader2, RefreshCw, Trash2, X } from "lucide-react";
import { GeserAksi } from "@/components/ui/geser-aksi";
import { Kosong } from "@/components/ui/kosong";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { konfirmasi } from "@/components/konfirmasi";
import { cn } from "@/lib/utils";
import { formatKemasanQty, formatRupiah } from "@/lib/format";
import {
  batalkanPesananSayaAction,
  getPesananSayaAction,
  type PesananSayaRow,
  type TahapPesananSaya,
} from "@/app/mkesindo/pemasaran-app/actions";
import { subscribeKunjunganConfirmed } from "@/lib/kunjungan-refresh-bus";

const LENCANA: Record<TahapPesananSaya, string> = {
  "Belum Dijadwalkan": "bg-muted text-muted-foreground",
  Dijadwalkan: "bg-warning/15 text-warning",
  Dikirim: "bg-chart-3/15 text-chart-3",
  Terfaktur: "bg-primary/15 text-primary",
};

// dueDate = instan UTC sungguhan (lihat PesananSayaRow) → tampil dalam WIB.
const fmtWaktuKirim = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function PesananSaya() {
  const [rows, setRows] = useState<PesananSayaRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [memuat, startMemuat] = useTransition();
  const [membatalkan, setMembatalkan] = useState<string | null>(null);

  const muat = useCallback(() => {
    startMemuat(async () => {
      const res = await getPesananSayaAction();
      if (res.success) {
        setRows(res.data);
        setError(null);
      } else {
        setError(res.error);
      }
    });
  }, []);

  useEffect(() => {
    muat();
    // Pesanan baru (tombol Pesan / Tawar atau kunjungan) → muat ulang.
    return subscribeKunjunganConfirmed(muat);
  }, [muat]);

  async function batalkan(row: PesananSayaRow) {
    const ok = await konfirmasi(
      `Batalkan pesanan ${row.mitraNama}? Pesanan ${formatKemasanQty(row.qty10KG, row.qty5KG)} (${row.voucherNo}) akan dihapus.`,
      { tombol: "Batalkan Pesanan" }
    );
    if (!ok) return;
    setMembatalkan(row.salesOrderId);
    const res = await batalkanPesananSayaAction(row.salesOrderId);
    setMembatalkan(null);
    if (!res.success) {
      toast.error(res.error);
      muat();
      return;
    }
    toast.success("Pesanan dibatalkan.");
    setRows((prev) => prev?.filter((r) => r.salesOrderId !== row.salesOrderId) ?? prev);
  }

  return (
    <section className="flex flex-col gap-2 px-4 pt-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-sm font-semibold">Pesanan saya</h2>
        <Button variant="ghost" size="icon" onClick={muat} disabled={memuat} aria-label="Muat ulang pesanan">
          <RefreshCw className={cn("size-4", memuat && "animate-spin")} />
        </Button>
      </div>

      {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

      {rows === null && !error ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-16 w-full rounded-lg" />
          <Skeleton className="h-16 w-full rounded-lg" />
        </div>
      ) : rows && rows.length === 0 ? (
        <Kosong
          ikon={ClipboardList}
          judul="Belum ada pesanan"
          keterangan="Tidak ada pesanan dalam 30 hari terakhir. Buat pesanan lewat tombol Pesan / Tawar atau dari detail mitra."
          className="py-6"
        />
      ) : (
        rows?.map((r) => (
          <GeserAksi
            key={r.salesOrderId}
            aksi={
              r.tahap === "Belum Dijadwalkan" ? (
                <button
                  type="button"
                  onClick={() => batalkan(r)}
                  disabled={membatalkan === r.salesOrderId}
                  className="flex w-full flex-col items-center justify-center gap-1 bg-destructive text-xs font-medium text-white"
                >
                  <Trash2 className="size-4" />
                  Batalkan
                </button>
              ) : undefined
            }
          >
          <Card>
            <CardContent className="flex items-start justify-between gap-2 p-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="truncate text-sm font-medium">{r.mitraNama}</p>
                <p className="text-xs text-muted-foreground">
                  {formatKemasanQty(r.qty10KG, r.qty5KG)} · {formatRupiah(r.amount)}
                </p>
                <p className="text-xs text-muted-foreground">
                  Kirim {r.dueDate ? fmtWaktuKirim.format(new Date(r.dueDate)) : "-"} · {r.voucherNo}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", LENCANA[r.tahap])}>{r.tahap}</span>
                {r.tahap === "Belum Dijadwalkan" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 px-2 text-destructive"
                    disabled={membatalkan === r.salesOrderId}
                    onClick={() => batalkan(r)}
                  >
                    {membatalkan === r.salesOrderId ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />}
                    Batalkan
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
          </GeserAksi>
        ))
      )}
    </section>
  );
}
