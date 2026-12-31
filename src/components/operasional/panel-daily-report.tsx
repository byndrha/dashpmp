import { CollapsibleCard } from "@/components/dashboard/collapsible-card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { DailyReportRow } from "@/lib/queries/operasional-daily-report";
import { angka, persen, warnaSelisih, warnaUE } from "@/components/operasional/format";

function jumlah(nilai: (number | null)[]): number | null {
  const ada = nilai.filter((v) => v !== null);
  return ada.length > 0 ? ada.reduce((sum, n) => sum + n, 0) : null;
}

export function PanelDailyReport({ bulan, rows, hariIni }: { bulan: string; rows: DailyReportRow[]; hariIni: string }) {
  // Tanggal usaha berjalan belum lengkap, jadi tidak ikut rata-rata UE.
  const ueSelesai = rows.filter((r) => r.tanggal < hariIni && r.ue !== null).map((r) => r.ue!);
  const ueRataRata = ueSelesai.length > 0 ? ueSelesai.reduce((sum, n) => sum + n, 0) / ueSelesai.length : null;
  const totalSelisih = jumlah(rows.map((r) => r.selisih));

  return (
    <CollapsibleCard
      title={`Daily Report ${bulan}`}
      description="Kantong ekivalen 10KG. Rata-rata UE dihitung dari hari yang sudah selesai dan ada produksinya."
    >
      <Table className="tabular-nums">
        <TableHeader>
          <TableRow>
            <TableHead>Tgl</TableHead>
            <TableHead className="text-right">Produksi</TableHead>
            <TableHead className="text-right">UE</TableHead>
            <TableHead className="text-right">Stok awal</TableHead>
            <TableHead className="text-right">Stok akhir</TableHead>
            <TableHead className="text-right">Selisih</TableHead>
            <TableHead className="text-right">DO</TableHead>
            <TableHead className="text-right">Kantong kirim</TableHead>
            <TableHead className="text-right">Kerusakan</TableHead>
            <TableHead>Catatan</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.tanggal}>
              <TableCell>{Number(r.tanggal.slice(8))}</TableCell>
              <TableCell className="text-right">{angka(r.produksi)}</TableCell>
              <TableCell className={`text-right font-medium ${warnaUE(r.ue)}`}>{persen(r.ue)}</TableCell>
              <TableCell className="text-right">{angka(r.stokAwal)}</TableCell>
              <TableCell className="text-right">{angka(r.stokAkhir)}</TableCell>
              <TableCell className={`text-right ${warnaSelisih(r.selisih)}`}>{angka(r.selisih)}</TableCell>
              <TableCell className="text-right">{angka(r.pengiriman)}</TableCell>
              <TableCell className="text-right">{angka(r.pengirimanKantong)}</TableCell>
              <TableCell className="text-right">{angka(r.kerusakan)}</TableCell>
              <TableCell className="max-w-64 whitespace-normal text-xs">{r.catatan ?? "-"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell>Total</TableCell>
            <TableCell className="text-right">{angka(jumlah(rows.map((r) => r.produksi)))}</TableCell>
            <TableCell className={`text-right ${warnaUE(ueRataRata)}`} title="Rata-rata UE">
              {persen(ueRataRata)}
            </TableCell>
            <TableCell />
            <TableCell />
            <TableCell className={`text-right ${warnaSelisih(totalSelisih)}`}>{angka(totalSelisih)}</TableCell>
            <TableCell className="text-right">{angka(jumlah(rows.map((r) => r.pengiriman)))}</TableCell>
            <TableCell className="text-right">{angka(jumlah(rows.map((r) => r.pengirimanKantong)))}</TableCell>
            <TableCell className="text-right">{angka(jumlah(rows.map((r) => r.kerusakan)))}</TableCell>
            <TableCell />
          </TableRow>
        </TableFooter>
      </Table>
    </CollapsibleCard>
  );
}
