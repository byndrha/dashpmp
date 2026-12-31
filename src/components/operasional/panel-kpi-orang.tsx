import { CollapsibleCard } from "@/components/dashboard/collapsible-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupiah } from "@/lib/format";
import type { KerusakanInput } from "@/lib/queries/aktivitas-produksi";
import type { KPIOrangBulananRow, KPIShiftCard } from "@/lib/queries/operasional-kpi-orang";
import { angka, persen, warnaSelisih, warnaUE } from "@/components/operasional/format";

function rincianKerusakan(k: KerusakanInput): string {
  return `Pecah kemasan ${k.pecahKemasanQty} · es jatuh ${k.esJatuhQty} · ganti retur ${k.gantiReturnQty} · sealer jebol ${k.sealerJebolQty}`;
}

type Props = { mode: "harian"; kartu: KPIShiftCard[] } | { mode: "bulanan"; rows: KPIOrangBulananRow[] };

export function PanelKPIOrang(props: Props) {
  return (
    <CollapsibleCard
      title="KPI Operator & Kepala Produksi"
      description={props.mode === "harian" ? "Per shift pada tanggal terpilih." : "Akumulasi per staf operasional, UE terendah di atas."}
    >
      {props.mode === "harian" ? <Harian kartu={props.kartu} /> : <Bulanan rows={props.rows} />}
    </CollapsibleCard>
  );
}

function Harian({ kartu }: { kartu: KPIShiftCard[] }) {
  if (kartu.length === 0) return <p className="text-sm text-muted-foreground">Belum ada data shift pada tanggal ini.</p>;
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {kartu.map((k) => (
        <div key={k.shift} className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
          <div>
            <p className="font-medium">{k.shiftLabel}</p>
            <p className="text-xs text-muted-foreground">
              {k.timNama ?? "Tim belum tercatat"} · {k.stafNama ?? "Staf belum tercatat"}
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 tabular-nums">
            <dt className="text-muted-foreground">Produksi</dt>
            <dd className="text-right">{angka(k.produksi)}</dd>
            <dt className="text-muted-foreground">UE shift</dt>
            <dd className={`text-right font-medium ${warnaUE(k.ue)}`}>{persen(k.ue)}</dd>
            <dt className="text-muted-foreground">Kerusakan</dt>
            <dd className="text-right" title={rincianKerusakan(k.kerusakan)}>{angka(k.totalKerusakan)}</dd>
            <dt className="text-muted-foreground">Denda</dt>
            <dd className="text-right">{formatRupiah(k.denda)}</dd>
            <dt className="text-muted-foreground">Selisih 10KG</dt>
            <dd className={`text-right ${warnaSelisih(k.selisih10KG)}`}>{angka(k.selisih10KG)}</dd>
            <dt className="text-muted-foreground">Selisih 5KG</dt>
            <dd className={`text-right ${warnaSelisih(k.selisih5KG)}`}>{angka(k.selisih5KG)}</dd>
          </dl>
          <p className="border-t pt-2 text-xs text-muted-foreground">{k.aiSummary}</p>
        </div>
      ))}
    </div>
  );
}

function Bulanan({ rows }: { rows: KPIOrangBulananRow[] }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">Belum ada data staf pada bulan ini.</p>;
  return (
    <Table className="tabular-nums">
      <TableHeader>
        <TableRow>
          <TableHead>Nama</TableHead>
          <TableHead className="text-right">Shift</TableHead>
          <TableHead className="text-right">Produksi</TableHead>
          <TableHead className="text-right">UE rata-rata</TableHead>
          <TableHead className="text-right">Kerusakan</TableHead>
          <TableHead className="text-right">Denda</TableHead>
          <TableHead className="text-right">Selisih stok</TableHead>
          <TableHead>Ringkasan</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.akunId}>
            <TableCell>{r.nama}</TableCell>
            <TableCell className="text-right">{r.jumlahShift}</TableCell>
            <TableCell className="text-right">{angka(r.produksiTotal)}</TableCell>
            <TableCell className={`text-right font-medium ${warnaUE(r.ueRataRata)}`}>{persen(r.ueRataRata)}</TableCell>
            <TableCell className="text-right" title={rincianKerusakan(r.kerusakan)}>{angka(r.totalKerusakan)}</TableCell>
            <TableCell className="text-right">{formatRupiah(r.denda)}</TableCell>
            <TableCell className={`text-right ${warnaSelisih(r.selisihStok)}`}>{angka(r.selisihStok)}</TableCell>
            <TableCell className="min-w-56 text-xs whitespace-normal text-muted-foreground">{r.aiSummary}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
