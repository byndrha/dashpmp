import { CollapsibleCard } from "@/components/dashboard/collapsible-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  sinyalKeputusan,
  type ArmadaBulananRow,
  type ArmadaKPIRow,
  type KPIPengirimanHarian,
  type RingkasanBulanan,
} from "@/lib/queries/operasional-pengiriman";
import { angka, persen } from "@/components/operasional/format";

// Warna banner mengikuti teks sinyal dari sinyalKeputusan (contoh nilai per rentang).
const WARNA_SINYAL: Record<string, string> = {
  [sinyalKeputusan(0)]: "border-sky-500/40 bg-sky-500/10",
  [sinyalKeputusan(85)]: "border-emerald-500/40 bg-emerald-500/10",
  [sinyalKeputusan(100)]: "border-amber-500/40 bg-amber-500/10",
};

type Props =
  | { mode: "harian"; data: KPIPengirimanHarian }
  | { mode: "bulanan"; data: { perArmada: ArmadaBulananRow[]; ringkasan: RingkasanBulanan } };

export function PanelKPIPengiriman(props: Props) {
  const ringkasan = props.mode === "harian" ? props.data : props.data.ringkasan;
  const perArmada: (ArmadaKPIRow | ArmadaBulananRow)[] = props.data.perArmada;

  return (
    <CollapsibleCard title="KPI Pengiriman" description="Kantong ekivalen 10KG. Load factor = muatan per hari operasi ÷ kapasitas.">
      <div className="flex flex-col gap-3">
        <p className={`rounded-lg border px-3 py-2 text-sm font-medium ${WARNA_SINYAL[ringkasan.sinyalKeputusan] ?? "bg-muted"}`}>
          {ringkasan.sinyalKeputusan}
          {props.mode === "bulanan" && ` (rata-rata load factor ${persen(props.data.ringkasan.loadFactorRataRata)})`}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            { label: "Distribusi", total: ringkasan.distribusiTotal, porsi: ringkasan.distribusiPersen },
            { label: "Take Away", total: ringkasan.takeAwayTotal, porsi: ringkasan.takeAwayPersen },
          ].map((k) => (
            <div key={k.label} className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">{k.label}</p>
              <p className="text-lg font-semibold tabular-nums">
                {angka(k.total)} <span className="text-sm font-normal text-muted-foreground">kantong · {persen(k.porsi)}</span>
              </p>
            </div>
          ))}
        </div>
        {ringkasan.tanpaArmadaTotal > 0 && (
          <p className="text-xs text-muted-foreground">
            {angka(ringkasan.tanpaArmadaTotal)} kantong distribusi tidak cocok ke armada mana pun, tidak masuk tabel.
          </p>
        )}
        <Table className="tabular-nums">
          <TableHeader>
            <TableRow>
              <TableHead>Armada</TableHead>
              <TableHead className="text-right">Kapasitas</TableHead>
              <TableHead className="text-right">Muatan</TableHead>
              <TableHead className="text-right">Load factor</TableHead>
              {props.mode === "bulanan" && (
                <>
                  <TableHead className="text-right">Hari operasi</TableHead>
                  <TableHead className="text-right">UE armada</TableHead>
                </>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {perArmada.map((a) => (
              <TableRow key={a.armadaId}>
                <TableCell>
                  {a.nama}
                  {a.platNomor && <span className="ml-1.5 text-xs text-muted-foreground">{a.platNomor}</span>}
                </TableCell>
                <TableCell className="text-right">{angka(a.kapasitas)}</TableCell>
                <TableCell className="text-right">{angka(a.muatan)}</TableCell>
                <TableCell className="text-right font-medium">{persen(a.loadFactor)}</TableCell>
                {"hariOperasi" in a && (
                  <>
                    <TableCell className="text-right">{a.hariOperasi}</TableCell>
                    <TableCell className="text-right">{persen(a.ueArmada)}</TableCell>
                  </>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </CollapsibleCard>
  );
}
