"use client";

// Samakan qty pesanan dengan realisasi: pratinjau nilai tagihan, pembayaran
// yang sudah ada, dan alasan (kategori + teks, wajib untuk "Lainnya").

import { useState } from "react";
import { AlertTriangle, Equal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/action-result";
import type { PesananValidasi } from "@/lib/queries/validasi-rute-es-balok";
import { KATEGORI_ALASAN } from "@/lib/validasi-rute-es-balok/alasan";
import { bedaRealisasi, hitungSamakanQty } from "@/lib/validasi-rute-es-balok/aturan";
import type { Tulis } from "./tulis";

const ribuan = (n: number) => n.toLocaleString("id-ID");
const rupiah = (n: number) => `Rp ${n.toLocaleString("id-ID", { maximumFractionDigits: 0 })}`;
const MAKS_TEKS = 200;

function FormSamakan({
  p,
  sibuk,
  tulis,
  samakan,
  onSelesai,
}: {
  p: PesananValidasi;
  sibuk: boolean;
  tulis: Tulis;
  samakan: (pemesananId: string, versi: string, alasan: { kategori: string; teks: string | null }) => Promise<ActionResult<unknown>>;
  onSelesai: () => void;
}) {
  const hasil = hitungSamakanQty(p);
  const [kategori, setKategori] = useState<string>(p.alasan?.kategori ?? "");
  const [teks, setTeks] = useState(p.alasan?.teks ?? "");
  const pilihan = KATEGORI_ALASAN.find((k) => k.kode === kategori);
  const teksOk = !pilihan?.wajibTeks || teks.trim().length > 0;
  const siap = !!pilihan && teksOk;

  return (
    <>
      <div className="grid grid-cols-[auto_1fr_1fr] gap-x-4 gap-y-1 text-xs tabular-nums">
        <span />
        <span className="text-muted-foreground">Kecil</span>
        <span className="text-muted-foreground">Besar</span>
        <span className="text-muted-foreground">Pesanan</span>
        <span>{ribuan(p.kecilPesanan ?? 0)}</span>
        <span>{ribuan(p.besarPesanan ?? 0)}</span>
        <span className="text-muted-foreground">Realisasi</span>
        <span className="font-semibold">{ribuan(hasil.kecil)}</span>
        <span className="font-semibold">{ribuan(hasil.besar)}</span>
      </div>

      <div className="rounded-lg border bg-muted/40 px-2.5 py-2 text-xs">
        {hasil.hitungTotal ? (
          <p>
            Nilai tagihan: <span className="tabular-nums text-muted-foreground">{rupiah(hasil.totalLama)}</span>
            {" → "}
            <span className="font-semibold tabular-nums">{rupiah(hasil.jumlahTotal)}</span>
          </p>
        ) : (
          <p className="text-muted-foreground">Tagihan dihitung ERP di tahap berikutnya.</p>
        )}
      </div>

      {p.pembayaran > 0 && (
        <p className="flex items-start gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-px size-3.5 shrink-0" />
          {`Pesanan ini sudah ada pembayaran ${rupiah(p.pembayaran)}. Periksa ulang kesesuaiannya di ERP desktop.`}
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          Alasan beda realisasi
          <Select value={kategori} onValueChange={(v) => setKategori(v ?? "")} disabled={sibuk}>
            <SelectTrigger aria-label="Alasan" className="w-full text-sm text-foreground">
              <SelectValue>{(v: string) => KATEGORI_ALASAN.find((k) => k.kode === (v ?? kategori))?.label ?? "Pilih alasan…"}</SelectValue>
            </SelectTrigger>
            <SelectContent className="w-auto min-w-(--anchor-width)">
              {KATEGORI_ALASAN.map((k) => (
                <SelectItem key={k.kode} value={k.kode}>
                  {k.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <Textarea
          value={teks}
          maxLength={MAKS_TEKS}
          rows={2}
          disabled={sibuk}
          onChange={(e) => setTeks(e.target.value)}
          placeholder={pilihan?.wajibTeks ? "Jelaskan alasannya (wajib)" : "Keterangan tambahan (opsional)"}
          aria-label="Keterangan alasan"
          className="text-sm"
        />
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onSelesai} disabled={sibuk}>
          Batal
        </Button>
        <Button
          disabled={sibuk || !siap}
          onClick={async () => {
            const ok = await tulis(() => samakan(p.id, p.versi, { kategori, teks: teks.trim() || null }), {
              sukses: "Qty pesanan disamakan dengan realisasi",
            });
            if (ok) onSelesai();
          }}
        >
          Samakan qty
        </Button>
      </DialogFooter>
    </>
  );
}

export function TombolSamakanQty({
  p,
  sibuk,
  tulis,
  samakan,
}: {
  p: PesananValidasi;
  sibuk: boolean;
  tulis: Tulis;
  samakan: (pemesananId: string, versi: string, alasan: { kategori: string; teks: string | null }) => Promise<ActionResult<unknown>>;
}) {
  const [buka, setBuka] = useState(false);
  // Tombol hanya bila beda realisasi dan samakan memang akan menulis sesuatu.
  if (!bedaRealisasi(p) || !hitungSamakanQty(p).berubah) return null;
  return (
    <>
      <Button variant="outline" size="xs" disabled={sibuk} onClick={() => setBuka(true)}>
        <Equal />
        Samakan qty
      </Button>
      <Dialog open={buka} onOpenChange={(o) => !sibuk && setBuka(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{`Samakan qty · ${p.agen}`}</DialogTitle>
            <DialogDescription>Qty pesanan diubah mengikuti realisasi muat.</DialogDescription>
          </DialogHeader>
          {buka && <FormSamakan p={p} sibuk={sibuk} tulis={tulis} samakan={samakan} onSelesai={() => setBuka(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
