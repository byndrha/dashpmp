"use client";

import { useEffect, useState } from "react";
import { Loader2, CheckCircle2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FotoThumbnail } from "@/components/produksi/foto-thumbnail";
import { formatDate, formatRupiah, formatTime } from "@/lib/format";
import { getVisitLogHistoryForMitraAction, type VisitLogHistoryEntry } from "@/app/mkesindo/pemasaran-app/actions";

function formatDateLong(dateISO: string): string {
  return `${dateISO.slice(8, 10)}/${dateISO.slice(5, 7)}/${dateISO.slice(0, 4)}`;
}

const LABEL_JENIS: Record<string, string> = {
  PENAGIHAN: "Penagihan",
  PEMESANAN: "Pemesanan",
  LAINNYA: "Lainnya",
  MAINTENANCE: "Pembinaan", // backward compat
};
const LABEL_SUB_JENIS: Record<string, string> = {
  PEMBINAAN: "Pembinaan",
  ESKALASI: "Eskalasi",
};

// Hanya untuk baris terstruktur (JenisKunjungan terisi). Varian, qty, dan
// status gagal pesanan tidak punya kolom sendiri — diambil dari segmen
// "Pesanan ..." di HasilKunjungan (lihat buildRingkasanKunjungan).
function RincianKunjungan({ entry: e }: { entry: VisitLogHistoryEntry }) {
  const jenis = (e.JenisKunjungan ?? "").split(",").filter(Boolean);
  // LAINNYA (dan MAINTENANCE, data lama) tidak tampil sendiri -- diganti chip
  // sub-jenisnya. Tanpa sub-jenis tersimpan dibaca sebagai Pembinaan.
  const adaLainnya = jenis.some((j) => j === "LAINNYA" || j === "MAINTENANCE");
  const subJenis = (e.SubJenisLainnya ?? "").split(",").filter(Boolean);
  const chips = [
    ...jenis.filter((j) => j !== "LAINNYA" && j !== "MAINTENANCE").map((j) => LABEL_JENIS[j] ?? j),
    ...(adaLainnya ? (subJenis.length ? subJenis : ["PEMBINAAN"]).map((s) => LABEL_SUB_JENIS[s] ?? s) : []),
  ];
  const pesanan = e.HasilKunjungan?.split(" | ").find((bagian) => bagian.startsWith("Pesanan"));
  const pesananGagal = pesanan?.startsWith("Pesanan GAGAL") ?? false;

  return (
    <div className="mt-2 flex flex-col gap-1.5 text-xs">
      <div className="flex flex-wrap gap-1">
        {chips.map((label) => (
          <span key={label} className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium">
            {label}
          </span>
        ))}
      </div>
      {e.HasilPenagihan != null && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-muted-foreground">Penagihan:</span>
          <span
            className={
              e.HasilPenagihan
                ? "rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400"
                : "rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-medium text-destructive"
            }
          >
            {e.HasilPenagihan ? "Berhasil" : "Tidak berhasil"}
          </span>
          {e.JumlahBayar != null && <span className="font-medium">{formatRupiah(e.JumlahBayar)}</span>}
          {e.MetodeBayar && (
            <span className="text-muted-foreground">{e.MetodeBayar === "TRANSFER" ? "Transfer" : "Tunai"}</span>
          )}
        </div>
      )}
      {pesanan && <p className={pesananGagal ? "text-destructive" : undefined}>{pesanan}</p>}
      {/* Terpisah dari baris pesanan: nomor SO dipertahankan saat kunjungan hari
          yang sama disimpan ulang, jadi bisa ada tanpa (atau sebelum) pesanan ini. */}
      {e.PemesananSalesOrderID && <p className="font-medium">SO #{e.PemesananSalesOrderID}</p>}
      {e.Catatan?.trim() && <p className="whitespace-pre-wrap text-muted-foreground">Catatan: {e.Catatan}</p>}
    </div>
  );
}

export function RiwayatKunjunganDialog({
  businessPartnerId,
  mitraName,
  onOpenChange,
}: {
  businessPartnerId: string | null;
  mitraName: string;
  onOpenChange: (open: boolean) => void;
}) {
  const [entries, setEntries] = useState<VisitLogHistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!businessPartnerId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setEntries(null);
      setError(null);
      return;
    }
    let cancelled = false;
    getVisitLogHistoryForMitraAction(businessPartnerId).then((result) => {
      if (cancelled) return;
      if (!result.success) {
        setError(result.error);
        return;
      }
      setEntries(result.data);
    });
    return () => {
      cancelled = true;
    };
  }, [businessPartnerId]);

  return (
    <Dialog open={businessPartnerId != null} onOpenChange={(open) => !open && onOpenChange(false)}>
      <DialogContent className="max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Riwayat Kunjungan — {mitraName}</DialogTitle>
        </DialogHeader>
        {error ? (
          <p className="text-xs text-destructive">{error}</p>
        ) : !entries ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Memuat...
          </div>
        ) : entries.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Belum ada riwayat kunjungan.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {entries.map((e) => (
              <div key={e.LogID} className="rounded-md border border-border p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium">{formatDateLong(e.LogDate)}</p>
                  {e.IsTerverifikasi && (
                    <span className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                      <CheckCircle2 className="size-3" /> Terverifikasi
                    </span>
                  )}
                </div>
                {e.JenisKunjungan ? (
                  <RincianKunjungan entry={e} />
                ) : (
                  <p className="mt-1 text-xs whitespace-pre-wrap text-muted-foreground">{e.HasilKunjungan}</p>
                )}
                {e.IsTerverifikasi && (e.FotoTampakDepanPath || e.FotoPenagihanPath || e.FotoBuktiTransferPath) && (
                  <div className="mt-2 flex gap-2">
                    <FotoThumbnail path={e.FotoTampakDepanPath} alt="Tampak depan" size={64} />
                    <FotoThumbnail path={e.FotoPenagihanPath} alt="Penagihan/penawaran" size={64} />
                    {e.FotoBuktiTransferPath && (
                      <FotoThumbnail path={e.FotoBuktiTransferPath} alt="Bukti transfer" size={64} />
                    )}
                  </div>
                )}
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Dicatat oleh: {e.dicatatOlehNama}
                  {e.IsTerverifikasi && e.VerifiedAt ? ` · Diverifikasi ${formatDate(e.VerifiedAt)} ${formatTime(e.VerifiedAt)}` : ""}
                </p>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
