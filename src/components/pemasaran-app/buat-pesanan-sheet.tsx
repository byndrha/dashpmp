"use client";

// Sheet "Buat Pesanan" Aplikasi Marketing — SO langsung terbit untuk mitra
// yang sedang dibuka di detail mitra (spec 2026-11-30 bagian A). Bonus
// otomatis dari aturan bonus mitra (tidak bisa diubah di sini) dan tanpa
// pilihan armada: pesanan masuk kolom "Belum Dijadwalkan" di Pemesanan untuk
// dijadwalkan OO. Harga mengikuti PriceLevel mitra, hanya ditampilkan sebagai
// info.
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TimeInput } from "@/components/ui/time-input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatRupiah } from "@/lib/format";
import { hitungBonus, type AturanBonus } from "@/lib/bonus-otomatis";
import { getBusinessDateISO, getWibTimeHHmm, resolveBusinessDateTimeWib, shiftDateISO } from "@/lib/business-date";
import type { KantongVariant } from "@/lib/queries/sales-order";
import {
  buatPesananMarketingAction,
  getAturanBonusMitraAction,
  getHargaPesananMitraAction,
} from "@/app/mkesindo/pemasaran-app/actions";

const VARIAN: { key: KantongVariant; label: string }[] = [
  { key: "10kg", label: "10 KG" },
  { key: "5kg", label: "5 KG" },
];

type Harga = Record<KantongVariant, number | null>;

