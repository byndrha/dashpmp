"use client";

import { useEffect, useRef, useState, useTransition } from "react";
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
import type { ArmadaRow } from "@/lib/queries/armada";
import type { DriverOption } from "@/lib/queries/delivery";
import {
  getCurrentAssignmentAction,
  reschedulePemesananAction,
  getEditableSalesOrderQtyAction,
  updateSalesOrderQtyAction,
  updateSalesOrderBonusQtyAction,
  getArmadaKetersediaanAction,
} from "@/app/mkesindo/(dashboard)/pemesanan/actions";
import { checkArmadaConflictAction } from "@/app/mkesindo/(dashboard)/delivery/actions";
import { ArmadaConflictDialog } from "@/components/dashboard/armada-conflict-dialog";
import type { ArmadaConflictInfo, ArmadaKetersediaan } from "@/lib/queries/pengiriman-jadwal";
import { ArmadaPilihan } from "@/components/dashboard/armada-pilihan";
import { formatKemasanQty } from "@/lib/format";

const UNSET = "__unset__";

export interface UbahPemesananTarget {
  salesOrderId: string;
  customerName: string;
  wilayah: string;
  qty: number;
  // Raw (un-halved) per-kemasan bag counts — see formatKemasanQty in
  // lib/format.ts.
  qty10KG: number;
  qty5KG: number;
}

