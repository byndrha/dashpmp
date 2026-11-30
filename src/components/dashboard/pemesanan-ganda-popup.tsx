"use client";

// Popup perbandingan pesanan ganda (spec 2026-11-30 "B"): SO-SO mitra yang
// sama dengan tanggal operasional yang sama, dengan tiga tindakan —
// Gabungkan ke SO X, Hapus SO Y, Bukan ganda — abaikan. Aturan boleh-tidaknya
// (rencanaGabung) juga dihitung di sini hanya untuk menonaktifkan tombol;
// server memuat ulang kelompok dari DB dan memeriksa ulang semuanya. Id SO
// yang tampil ikut dikirim: server menolak bila kelompok aktif sudah berbeda
// (pesanan baru/terhapus sejak popup dibuka).
import { useState, useTransition } from "react";
import { AlertTriangle, EyeOff, Merge, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { konfirmasi } from "@/components/konfirmasi";
import { formatDate, formatDateWib, formatKemasanQty, formatTime, formatTimeWib } from "@/lib/format";
import { rencanaGabung, uraiKunciGanda, type SoUntukGanda } from "@/lib/pemesanan-ganda";
import type { SalesOrderListRow } from "@/lib/queries/pemesanan";
import { TahapBadge } from "@/components/dashboard/pemesanan-papan";
import {
  abaikanGandaAction,
  gabungkanPesananAction,
  hapusPesananGandaAction,
} from "@/app/mkesindo/(dashboard)/pemesanan/actions";

function soUntukGanda(r: SalesOrderListRow): SoUntukGanda {
  return {
    salesOrderId: r.SalesOrderID,
    businessPartnerId: r.BusinessPartnerID,
    tanggalOperasional: r.TanggalOperasional,
    berjalan: r.Status !== "Belum Dijadwalkan",
    punyaDO: r.HasDO,
  };
}

function nomorPendek(voucherNo: string): string {
  // "MKE/SO/005019/2026-11/003/001" → "SO 005019"
  const m = /\/SO\/(\d+)\//.exec(voucherNo);
  return m ? `SO ${m[1]}` : voucherNo;
}

function Pembuat({ row }: { row: SalesOrderListRow }) {
  const label = row.Sumber === "MARKETING" ? "Marketing" : row.Sumber === "OO" ? "OO" : "Tidak diketahui";
  return (
    <div className="min-w-0">
      <p className="truncate">
        <span className="font-medium text-foreground">{label}</span>
        {row.SumberAkunNama && <span className="text-muted-foreground"> · {row.SumberAkunNama}</span>}
      </p>
      <p className="tabular-nums text-muted-foreground">
        {row.SumberPada
          ? `${formatDate(row.SumberPada)} ${formatTime(row.SumberPada)}`
          : `${formatDateWib(row.TransDate)} ${formatTimeWib(row.TransDate)}`}
      </p>
    </div>
  );
}

export function PemesananGandaPopup({
  kunci,
  baris,
  onSelesai,
}: {
  kunci: string | null;
  baris: SalesOrderListRow[];
  onSelesai: (berubah: boolean) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [sedang, setSedang] = useState<string | null>(null);
  const terbuka = kunci != null;
  const urai = kunci ? uraiKunciGanda(kunci) : null;
  const urut = [...baris].sort((a, b) => String(a.VoucherNo).localeCompare(String(b.VoucherNo)));
  const kelompok = urut.map(soUntukGanda);
  const mitra = urut[0]?.CustomerName ?? "";

  function alasanGabung(r: SalesOrderListRow): string | null {
    if (r.HasDO) return "Pesanan yang sudah ber-DO tidak bisa ditambah qty-nya — hapus pesanan lain atau abaikan";
    const rencana = rencanaGabung(kelompok, r.SalesOrderID);
    if (!rencana.ok) return rencana.alasan;
    if (rencana.dihapus.length === 0) return "Tidak ada pesanan lain yang bisa digabung";
    return null;
  }

  async function gabung(r: SalesOrderListRow) {
    if (!kunci) return;
    const lain = urut.filter((x) => x.SalesOrderID !== r.SalesOrderID && !x.HasDO);
    const ok = await konfirmasi(
      `Gabungkan ke ${nomorPendek(r.VoucherNo)}? Qty ${lain.map((x) => nomorPendek(x.VoucherNo)).join(", ")} dijumlahkan ke ${nomorPendek(r.VoucherNo)} (10 KG & 5 KG terpisah, bonus ikut), lalu pesanan lain itu dihapus.`,
      { tombol: "Gabungkan" }
    );
    if (!ok) return;
    setSedang(r.SalesOrderID);
    startTransition(async () => {
      const res = await gabungkanPesananAction({
        kunci,
        tujuanSalesOrderId: r.SalesOrderID,
        salesOrderIds: urut.map((x) => x.SalesOrderID),
      });
      setSedang(null);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success(`Pesanan ${mitra} digabung ke ${nomorPendek(r.VoucherNo)}.`);
      if (res.data.peringatan) toast.warning(res.data.peringatan);
      onSelesai(true);
    });
  }

  async function hapus(r: SalesOrderListRow) {
    const ok = await konfirmasi(
      `Hapus ${nomorPendek(r.VoucherNo)}? Sales Order ini dihapus dan dikeluarkan dari jadwal pengirimannya (${formatKemasanQty(r.Qty10KG, r.Qty5KG)}).`
    );
    if (!ok) return;
    setSedang(r.SalesOrderID);
    startTransition(async () => {
      const res = await hapusPesananGandaAction(r.SalesOrderID);
      setSedang(null);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success(`${nomorPendek(r.VoucherNo)} dihapus.`);
      onSelesai(true);
    });
  }

  function abaikan() {
    if (!kunci) return;
    setSedang("abaikan");
    startTransition(async () => {
      const res = await abaikanGandaAction(
        kunci,
        urut.map((x) => x.SalesOrderID)
      );
      setSedang(null);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success("Tanda ganda disembunyikan untuk pesanan-pesanan ini.");
      onSelesai(true);
    });
  }

  return (
    <Dialog open={terbuka} onOpenChange={(o) => !o && !pending && onSelesai(false)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-warning" />
            Pesanan ganda
          </DialogTitle>
          <DialogDescription>
            {mitra} — {urut.length} pesanan untuk tanggal kirim {urai ? formatDateWib(urai.tanggalOperasional) : "-"}.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col divide-y overflow-hidden rounded-lg border text-xs">
          <div className="hidden grid-cols-[110px_minmax(0,1fr)_60px_minmax(0,1.4fr)_auto] gap-3 bg-muted/40 px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground sm:grid">
            <span>No. SO</span>
            <span>Qty</span>
            <span>Jam</span>
            <span>Pembuat</span>
            <span>Tahap</span>
          </div>
          {urut.map((r) => {
            const alasan = alasanGabung(r);
            const memproses = pending && sedang === r.SalesOrderID;
            return (
              <div key={r.SalesOrderID} className="flex flex-col gap-2 px-3 py-2.5">
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-[110px_minmax(0,1fr)_60px_minmax(0,1.4fr)_auto] sm:items-center">
                  <span className="font-medium text-foreground" title={r.VoucherNo}>
                    {nomorPendek(r.VoucherNo)}
                  </span>
                  <span className="tabular-nums">{formatKemasanQty(r.Qty10KG, r.Qty5KG)}</span>
                  <span className="tabular-nums text-muted-foreground">{r.DueDate ? formatTime(r.DueDate) : "-"}</span>
                  <Pembuat row={r} />
                  <span className="col-span-2 sm:col-span-1">
                    <TahapBadge row={r} />
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    disabled={pending || alasan != null}
                    title={alasan ?? `Jumlahkan qty pesanan lain ke ${nomorPendek(r.VoucherNo)}`}
                    onClick={() => gabung(r)}
                  >
                    <Merge className="size-3.5" />
                    {memproses ? "Memproses..." : `Gabungkan ke ${nomorPendek(r.VoucherNo)}`}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs text-destructive"
                    disabled={pending || r.HasDO}
                    title={r.HasDO ? "Sudah ber-DO — tidak bisa dihapus" : `Hapus ${nomorPendek(r.VoucherNo)}`}
                    onClick={() => hapus(r)}
                  >
                    <Trash2 className="size-3.5" />
                    Hapus
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
        {/* Alasan tertulis (bukan hanya tooltip) bila tidak ada satu pun tujuan gabung yang mungkin. */}
        {urut.length > 0 && urut.every((r) => alasanGabung(r) != null) && (
          <p className="flex items-start gap-1.5 rounded-md bg-muted/50 px-2.5 py-2 text-xs text-muted-foreground">
            <AlertTriangle className="mt-px size-3.5 shrink-0 text-warning" />
            {kelompok.filter((s) => s.berjalan || s.punyaDO).length > 1
              ? "Lebih dari satu pesanan sudah berjalan — gabungkan tidak tersedia; bereskan lewat Ubah Pemesanan atau hapus yang belum ber-DO."
              : urut.some((r) => r.HasDO)
                ? "Pesanan yang sudah ber-DO tidak bisa ditambah qty-nya — hapus pesanan lain atau abaikan."
                : alasanGabung(urut[0])}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={abaikan} title="Sembunyikan tanda ganda untuk pesanan-pesanan ini">
            <EyeOff className="size-3.5" />
            {pending && sedang === "abaikan" ? "Menyimpan..." : "Bukan ganda — abaikan"}
          </Button>
          <Button variant="ghost" disabled={pending} onClick={() => onSelesai(false)}>
            Tutup
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
