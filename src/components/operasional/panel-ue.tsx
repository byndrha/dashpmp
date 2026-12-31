import { CollapsibleCard } from "@/components/dashboard/collapsible-card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { UEHarian } from "@/lib/queries/operasional-ue";
import { angka, persen, warnaUE } from "@/components/operasional/format";

export function PanelUE({ data }: { data: UEHarian }) {
  return (
    <CollapsibleCard
      title="UE / WBP / LWBP"
      description="Kantong ekivalen 10KG. WBP = panen 17:00–22:00, selain itu LWBP."
    >
      <Table className="tabular-nums">
        <TableHeader>
          <TableRow>
            <TableHead>Mesin</TableHead>
            <TableHead className="text-right">Kapasitas</TableHead>
            <TableHead className="text-right">WBP</TableHead>
            <TableHead className="text-right">LWBP</TableHead>
            <TableHead className="text-right">Total</TableHead>
            <TableHead className="text-right">UE</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.perMesin.map((m) => (
            <TableRow key={m.mesinId}>
              <TableCell>{m.nama}</TableCell>
              <TableCell className="text-right">{angka(m.kapasitas)}</TableCell>
              <TableCell className="text-right">{angka(m.produksiWBP)}</TableCell>
              <TableCell className="text-right">{angka(m.produksiLWBP)}</TableCell>
              <TableCell className="text-right">{angka(m.total)}</TableCell>
              <TableCell className={`text-right font-medium ${warnaUE(m.ue)}`}>{persen(m.ue)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell>Total</TableCell>
            <TableCell className="text-right">{angka(data.benchmark)}</TableCell>
            <TableCell className="text-right">{angka(data.totalWBP)}</TableCell>
            <TableCell className="text-right">{angka(data.totalLWBP)}</TableCell>
            <TableCell className="text-right">{angka(data.totalProduksi)}</TableCell>
            <TableCell className={`text-right ${warnaUE(data.ueKeseluruhan)}`}>{persen(data.ueKeseluruhan)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </CollapsibleCard>
  );
}
