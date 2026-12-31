import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { requireModuleAccess } from "@/lib/require-access";
import { getBusinessDateISO, getNaiveWibNow } from "@/lib/business-date";
import { getShiftWindow } from "@/lib/report-shift";
import { getUEHarian } from "@/lib/queries/operasional-ue";
import { getAuditStokHarian } from "@/lib/queries/operasional-audit-stok";
import { getKPIOrangBulanan, getKPIOrangHarian } from "@/lib/queries/operasional-kpi-orang";
import { getDailyReport } from "@/lib/queries/operasional-daily-report";
import { getKPIPengirimanBulanan, getKPIPengirimanHarian } from "@/lib/queries/operasional-pengiriman";
import { getAkunNamaMap } from "@/lib/queries/akun";
import { PanelUE } from "@/components/operasional/panel-ue";
import { PanelAuditStok } from "@/components/operasional/panel-audit-stok";
import { PanelKPIOrang } from "@/components/operasional/panel-kpi-orang";
import { PanelDailyReport } from "@/components/operasional/panel-daily-report";
import { PanelKPIPengiriman } from "@/components/operasional/panel-kpi-pengiriman";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { simpanAuditStokAktualAction } from "./actions";

export const metadata: Metadata = { title: "Audit Operasional" };

function tanggalValid(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export default async function OperasionalPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string; tanggal?: string; bulan?: string }>;
}) {
  await requireModuleAccess("laporan");
  const params = await searchParams;
  const mode = params.mode === "bulanan" ? "bulanan" : "harian";
  const hariIni = getBusinessDateISO();
  const tanggal = tanggalValid(params.tanggal) ? params.tanggal : hariIni;
  // Mode harian: Daily Report mengikuti bulan dari tanggal yang dipilih.
  const bulan =
    mode === "harian" ? tanggal.slice(0, 7) : tanggalValid(`${params.bulan}-01`) ? params.bulan! : hariIni.slice(0, 7);

  return (
    <div className="flex flex-col gap-4">
      <div data-awal-halaman className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-xl font-semibold">Audit Operasional</h1>
        <div className="flex flex-wrap items-center gap-2">
          {(["harian", "bulanan"] as const).map((m) => (
            <Link
              key={m}
              href={`/mkesindo/operasional?mode=${m}`}
              aria-current={mode === m ? "page" : undefined}
              className={buttonVariants({ size: "sm", variant: mode === m ? "default" : "outline" })}
            >
              {m === "harian" ? "Harian" : "Bulanan"}
            </Link>
          ))}
          <Form action="/mkesindo/operasional" className="flex items-center gap-2">
            <input type="hidden" name="mode" value={mode} />
            {mode === "harian" ? (
              <Input key={tanggal} type="date" name="tanggal" defaultValue={tanggal} aria-label="Tanggal usaha" required />
            ) : (
              <Input key={bulan} type="month" name="bulan" defaultValue={bulan} aria-label="Bulan" required />
            )}
            <Button type="submit" size="sm" variant="secondary">
              Tampilkan
            </Button>
          </Form>
        </div>
      </div>
      {mode === "harian" ? <Harian tanggal={tanggal} bulan={bulan} hariIni={hariIni} /> : <Bulanan bulan={bulan} hariIni={hariIni} />}
    </div>
  );
}

async function Harian({ tanggal, bulan, hariIni }: { tanggal: string; bulan: string; hariIni: string }) {
  const [ue, audit, kartu, laporan, pengiriman] = await Promise.all([
    getUEHarian(tanggal),
    getAuditStokHarian(tanggal),
    getKPIOrangHarian(tanggal),
    getDailyReport(bulan),
    getKPIPengirimanHarian(tanggal),
  ]);
  const namaPetugas = await getAkunNamaMap(audit.map((a) => a.akunId).filter((id) => id !== null));
  // Tombol input hanya untuk shift yang sudah berjalan (aturan yang sama dengan server action).
  const sekarang = getNaiveWibNow();
  const shiftDimulai = audit
    .map((a) => a.shift)
    .filter((shift) => getShiftWindow(new Date(`${tanggal}T00:00:00Z`), shift, "work").start <= sekarang);

  return (
    <>
      <PanelUE data={ue} />
      <PanelAuditStok
        key={tanggal}
        tanggalUsaha={tanggal}
        rows={audit}
        shiftDimulai={shiftDimulai}
        namaPetugas={Object.fromEntries(namaPetugas)}
        simpan={simpanAuditStokAktualAction}
      />
      <PanelKPIOrang mode="harian" kartu={kartu} />
      <PanelDailyReport bulan={bulan} rows={laporan} hariIni={hariIni} />
      <PanelKPIPengiriman mode="harian" data={pengiriman} />
    </>
  );
}

// UE dan selisih stok bulanan ada di kolom Daily Report.
async function Bulanan({ bulan, hariIni }: { bulan: string; hariIni: string }) {
  const [orang, laporan, pengiriman] = await Promise.all([
    getKPIOrangBulanan(bulan),
    getDailyReport(bulan),
    getKPIPengirimanBulanan(bulan),
  ]);

  return (
    <>
      <PanelDailyReport bulan={bulan} rows={laporan} hariIni={hariIni} />
      <PanelKPIOrang mode="bulanan" rows={orang} />
      <PanelKPIPengiriman mode="bulanan" data={pengiriman} />
    </>
  );
}
