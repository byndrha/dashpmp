"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { CollapsibleCard } from "@/components/dashboard/collapsible-card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import type { simpanAuditStokAktualAction } from "@/app/mkesindo/(dashboard)/operasional/actions";
import type { AuditStokShiftRow } from "@/lib/queries/operasional-audit-stok";
import { getShiftLabel, type ShiftNumber } from "@/lib/report-shift";
import { angka, warnaSelisih } from "@/components/operasional/format";

type SimpanAction = typeof simpanAuditStokAktualAction;

function FormAudit({ tanggalUsaha, shift, simpan }: { tanggalUsaha: string; shift: ShiftNumber; simpan: SimpanAction }) {
  const [buka, setBuka] = useState(false);
  const [pending, startTransition] = useTransition();

  function kirim(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    startTransition(async () => {
      const hasil = await simpan({
        tanggalUsaha,
        shift,
        stokAktual10KG: Number(form.get("aktual10")),
        stokAktual5KG: Number(form.get("aktual5")),
        catatan: String(form.get("catatan") ?? ""),
      });
      if (!hasil.success) {
        toast.error(hasil.error);
        return;
      }
      toast.success("Stok aktual tersimpan.");
      setBuka(false);
    });
  }

  return (
    <Dialog open={buka} onOpenChange={setBuka}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>Input Stok Aktual</DialogTrigger>
      <DialogContent>
        <DialogTitle>
          Stok Aktual {getShiftLabel(shift, "work")} · {tanggalUsaha}
        </DialogTitle>
        <form onSubmit={kirim} className="flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">
            Stok formula diambil dari isi pallet saat disimpan. Hasil audit yang sudah disimpan tidak bisa diubah.
          </p>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`aktual10-${shift}`}>Stok aktual 10KG (kantong)</Label>
            <Input id={`aktual10-${shift}`} name="aktual10" type="number" inputMode="decimal" min={0} step="0.01" required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`aktual5-${shift}`}>Stok aktual 5KG (kantong)</Label>
            <Input id={`aktual5-${shift}`} name="aktual5" type="number" inputMode="decimal" min={0} step="0.01" required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`catatan-${shift}`}>Catatan (opsional)</Label>
            <Textarea id={`catatan-${shift}`} name="catatan" maxLength={500} />
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? "Menyimpan..." : "Simpan"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PanelAuditStok({
  tanggalUsaha,
  rows,
  shiftBisaDiaudit,
  namaPetugas,
  simpan,
}: {
  tanggalUsaha: string;
  rows: AuditStokShiftRow[];
  shiftBisaDiaudit: ShiftNumber[];
  namaPetugas: Record<number, string>;
  simpan: SimpanAction;
}) {
  return (
    <CollapsibleCard title="Audit Stok per Shift" description="Selisih = stok aktual − stok formula. 5KG dalam kantong 5KG. Input hanya untuk shift berjalan dan sebelumnya.">
      <Table className="tabular-nums">
        <TableHeader>
          <TableRow>
            <TableHead>Shift</TableHead>
            <TableHead className="text-right">Formula 10KG</TableHead>
            <TableHead className="text-right">Aktual 10KG</TableHead>
            <TableHead className="text-right">Selisih 10KG</TableHead>
            <TableHead className="text-right">Formula 5KG</TableHead>
            <TableHead className="text-right">Aktual 5KG</TableHead>
            <TableHead className="text-right">Selisih 5KG</TableHead>
            <TableHead>Petugas</TableHead>
            <TableHead>Catatan</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const belumDiisi = r.stokAktual10KG === null && r.stokAktual5KG === null;
            return (
              <TableRow key={r.shift}>
                <TableCell>{getShiftLabel(r.shift, "work")}</TableCell>
                <TableCell className="text-right">{angka(r.stokFormula10KG)}</TableCell>
                <TableCell className="text-right">{angka(r.stokAktual10KG)}</TableCell>
                <TableCell className={`text-right font-medium ${warnaSelisih(r.selisih10KG)}`}>{angka(r.selisih10KG)}</TableCell>
                <TableCell className="text-right">{angka(r.stokFormula5KG)}</TableCell>
                <TableCell className="text-right">{angka(r.stokAktual5KG)}</TableCell>
                <TableCell className={`text-right font-medium ${warnaSelisih(r.selisih5KG)}`}>{angka(r.selisih5KG)}</TableCell>
                <TableCell>
                  {belumDiisi && shiftBisaDiaudit.includes(r.shift) ? (
                    <FormAudit tanggalUsaha={tanggalUsaha} shift={r.shift} simpan={simpan} />
                  ) : r.akunId === null ? (
                    "-"
                  ) : (
                    (namaPetugas[r.akunId] ?? `Akun #${r.akunId}`)
                  )}
                </TableCell>
                <TableCell className="max-w-64 whitespace-normal">{r.catatan ?? "-"}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </CollapsibleCard>
  );
}
