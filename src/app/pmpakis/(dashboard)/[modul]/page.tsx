import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PackageSearch } from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { PMPAKIS_MODULES } from "@/lib/pmpakis-modules";

export async function generateMetadata({ params }: { params: Promise<{ modul: string }> }): Promise<Metadata> {
  const { modul } = await params;
  return { title: PMPAKIS_MODULES[modul] ?? "Modul" };
}

export default async function PmpakisModulePage({ params }: { params: Promise<{ modul: string }> }) {
  const { modul } = await params;
  const label = PMPAKIS_MODULES[modul];
  // Rute lama /pmpakis/pengiriman (sebelum 2026-12-11) → /pmpakis/delivery.
  if (modul === "pengiriman") redirect("/pmpakis/delivery");
  if (!label) notFound();

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-lg font-semibold">{label}</h1>
      </div>
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <PackageSearch className="size-4 text-muted-foreground" />
            <CardTitle>Belum ada data</CardTitle>
          </div>
          <CardDescription>
            Modul {label} belum tersambung ke database PT Panen Mutiara Pakis. Halaman ini akan diisi setelah
            integrasi FINAC_ES_PAKIS dikerjakan.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
