// src/components/dashboard/cost-behavior-editor.tsx
"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Info, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { CostBehaviorRow } from "@/lib/queries/keuangan-detail-pmputra";
import type { ActionResult } from "@/lib/action-result";

const OPTIONS: { value: "FIXED" | "VARIABLE" | "MIXED" | "NONE"; label: string }[] = [
  { value: "NONE", label: "Belum ditandai" },
  { value: "FIXED", label: "Tetap (Fixed)" },
  { value: "VARIABLE", label: "Variabel" },
  { value: "MIXED", label: "Campuran (Mixed)" },
];

type SetCostBehavior = (
  chartOfAccountId: string,
  costBehavior: "FIXED" | "VARIABLE" | "MIXED" | null
) => Promise<ActionResult<void>>;

// Tombol di kepala panel Break-Even Point yang membuka Klasifikasi Biaya
// dalam popup. Angka BEP dihitung di server, jadi setelah ada perubahan
// halaman dimuat ulang saat popup ditutup.
export function CostBehaviorEditor({ rows, onSetCostBehavior }: { rows: CostBehaviorRow[]; onSetCostBehavior: SetCostBehavior }) {
  const router = useRouter();
  const [buka, setBuka] = useState(false);
  const [berubah, setBerubah] = useState(false);
  const [belum, setBelum] = useState(() => rows.filter((r) => !r.CostBehavior).length);
  return (
    <Dialog
      open={buka}
      onOpenChange={(o) => {
        setBuka(o);
        if (!o && berubah) {
          setBerubah(false);
          router.refresh();
        }
      }}
    >
      <Button variant="outline" size="sm" onClick={() => setBuka(true)}>
        <SlidersHorizontal className="size-3.5" />
        Klasifikasi Biaya
        {belum > 0 && (
          <span className="rounded-full bg-amber-500/15 px-1.5 text-[10px] font-semibold tabular-nums text-amber-700 dark:text-amber-400">
            {belum}
          </span>
        )}
      </Button>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Klasifikasi Biaya untuk BEP</DialogTitle>
          <DialogDescription className="flex items-start gap-1.5">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            Tandai setiap akun Beban Operasional sebagai Tetap/Variabel/Campuran. Akun yang belum ditandai tidak ikut
            dihitung di Break-Even Point.
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 overflow-y-auto px-1">
          <TabelKlasifikasi
            rows={rows}
            onSetCostBehavior={onSetCostBehavior}
            onBerubah={(daftar) => {
              setBerubah(true);
              setBelum(daftar.filter((r) => !r.CostBehavior).length);
            }}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TabelKlasifikasi({
  rows,
  onSetCostBehavior,
  onBerubah,
}: {
  rows: CostBehaviorRow[];
  onSetCostBehavior: SetCostBehavior;
  onBerubah: (rows: CostBehaviorRow[]) => void;
}) {
  const [localRows, setLocalRows] = useState(rows);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function handleChange(row: CostBehaviorRow, value: string) {
    const next = value === "NONE" ? null : (value as "FIXED" | "VARIABLE" | "MIXED");
    setError(null);
    setPendingId(row.ChartOfAccountID);
    startTransition(async () => {
      try {
        const result = await onSetCostBehavior(row.ChartOfAccountID, next);
        if (result.success) {
          const baru = localRows.map((r) => (r.ChartOfAccountID === row.ChartOfAccountID ? { ...r, CostBehavior: next } : r));
          setLocalRows(baru);
          onBerubah(baru);
        } else {
          setError(result.error);
        }
      } finally {
        setPendingId(null);
      }
    });
  }

  return (
    <>
      {error && <p className="mb-2 text-xs text-destructive">{error}</p>}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="h-8 px-2 text-xs">Akun</TableHead>
              <TableHead className="h-8 px-2 text-xs">Klasifikasi</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {localRows.map((r) => (
              <TableRow key={r.ChartOfAccountID}>
                <TableCell className="px-2 py-1.5">
                  <p className="text-xs font-medium leading-tight">{r.AccountName}</p>
                  <p className="font-data text-[10px] leading-tight text-muted-foreground">{r.AccountNo}</p>
                </TableCell>
                <TableCell className="px-2 py-1.5">
                  <Select
                    value={r.CostBehavior ?? "NONE"}
                    onValueChange={(v) => v && handleChange(r, v)}
                    disabled={pendingId === r.ChartOfAccountID}
                  >
                    <SelectTrigger className="h-8 w-44 text-xs">
                      <SelectValue>{(v: string) => OPTIONS.find((o) => o.value === v)?.label ?? "Belum ditandai"}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {OPTIONS.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
    </>
  );
}