// Controlled by the caller (target === null means closed), same pattern as
// RouteValidationDialog — two different pages (Papan Pengiriman's stop
// list, the Pemesanan list) both need to open this, so it can't own its
// own trigger the way PemesananFormDialog does.
export function UbahPemesananDialog({
  target,
  onOpenChange,
  armadaList,
  drivers,
}: {
  target: UbahPemesananTarget | null;
  onOpenChange: (open: boolean) => void;
  armadaList: ArmadaRow[];
  drivers: DriverOption[];
}) {
  const [date, setDate] = useState("");
  const [time, setTime] = useState("08:00");
  const [armadaId, setArmadaId] = useState<string>(UNSET);
  const [salesmanId, setSalesmanId] = useState<string>(UNSET);
  const [qty10KG, setQty10KG] = useState("");
  const [qty5KG, setQty5KG] = useState("");
  const [bonus10KG, setBonus10KG] = useState("");
  const [bonus5KG, setBonus5KG] = useState("");
  const [initialQty10KG, setInitialQty10KG] = useState<number | null>(null);
  const [initialQty5KG, setInitialQty5KG] = useState<number | null>(null);
  const [initialBonus10KG, setInitialBonus10KG] = useState<number | null>(null);
  const [initialBonus5KG, setInitialBonus5KG] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ info: ArmadaConflictInfo; deliveryDateTime: Date } | null>(null);
  const [pending, startTransition] = useTransition();
  // UbahPemesananDialog is a single persistent instance whose `target` is
  // swapped by the caller (Papan Pengiriman's stop list, the Pemesanan
  // list) rather than remounted per SO — so this ref tracks which SO it is
  // CURRENTLY showing, resynced on every render straight from the `target`
  // prop rather than from an open/close event, since a dialog opened
  // externally never fires this component's own onOpenChange. handleSubmit
  // makes up to four sequential awaited calls (qty updates, conflict check,
  // reschedule), so it's checked after EACH one — the dialog could move on
  // to a different SO between any two of them, and a stale response must
  // not paint its error (or close the dialog on stale success) over
  // whichever SO is now open.
  const targetIdRef = useRef<string | null>(target?.salesOrderId ?? null);
  targetIdRef.current = target?.salesOrderId ?? null;

  useEffect(() => {
    if (!target) return;
    // Kicks off a fetch for the newly-opened target — not derivable from
    // render, so the loading/error reset has to happen here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setError(null);
    setConflict(null);
    Promise.all([getCurrentAssignmentAction(target.salesOrderId), getEditableSalesOrderQtyAction(target.salesOrderId)])
      .then(([assignment, editableQty]) => {
        if (assignment) {
          const d = new Date(assignment.jamJadwal);
          setDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
          setTime(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
          setArmadaId(String(assignment.armadaId));
          setSalesmanId(assignment.salesmanId ?? UNSET);
        } else if (editableQty.dueDate) {
          const d = new Date(editableQty.dueDate);
          setDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
          setTime(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
          setArmadaId(UNSET);
          setSalesmanId(UNSET);
        } else {
          setDate("");
          setTime("08:00");
          setArmadaId(UNSET);
          setSalesmanId(UNSET);
        }
        setQty10KG(editableQty.qty10KG != null ? String(editableQty.qty10KG) : "");
        setQty5KG(editableQty.qty5KG != null ? String(editableQty.qty5KG) : "");
        setBonus10KG(editableQty.bonus10KG != null ? String(editableQty.bonus10KG) : "0");
        setBonus5KG(editableQty.bonus5KG != null ? String(editableQty.bonus5KG) : "0");
        setInitialQty10KG(editableQty.qty10KG);
        setInitialQty5KG(editableQty.qty5KG);
        setInitialBonus10KG(editableQty.bonus10KG ?? 0);
        setInitialBonus5KG(editableQty.bonus5KG ?? 0);
      })
      .finally(() => setLoading(false));
  }, [target]);

  // Ketersediaan armada (sama dengan Buat Pemesanan): status sekarang + isi
  // batch di jam yang dipilih, TANPA pesanan ini sendiri (ia sudah ada di
  // batch lamanya). Qty kandidat = total kantong pesanan ini setelah diubah
  // (bonus tetap), 5 KG dihitung setengah — konvensi JADWAL_KANTONG_EXPR.
  const total10 = (Number(qty10KG) || 0) + (Number(bonus10KG) || 0);
  const total5 = (Number(qty5KG) || 0) + (Number(bonus5KG) || 0);
  const qtyKandidat = total10 + total5 / 2;
  const kunciKetersediaan = `${target?.salesOrderId}|${date}|${time}|${qtyKandidat}`;
  const [ketersediaan, setKetersediaan] = useState<{ kunci: string; data: Map<number, ArmadaKetersediaan> }>({
    kunci: "",
    data: new Map(),
  });
  const memuatKetersediaan = ketersediaan.kunci !== kunciKetersediaan;

  useEffect(() => {
    if (!target || loading || !/^\d{2}:\d{2}$/.test(time)) return;
    let batal = false;
    const t = setTimeout(() => {
      // Tanpa tanggal (SO belum dijadwalkan): tetap ambil status armada
      // SEKARANG; sisa per batch tidak ditampilkan (tanpaWaktu).
      const jamJadwal = date ? new Date(`${date}T${time}:00`) : new Date();
      getArmadaKetersediaanAction(jamJadwal.toISOString(), qtyKandidat, target.salesOrderId)
        .then((rows) => {
          if (!batal) setKetersediaan({ kunci: kunciKetersediaan, data: new Map(rows.map((r) => [r.armadaId, r])) });
        })
        .catch(() => {
          if (!batal) setKetersediaan({ kunci: kunciKetersediaan, data: new Map() });
        });
    }, 400);
    return () => {
      batal = true;
      clearTimeout(t);
    };
  }, [target, loading, date, time, qtyKandidat, kunciKetersediaan]);

  const canSubmit =
    !!target &&
    !!date &&
    armadaId !== UNSET &&
    (initialQty10KG == null || (qty10KG !== "" && Number(qty10KG) > 0)) &&
    (initialQty5KG == null || (qty5KG !== "" && Number(qty5KG) > 0));

  async function applyQtyChanges(targetId: string): Promise<boolean> {
    if (initialQty10KG != null && Number(qty10KG) !== initialQty10KG) {
      const result = await updateSalesOrderQtyAction(targetId, "10kg", Number(qty10KG));
      if (targetIdRef.current !== targetId) return false;
      if (!result.success) {
        setError(result.error);
        return false;
      }
    }
    if (initialQty5KG != null && Number(qty5KG) !== initialQty5KG) {
      const result = await updateSalesOrderQtyAction(targetId, "5kg", Number(qty5KG));
      if (targetIdRef.current !== targetId) return false;
      if (!result.success) {
        setError(result.error);
        return false;
      }
    }
    if (initialBonus10KG != null && Number(bonus10KG) !== initialBonus10KG) {
      const result = await updateSalesOrderBonusQtyAction(targetId, "10kg", Number(bonus10KG));
      if (targetIdRef.current !== targetId) return false;
      if (!result.success) {
        setError(result.error);
        return false;
      }
    }
    if (initialBonus5KG != null && Number(bonus5KG) !== initialBonus5KG) {
      const result = await updateSalesOrderBonusQtyAction(targetId, "5kg", Number(bonus5KG));
      if (targetIdRef.current !== targetId) return false;
      if (!result.success) {
        setError(result.error);
        return false;
      }
    }
    return true;
  }

  function doReschedule(targetId: string, deliveryDateTime: Date) {
    startTransition(async () => {
      const result = await reschedulePemesananAction({
        salesOrderId: targetId,
        armadaId: Number(armadaId),
        deliveryDateTime,
        salesmanId: salesmanId === UNSET ? null : salesmanId,
      });
      if (targetIdRef.current !== targetId) return;
      if (!result.success) {
        setError(result.error);
        return;
      }
      onOpenChange(false);
    });
  }

  function handleSubmit() {
    if (!target || !canSubmit) return;
    const targetId = target.salesOrderId;
    setError(null);
    startTransition(async () => {
      const qtyOk = await applyQtyChanges(targetId);
      if (!qtyOk || targetIdRef.current !== targetId) return;

      const candidateQty = total10 + total5 / 2;
      const deliveryDateTime = new Date(`${date}T${time}:00`);
      const check = await checkArmadaConflictAction(Number(armadaId), deliveryDateTime, candidateQty, null);
      if (targetIdRef.current !== targetId) return;
      if (check) {
        setConflict({ info: check, deliveryDateTime });
        return;
      }
      doReschedule(targetId, deliveryDateTime);
    });
  }

  return (
    <>
      <Dialog open={target != null} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Ubah Pemesanan</DialogTitle>
            <DialogDescription>
              Ganti armada, waktu, atau driver untuk pesanan ini saja — tidak memengaruhi SO lain pada keberangkatan
              yang sama.
            </DialogDescription>
          </DialogHeader>

          {target && (
            <div className="flex flex-col gap-3">
              <div className="rounded-lg border bg-muted/30 p-3 text-xs">
                <p className="font-medium">{target.customerName}</p>
                <p className="text-muted-foreground">
                  {target.wilayah} &middot; {formatKemasanQty(target.qty10KG, target.qty5KG)}
                </p>
              </div>

              {loading ? (
                <p className="py-4 text-center text-sm text-muted-foreground">Memuat...</p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="ubah-tanggal" className="sr-only">
                        Tanggal Kirim
                      </Label>
                      <Input id="ubah-tanggal" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="ubah-jam" className="sr-only">
                        Jam
                      </Label>
                      <Input id="ubah-jam" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
                    </div>
                  </div>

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
                        tanpaWaktu={!date}
                        jamKirim={date ? new Date(`${date}T${time}:00`) : null}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label className="sr-only">Driver</Label>
                      <Select value={salesmanId} onValueChange={(v) => setSalesmanId(v ?? UNSET)}>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="Belum ditentukan">
                            {(v: string) =>
                              v === UNSET
                                ? "Belum ditentukan"
                                : (drivers.find((d) => d.SalesmanID === v)?.Name ?? "Belum ditentukan")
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

                  {(initialQty10KG != null || initialQty5KG != null) && (
                    <div className="flex flex-col gap-2">
                      <div className="grid grid-cols-2 gap-2">
                        {initialQty10KG != null && (
                          <div className="flex flex-col gap-1.5">
                            <Label htmlFor="ubah-qty10" className="text-xs text-muted-foreground">
                              Qty 10 KG (terjual)
                            </Label>
                            <Input
                              id="ubah-qty10"
                              type="number"
                              inputMode="numeric"
                              min={1}
                              value={qty10KG}
                              onChange={(e) => setQty10KG(e.target.value)}
                            />
                          </div>
                        )}
                        {initialQty5KG != null && (
                          <div className="flex flex-col gap-1.5">
                            <Label htmlFor="ubah-qty5" className="text-xs text-muted-foreground">
                              Qty 5 KG (terjual)
                            </Label>
                            <Input
                              id="ubah-qty5"
                              type="number"
                              inputMode="numeric"
                              min={1}
                              value={qty5KG}
                              onChange={(e) => setQty5KG(e.target.value)}
                            />
                          </div>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {initialQty10KG != null && (
                          <div className="flex flex-col gap-1.5">
                            <Label htmlFor="ubah-bonus10" className="text-xs text-muted-foreground">
                              Bonus 10 KG
                            </Label>
                            <Input
                              id="ubah-bonus10"
                              type="number"
                              inputMode="numeric"
                              min={0}
                              value={bonus10KG}
                              onChange={(e) => setBonus10KG(e.target.value)}
                            />
                          </div>
                        )}
                        {initialQty5KG != null && (
                          <div className="flex flex-col gap-1.5">
                            <Label htmlFor="ubah-bonus5" className="text-xs text-muted-foreground">
                              Bonus 5 KG
                            </Label>
                            <Input
                              id="ubah-bonus5"
                              type="number"
                              inputMode="numeric"
                              min={0}
                              value={bonus5KG}
                              onChange={(e) => setBonus5KG(e.target.value)}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {error && <p className="text-xs text-destructive">{error}</p>}
                </>
              )}
            </div>
          )}

          <DialogFooter>
            <Button disabled={!canSubmit || pending || loading} onClick={handleSubmit}>
              {pending ? "Menyimpan..." : "Simpan Perubahan"}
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
            if (!target) return;
            const targetId = target.salesOrderId;
            const { deliveryDateTime } = conflict;
            setConflict(null);
            doReschedule(targetId, deliveryDateTime);
          }}
        />
      )}
    </>
  );
}
