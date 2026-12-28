"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { CircleHelp, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { getWibTimeHHmm, resolveBusinessDateTime } from "@/lib/business-date";
import { MitraSelect } from "@/components/dashboard/mitra-select";
import { ArmadaConflictDialog } from "@/components/dashboard/armada-conflict-dialog";
import { formatRupiah, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { MitraRow, PriceLevelOption } from "@/lib/queries/mitra";
import type { ArmadaRow } from "@/lib/queries/armada";
import type { DriverOption } from "@/lib/queries/delivery";
import type { KantongVariant } from "@/lib/queries/sales-order";
import type { ArmadaConflictInfo, ArmadaKetersediaan } from "@/lib/queries/pengiriman-jadwal";
import { ArmadaPilihan } from "@/components/dashboard/armada-pilihan";
import type { MitraPiutangSummary } from "@/lib/queries/mitra-piutang";
import { hitungBonus, type AturanBonus } from "@/lib/bonus-otomatis";
import {
  createPemesananAction,
  createTakeAwayPemesananAction,
  getMitraPiutangSummaryAction,
  getArmadaKetersediaanAction,
  getAturanBonusMitraOoAction,
} from "@/app/mkesindo/(dashboard)/pemesanan/actions";
import { checkArmadaConflictAction } from "@/app/mkesindo/(dashboard)/delivery/actions";

// Sentinel for "not chosen yet" — Select items can't use an empty string as
// a value (established convention, see the "all" sentinel in
// mitra-list.tsx's filter Selects / delivery-assignment-panel.tsx's UNSET).
const UNSET = "__unset__";

export function PemesananFormDialog({
  mitraList,
  armadaList,
  drivers,
  priceLevels10kg,
  priceLevels5kg,
  todayISO,
}: {
  mitraList: MitraRow[];
  armadaList: ArmadaRow[];
  drivers: DriverOption[];
  priceLevels10kg: PriceLevelOption[];
  priceLevels5kg: PriceLevelOption[];
  todayISO: string;
}) {
  const [open, setOpen] = useState(false);
  const [businessPartnerId, setBusinessPartnerId] = useState("");
  const [variant, setVariant] = useState<KantongVariant>("10kg");
  const [qty, setQty] = useState("");
  // null = ikut saran dari aturan bonus; string = diubah manual oleh OO.
  const [bonusManual, setBonusManual] = useState<string | null>(null);
  // Aturan bonus mitra terpilih; `untuk` menandai milik mitra mana, sehingga
  // aturan mitra sebelumnya tidak terpakai selagi yang baru masih dimuat.
  const [bonus, setBonus] = useState<{ untuk: string; aturan: AturanBonus | null; gagal: boolean }>({
    untuk: "",
    aturan: null,
    gagal: false,
  });
  const memuatBonus = !!businessPartnerId && bonus.untuk !== businessPartnerId;
  const aturanBonus = bonus.untuk === businessPartnerId ? bonus.aturan : null;
  const saranBonus = Number.isInteger(Number(qty)) ? hitungBonus(Number(qty), aturanBonus) : 0;
  const bonusQty = bonusManual ?? (saranBonus > 0 ? String(saranBonus) : "");
  // Defaults to "now" (today's business date + current WIB time) purely as
  // a convenience — explicit request, still fully editable. todayISO
  // already follows the same 14:00 WIB cutoff every other "today" in this
  // app does (getBusinessDateISO), so a pemesanan created right after the
  // cutoff correctly defaults to tomorrow's date, not literally today.
  const [date, setDate] = useState(todayISO);
  const [time, setTime] = useState(() => getWibTimeHHmm());
  const [armadaId, setArmadaId] = useState<string>(UNSET);
  const [salesmanId, setSalesmanId] = useState<string>(UNSET);
  const [isTakeAway, setIsTakeAway] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ info: ArmadaConflictInfo; deliveryDateTime: Date; jamJadwal: Date } | null>(null);
  const [pending, startTransition] = useTransition();
  const [piutangSummary, setPiutangSummary] = useState<MitraPiutangSummary | null>(null);
  // Derived rather than a separate state slice keyed to businessPartnerId's
  // OWN identity — a stale summary from the previously selected mitra never
  // gets treated as "ready" for the newly selected one just because a
  // network response hasn't landed yet.
  const piutangLoading = !!businessPartnerId && piutangSummary?.BusinessPartnerID !== businessPartnerId;

  // Ketersediaan armada (status sekarang + sisa kapasitas batch di jam yang
  // dipilih) untuk dropdown armada. Diambil ulang dengan jeda singkat setiap
  // tanggal/jam/qty berubah; kunciKetersediaan menandai respons mana yang
  // cocok dengan isian saat ini, jadi "memuat" diturunkan, bukan state terpisah.
  const qtyKandidat = (Number(qty) || 0) + (Number(bonusQty) || 0);
  const kunciKetersediaan = `${date}|${time}|${qtyKandidat}`;
  const [ketersediaan, setKetersediaan] = useState<{ kunci: string; data: Map<number, ArmadaKetersediaan> }>({
    kunci: "",
    data: new Map(),
  });
  const memuatKetersediaan = ketersediaan.kunci !== kunciKetersediaan;

  useEffect(() => {
    if (!open || isTakeAway || !date || !/^\d{2}:\d{2}$/.test(time)) return;
    let batal = false;
    const t = setTimeout(() => {
      const jamJadwal = resolveBusinessDateTime(date, time);
      getArmadaKetersediaanAction(jamJadwal.toISOString(), qtyKandidat)
        .then((rows) => {
          if (!batal) setKetersediaan({ kunci: kunciKetersediaan, data: new Map(rows.map((r) => [r.armadaId, r])) });
        })
        .catch(() => {
          // Info pelengkap: bila gagal, dropdown tetap bisa dipakai tanpa data kapasitas.
          if (!batal) setKetersediaan({ kunci: kunciKetersediaan, data: new Map() });
        });
    }, 400);
    return () => {
      batal = true;
      clearTimeout(t);
    };
  }, [open, isTakeAway, date, time, qtyKandidat, kunciKetersediaan]);

  // Fetched on-demand per selected mitra, mirroring SalesTodayPanel's
  // side-fetch pattern for a comparison figure — this dialog's mitra list
  // doesn't carry per-row piutang data, so it's a dedicated round-trip per
  // selection rather than something already in mitraList.
  useEffect(() => {
    if (!businessPartnerId) return;
    let cancelled = false;
    getMitraPiutangSummaryAction(businessPartnerId).then((result) => {
      if (!cancelled) setPiutangSummary(result);
    });
    return () => {
      cancelled = true;
    };
  }, [businessPartnerId]);

  useEffect(() => {
    if (!businessPartnerId) return;
    let batal = false;
    const simpan = (aturan: AturanBonus | null, gagal: boolean) => {
      if (!batal) setBonus({ untuk: businessPartnerId, aturan, gagal });
    };
    getAturanBonusMitraOoAction(businessPartnerId)
      .then((res) => simpan(res.success ? res.data : null, !res.success))
      .catch(() => simpan(null, true));
    return () => {
      batal = true;
    };
  }, [businessPartnerId]);

  const mitra = useMemo(
    () => mitraList.find((m) => m.BusinessPartnerID === businessPartnerId) ?? null,
    [mitraList, businessPartnerId]
  );
  const mitraOptions = useMemo(
    () =>
      mitraList.map((m) => ({
        BusinessPartnerID: m.BusinessPartnerID,
        Name: m.Name,
        Wilayah: m.Wilayah ?? "Tidak Diketahui",
      })),
    [mitraList]
  );
  const priceLevels = variant === "10kg" ? priceLevels10kg : priceLevels5kg;
  const price = mitra?.PriceLevel != null ? (priceLevels.find((p) => p.Level === mitra.PriceLevel)?.Price ?? null) : null;
  const qtyNumber = Number(qty);
  const bonusQtyNumber = bonusQty ? Number(bonusQty) : 0;
  const total = price != null && qtyNumber > 0 ? price * qtyNumber : 0;
  const canSubmit =
    !!mitra &&
    mitra.PriceLevel != null &&
    price != null &&
    qtyNumber >= 0 &&
    bonusQtyNumber >= 0 &&
    // Qty may be 0 (a pure-bonus/freebie order), but the order can't be
    // entirely empty — at least one of the two must be non-zero.
    (qtyNumber > 0 || bonusQtyNumber > 0) &&
    // Selagi aturan dimuat, bonus otomatis belum tentu benar — tahan kirim.
    // Gagal muat tidak menahan: OO tetap bisa mengisi bonus manual.
    (!memuatBonus || bonusManual !== null) &&
    !!date &&
    (isTakeAway || armadaId !== UNSET);

  function resetForm() {
    setBusinessPartnerId("");
    setVariant("10kg");
    setQty("");
    setBonusManual(null);
    // Aturan bisa berubah sejak terakhir dibuka.
    setBonus({ untuk: "", aturan: null, gagal: false });
    setDate(todayISO);
    setTime(getWibTimeHHmm());
    setArmadaId(UNSET);
    setSalesmanId(UNSET);
    setIsTakeAway(false);
    setError(null);
    setConflict(null);
    setPiutangSummary(null);
  }

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) resetForm();
  }

  function doCreatePemesanan(deliveryDateTime: Date, jamJadwal: Date) {
    if (!mitra) return;
    startTransition(async () => {
      const result = await createPemesananAction({
        businessPartnerId: mitra.BusinessPartnerID,
        variant,
        qtyKantong: qtyNumber,
        bonusQty: bonusQtyNumber,
        deliveryDateTime,
        jamJadwal,
        armadaId: Number(armadaId),
        salesmanId: salesmanId === UNSET ? null : salesmanId,
      });
      if (!result.success) {
        setError(result.error);
        return;
      }
      handleOpenChange(false);
    });
  }

  function handleSubmit() {
    if (!canSubmit || !mitra) return;
    setError(null);
    if (isTakeAway) {
      startTransition(async () => {
        const result = await createTakeAwayPemesananAction({
          businessPartnerId: mitra.BusinessPartnerID,
          variant,
          qtyKantong: qtyNumber,
          bonusQty: bonusQtyNumber,
          // Label tanggal operasional + jam → instan sebenarnya (rollover 14.00).
          deliveryDateTime: resolveBusinessDateTime(date, time),
        });
        if (!result.success) {
          setError(result.error);
          return;
        }
        toast.success("Pesanan TakeAway dibuat — menunggu diproses produksi.");
        handleOpenChange(false);
      });
      return;
    }
    const candidateQty = qtyNumber + bonusQtyNumber;
    // `date` adalah LABEL tanggal operasional (rollover 14.00 WIB, default
    // todayISO), jadi jam ≥ 14.00 jatuh di hari kalender SEBELUMNYA
    // (resolveBusinessDateTime). DueDate SO = instan yang sama dengan
    // JamJadwal. Dulu DueDate memakai `${date}T${time}` mentah sehingga
    // pesanan jam ≥ 14.00 ber-DueDate satu hari operasional lebih lambat dari
    // pengiriman sebenarnya (diukur 2026-11-30: 695 stop dalam 30 hari; 65 dari
    // 67 truk berangkat di dekat JamJadwal, bukan DueDate) — memecah deteksi
    // ganda & daftar Belum Dijadwalkan. Sama dengan Aplikasi Marketing
    // (resolveBusinessDateTimeWib).
    const jamJadwal = resolveBusinessDateTime(date, time);
    const deliveryDateTime = jamJadwal;
    startTransition(async () => {
      const check = await checkArmadaConflictAction(Number(armadaId), jamJadwal, candidateQty, null);
      if (check) {
        setConflict({ info: check, deliveryDateTime, jamJadwal });
        return;
      }
      doCreatePemesanan(deliveryDateTime, jamJadwal);
    });
  }

  return (
    <>
      <Button className="h-9" onClick={() => setOpen(true)}>
        <Plus className="size-4" />
        Buat Pemesanan
      </Button>

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Buat Pemesanan</DialogTitle>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label className="sr-only">Mitra</Label>
              <MitraSelect
                options={mitraOptions}
                value={businessPartnerId}
                onChange={(id) => {
                  // Bonus manual milik mitra sebelumnya tidak ikut terbawa.
                  if (id !== businessPartnerId) setBonusManual(null);
                  setBusinessPartnerId(id);
                }}
              />
            </div>

            {mitra && (
              <div className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/30 p-3 text-xs">
                <div>
                  <p className="text-muted-foreground">Wilayah</p>
                  <p className="font-medium">{mitra.Wilayah ?? "Tidak Diketahui"}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Kecamatan</p>
                  <p className="font-medium">{mitra.Kecamatan ?? "-"}</p>
                </div>
                <div className="col-span-2">
                  <p className="text-muted-foreground">Alamat</p>
                  <p className="font-medium">{mitra.Alamat ?? "-"}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Termin Pembayaran</p>
                  <p className="font-medium">{mitra.TermOfPaymentName ?? "-"}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Price Level</p>
                  <p className="font-medium">{mitra.PriceLevel != null ? `Level ${mitra.PriceLevel}` : "Belum diatur"}</p>
                </div>
              </div>
            )}

            {mitra && (piutangLoading || piutangSummary) && (
              <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3 text-xs">
                <div className="flex items-center gap-1.5">
                  <p className="font-medium text-muted-foreground">Piutang Mitra</p>
                  <Tooltip>
                    <TooltipTrigger>
                      <CircleHelp className="size-3.5 text-muted-foreground" />
                    </TooltipTrigger>
                    <TooltipContent>
                      Rasio = total piutang berjalan dibagi omzet (SalesInvoice) 3 bulan terakhir mitra ini. Semakin
                      tinggi rasionya, semakin besar piutang dibanding omzet rutinnya.
                    </TooltipContent>
                  </Tooltip>
                </div>
                {piutangLoading || !piutangSummary ? (
                  <p className="text-muted-foreground">Memuat...</p>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <p className="text-muted-foreground">Outstanding</p>
                      <p
                        className={cn(
                          "font-medium",
                          piutangSummary.Outstanding > 0 ? "text-destructive" : "text-foreground"
                        )}
                      >
                        {formatRupiah(piutangSummary.Outstanding)}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Rasio vs Omzet</p>
                      <p
                        className={cn(
                          "font-medium",
                          piutangSummary.RasioPiutangOmzet == null
                            ? "text-foreground"
                            : piutangSummary.RasioPiutangOmzet > 1
                              ? "text-destructive"
                              : piutangSummary.RasioPiutangOmzet > 0.5
                                ? "text-warning"
                                : "text-foreground"
                        )}
                      >
                        {piutangSummary.RasioPiutangOmzet != null
                          ? `${(piutangSummary.RasioPiutangOmzet * 100).toFixed(0)}%`
                          : "-"}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Bayar Terakhir</p>
                      <p className="font-medium">
                        {piutangSummary.TerakhirBayarTanggal ? formatDate(piutangSummary.TerakhirBayarTanggal) : "-"}
                      </p>
                      {piutangSummary.TerakhirBayarNominal != null && (
                        <p className="text-muted-foreground">{formatRupiah(piutangSummary.TerakhirBayarNominal)}</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {mitra && mitra.PriceLevel == null && (
              <p className="text-xs text-destructive">
                Mitra ini belum punya Price Level — atur dulu di modul Mitra sebelum bisa dipesankan.
              </p>
            )}

            <div className="grid grid-cols-3 gap-2">
              <div className="flex flex-col gap-1.5">
                <Label className="sr-only">Varian Kantong</Label>
                <Select value={variant} onValueChange={(v) => setVariant((v as KantongVariant) ?? "10kg")}>
                  <SelectTrigger className="w-full">
                    <SelectValue>{(v: string) => (v === "5kg" ? "5 KG" : "10 KG")}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="10kg">10 KG</SelectItem>
                    <SelectItem value="5kg">5 KG</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="qty" className="sr-only">
                  Qty (kantong)
                </Label>
                <Input
                  id="qty"
                  type="number"
                  min="0"
                  step="1"
                  placeholder="Kantong"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bonusQty" className="sr-only">
                  Bonus
                </Label>
                <Input
                  id="bonusQty"
                  type="number"
                  min="0"
                  step="1"
                  placeholder="Bonus"
                  value={bonusQty}
                  onChange={(e) => setBonusManual(e.target.value)}
                />
              </div>
            </div>

            {mitra && (
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {memuatBonus ? (
                  "Memuat aturan bonus..."
                ) : bonus.gagal ? (
                  <span className="text-destructive">Gagal memuat aturan bonus — isi bonus manual.</span>
                ) : !aturanBonus ? (
                  "Tidak ada aturan bonus"
                ) : bonusManual !== null && bonusQtyNumber !== saranBonus ? (
                  <span className="text-warning">
                    Diubah dari saran {saranBonus} → {bonusQtyNumber}
                  </span>
                ) : (
                  `Bonus otomatis: ${saranBonus}`
                )}
              </p>
            )}

            {price != null && (
              <div className="flex items-center justify-between rounded-lg border p-3 text-sm">
                <span className="text-muted-foreground">
                  {formatRupiah(price)} / kantong
                  {bonusQtyNumber > 0 && <span className="ml-1 text-primary">+{bonusQtyNumber} bonus</span>}
                </span>
                <span className="font-semibold">Total {formatRupiah(total)}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tanggal" className="sr-only">
                  Tanggal Kirim
                </Label>
                <Input id="tanggal" type="date" min={todayISO} value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="jam" className="sr-only">
                  Jam
                </Label>
                <Input id="jam" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
              </div>
            </div>

            <label className="flex items-start gap-2 rounded-lg border p-3 text-sm">
              <input
                type="checkbox"
                checked={isTakeAway}
                onChange={(e) => setIsTakeAway(e.target.checked)}
                className="mt-0.5 size-4"
              />
              <span>
                <span className="font-medium">TakeAway (Ambil Sendiri)</span>
                <span className="block text-xs text-muted-foreground">
                   DO, SI, dan cetak SI diproses setelah Kepala Produksi menyelesaikan Muat.
                </span>
              </span>
            </label>

            {!isTakeAway && (
              <div className="flex flex-col gap-2">
                <div className="flex flex-col gap-1.5">
                  <Label className="sr-only">Armada</Label>
                  <ArmadaPilihan
                    armadaList={armadaList}
                    value={armadaId}
                    onChange={setArmadaId}
                    ketersediaan={ketersediaan.data}
                    memuat={memuatKetersediaan}
                    candidateQty={qtyKandidat}
                    kosong={UNSET}
                    jamKirim={date && /^\d{2}:\d{2}$/.test(time) ? resolveBusinessDateTime(date, time) : null}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label className="sr-only">Driver</Label>
                  <Select value={salesmanId} onValueChange={(v) => setSalesmanId(v ?? UNSET)}>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Belum ditentukan">
                        {(v: string) =>
                          v === UNSET ? "Belum ditentukan" : (drivers.find((d) => d.SalesmanID === v)?.Name ?? "Belum ditentukan")
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={UNSET}>Belum ditentukan</SelectItem>
                      {drivers.map((d) => (
                        <SelectItem key={d.SalesmanID} value={d.SalesmanID}>
                          {d.Name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>

          <DialogFooter>
            <Button disabled={!canSubmit || pending} onClick={handleSubmit}>
              {pending ? "Menyimpan..." : isTakeAway ? "Terbitkan TakeAway" : "Buat Pemesanan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {conflict && (
        <ArmadaConflictDialog
          conflict={conflict.info}
          izinkanMelebihiKapasitas
          onCancel={() => setConflict(null)}
          onConfirm={() => {
            const { deliveryDateTime, jamJadwal } = conflict;
            setConflict(null);
            doCreatePemesanan(deliveryDateTime, jamJadwal);
          }}
        />
      )}
    </>
  );
}
