"use client";

import { useState, useTransition } from "react";
import { Plus, FileSpreadsheet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { exportRowsToXlsx, type XlsxColumn } from "@/lib/export-xlsx";
import { PengajuanFormDialog } from "@/components/dashboard/pengajuan-form-dialog";
import { PengajuanList } from "@/components/dashboard/pengajuan-list";
import { createPengajuanAction } from "@/app/mkesindo/(dashboard)/pemasaran/actions";
import type { PengajuanRow, PengajuanInput } from "@/lib/queries/mitra-pengajuan";
import type { PriceLevelOption } from "@/lib/queries/mitra";

const PENGAJUAN_EXPORT_COLUMNS: XlsxColumn[] = [
  { header: "Nama Calon", key: "namaCalon", width: 24 },
  { header: "No HP", key: "noHP", type: "text", width: 16 },
  { header: "Marketing", key: "marketing", width: 16 },
  { header: "Wilayah", key: "wilayah", width: 16 },
  { header: "Kecamatan", key: "kecamatan", width: 16 },
  { header: "Alamat", key: "alamat", width: 30 },
  { header: "Qty Kantong", key: "qty", type: "number", width: 12 },
  { header: "Segmentasi", key: "segmentasi", width: 14 },
  { header: "Harga", key: "harga", type: "number", numFmt: "#,##0", width: 12 },
  { header: "Kapasitas", key: "kapasitas", type: "number", width: 10 },
  { header: "Kompetitor", key: "kompetitor", width: 20 },
  { header: "Status", key: "status", width: 12 },
  { header: "Catatan Tolak", key: "catatanTolak", width: 20 },
  { header: "Keterangan", key: "keterangan", width: 20 },
  { header: "Tanggal Pengajuan", key: "createdAt", type: "text", width: 16 },
];

export function PemasaranSection({
  rows,
  priceLevels,
  canApprove,
  isSuperAdmin,
}: {
  rows: PengajuanRow[];
  priceLevels: PriceLevelOption[];
  canApprove: boolean;
  isSuperAdmin: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleCreate(input: PengajuanInput) {
    setError(null);
    startTransition(async () => {
      const result = await createPengajuanAction(input);
      if (!result.success) {
        setError(result.error);
        return;
      }
      setCreating(false);
    });
  }

  // Also clears `error` on every dismissal path (X button, Escape,
  // outside-click), not just a successful submit — same lesson as
  // revenue-target-panel.tsx (Task 11), so a failed attempt's message can't
  // still be sitting there the next time the dialog is reopened.
  function handleOpenChange(open: boolean) {
    setCreating(open);
    if (!open) setError(null);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-sm font-semibold text-muted-foreground">Daftar Pengajuan Mitra</h2>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={rows.length === 0}
            onClick={async () => {
              const priceMap = new Map(priceLevels.map((p) => [p.Level, p.Price]));
              try {
                await exportRowsToXlsx({
                  filename: "daftar-pengajuan-mitra",
                  sheetName: "Pengajuan Mitra",
                  columns: PENGAJUAN_EXPORT_COLUMNS,
                  rows: rows.map((r) => ({
                    namaCalon: r.NamaCalon,
                    noHP: r.NoHP ?? "",
                    marketing: r.MarketingNama,
                    wilayah: r.Wilayah ?? "",
                    kecamatan: r.Kecamatan ?? "",
                    alamat: r.Alamat ?? "",
                    qty: r.QtyKantong,
                    segmentasi: r.Segmentasi ?? "",
                    harga: r.PriceLevel != null ? priceMap.get(r.PriceLevel) ?? null : null,
                    kapasitas: r.Kapasitas,
                    kompetitor: r.Kompetitor ?? "",
                    status: r.Status,
                    catatanTolak: r.CatatanTolak ?? "",
                    keterangan: r.Keterangan ?? "",
                    createdAt: new Date(r.CreatedAt).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }),
                  })),
                });
              } catch { toast.error("Gagal membuat file .xlsx."); }
            }}
          >
            <FileSpreadsheet className="size-3.5" />
            Export .xlsx
          </Button>
          <Button
            onClick={() => {
              setError(null);
              setCreating(true);
            }}
          >
            <Plus className="size-4" />
            Pengajuan Baru
          </Button>
        </div>
      </div>

      <PengajuanList rows={rows} priceLevels={priceLevels} canApprove={canApprove} isSuperAdmin={isSuperAdmin} />

      <PengajuanFormDialog
        open={creating}
        onOpenChange={handleOpenChange}
        priceLevels={priceLevels}
        onSubmit={handleCreate}
        pending={pending}
        error={error}
      />
    </div>
  );
}