export function BuatPesananSheet({
  open,
  onOpenChange,
  mitra,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mitra: { BusinessPartnerID: string; Name: string };
}) {
  const [variant, setVariant] = useState<KantongVariant>("10kg");
  const [qty, setQty] = useState("");
  const [tanggal, setTanggal] = useState(() => getBusinessDateISO());
  const [jam, setJam] = useState(() => getWibTimeHHmm());
  // Jam WIB saat sheet dibuka — acuan "jam sudah lewat" (render tetap murni).
  const [jamBuka, setJamBuka] = useState(() => getWibTimeHHmm());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Harga per mitra; `untuk` menandai mitra mana yang datanya sudah termuat.
  const [harga, setHarga] = useState<{ untuk: string; data: Harga | null; gagal: boolean }>({ untuk: "", data: null, gagal: false });
  const memuatHarga = harga.untuk !== mitra.BusinessPartnerID;

  useEffect(() => {
    if (!open || harga.untuk === mitra.BusinessPartnerID) return;
    let batal = false;
    getHargaPesananMitraAction(mitra.BusinessPartnerID).then((res) => {
      if (!batal) setHarga({ untuk: mitra.BusinessPartnerID, data: res.success ? res.data : null, gagal: !res.success });
    });
    return () => {
      batal = true;
    };
  }, [open, mitra.BusinessPartnerID, harga.untuk]);

  // Aturan bonus per mitra, pola sama dengan harga.
  const [bonus, setBonus] = useState<{ untuk: string; aturan: AturanBonus | null; gagal: boolean }>({ untuk: "", aturan: null, gagal: false });
  const memuatBonus = bonus.untuk !== mitra.BusinessPartnerID;

  useEffect(() => {
    if (!open || bonus.untuk === mitra.BusinessPartnerID) return;
    let batal = false;
    getAturanBonusMitraAction(mitra.BusinessPartnerID).then((res) => {
      if (!batal) setBonus({ untuk: mitra.BusinessPartnerID, aturan: res.success ? res.data : null, gagal: !res.success });
    });
    return () => {
      batal = true;
    };
  }, [open, mitra.BusinessPartnerID, bonus.untuk]);

  // Bawaan tiap kali dibuka (induk membuka lewat prop `open`, bukan lewat
  // handleOpenChange): tanggal operasional & jam WIB sekarang. Disesuaikan
  // saat render (pola "state dari prop sebelumnya"), bukan setState di effect.
  const [bukaSebelumnya, setBukaSebelumnya] = useState(open);
  if (open !== bukaSebelumnya) {
    setBukaSebelumnya(open);
    if (open) {
      setTanggal(getBusinessDateISO());
      const sekarang = getWibTimeHHmm();
      setJam(sekarang);
      setJamBuka(sekarang);
      setError(null);
      // Aturan bisa berubah sejak terakhir dibuka — server menolak bonus basi.
      setBonus({ untuk: "", aturan: null, gagal: false });
    }
  }

  function handleOpenChange(next: boolean) {
    if (!next) {
      setQty("");
      setError(null);
    }
    onOpenChange(next);
  }

  const hariIni = getBusinessDateISO();
  const qtyAngka = Number(qty);
  const qtyValid = qty !== "" && Number.isInteger(qtyAngka) && qtyAngka > 0;
  const hargaSatuan = harga.data?.[variant] ?? null;
  const bonusQty = qtyValid ? hitungBonus(qtyAngka, bonus.aturan) : 0;
  const tanggalLewat = !!tanggal && tanggal < hariIni;
  // Jam yang sudah lewat pada tanggal hari ini (toleransi 15 menit) — hanya
  // peringatan: pesanan "kirim sekarang/secepatnya" sah, tapi salah pilih jam
  // (mis. 08.00 padahal maksudnya 18.00) perlu disadari sebelum dikirim.
  const jamLewat =
    !tanggalLewat &&
    tanggal === hariIni &&
    /^\d{2}:\d{2}$/.test(jam) &&
    resolveBusinessDateTimeWib(tanggal, jam).getTime() < resolveBusinessDateTimeWib(hariIni, jamBuka).getTime() - 15 * 60 * 1000;
  // Tanpa aturan yang termuat, bonus 0 belum tentu benar — tahan kirim.
  const bisaKirim = qtyValid && !memuatBonus && !bonus.gagal && !!tanggal && !tanggalLewat && /^\d{2}:\d{2}$/.test(jam) && !pending;

  function kirim() {
    if (!bisaKirim) return;
    setError(null);
    startTransition(async () => {
      const res = await buatPesananMarketingAction({
        businessPartnerId: mitra.BusinessPartnerID,
        variant,
        qtyKantong: qtyAngka,
        bonusQty,
        tanggalKirim: tanggal,
        jamKirim: jam,
      });
      if (!res.success) {
        setError(res.error);
        return;
      }
      toast.success("Pesanan dibuat — menunggu dijadwalkan OO. Lihat di tab Pemasaran › Pesanan saya.");
      handleOpenChange(false);
    });
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent side="bottom" className="max-h-[90dvh] gap-0 overflow-y-auto rounded-t-2xl">
        <SheetHeader className="border-b pr-12">
          <SheetTitle>Buat Pesanan</SheetTitle>
          <SheetDescription>{mitra.Name}</SheetDescription>
        </SheetHeader>

        <div className="flex flex-col gap-4 p-4">
          <div className="flex flex-col gap-1.5">
            <Label>Varian kantong</Label>
            <div className="grid grid-cols-2 gap-2">
              {VARIAN.map((v) => (
                <Button
                  key={v.key}
                  type="button"
                  variant={variant === v.key ? "default" : "outline"}
                  onClick={() => setVariant(v.key)}
                  aria-pressed={variant === v.key}
                >
                  {v.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pesanan-qty">Jumlah (kantong)</Label>
            <Input
              id="pesanan-qty"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              placeholder="0"
            />
            <p className="text-xs text-muted-foreground">
              {memuatHarga ? (
                "Memuat harga…"
              ) : hargaSatuan != null ? (
                <>
                  Harga {formatRupiah(hargaSatuan)}/kantong
                  {qtyValid && <> · Total {formatRupiah(hargaSatuan * qtyAngka)}</>}
                </>
              ) : harga.gagal ? (
                "Harga tidak dapat dimuat."
              ) : (
                "Harga varian ini untuk mitra belum diatur — hubungi admin."
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {memuatBonus
                ? "Memuat aturan bonus…"
                : bonus.gagal
                  ? "Aturan bonus tidak dapat dimuat — tutup lalu buka lagi."
                  : bonus.aturan
                    ? `Bonus: ${bonusQty} kantong`
                    : "Tidak ada aturan bonus"}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="pesanan-tanggal">Tanggal operasional</Label>
              <Input
                id="pesanan-tanggal"
                type="date"
                min={hariIni}
                max={shiftDateISO(hariIni, 30)}
                value={tanggal}
                onChange={(e) => setTanggal(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="pesanan-jam">Jam kirim</Label>
              <TimeInput id="pesanan-jam" value={jam} onChange={setJam} />
            </div>
            <p className="col-span-2 text-xs text-muted-foreground">
              Jam 14.00 ke atas = sore/malam hari sebelumnya (tutup hari 14.00 WIB).
            </p>
            {jamLewat && (
              <p className="col-span-2 rounded-md bg-warning/10 px-3 py-2 text-xs text-warning">
                Jam {jam.replace(":", ".")} hari ini sudah lewat. Pesanan tetap bisa dikirim (dianggap secepatnya) — pastikan
                jamnya benar, jam 14.00 ke atas = sore/malam.
              </p>
            )}
            {tanggalLewat && (
              <p className="col-span-2 rounded-md bg-warning/10 px-3 py-2 text-xs text-warning">
                Tanggal operasional sudah lewat — pilih hari ini atau sesudahnya.
              </p>
            )}
          </div>

          <p className="text-xs text-muted-foreground">
            Pesanan langsung terbit dan masuk daftar &quot;Belum Dijadwalkan&quot; untuk dijadwalkan OO.
          </p>

          {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
        </div>

        <SheetFooter className="border-t">
          <Button type="button" onClick={kirim} disabled={!bisaKirim} className="w-full gap-1.5">
            {pending && <Loader2 className="size-4 animate-spin" />}
            Buat Pesanan
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
