import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireSatpam } from "@/lib/require-access";
import { ptBalokUntukSatpam } from "@/lib/satpam-antrean-gabungan";
import { getKepalaRitBalok, teksMuatanFisik } from "@/lib/queries/satpam-inspeksi-balok";
import { LiveInspeksiClient } from "@/components/satpam-app/live-inspeksi-client";
import { InspeksiHangus } from "@/components/satpam-app/inspeksi-hangus";
import type { VehicleCheckTipe } from "@/lib/vehicle-check-types";

export const metadata: Metadata = { title: "Inspeksi" };

// Inspeksi satu rit Es Balok dari antrean gabungan Aplikasi Satpam — form
// sama dengan Es Kristal, disimpan ke DashboardVehicleCheckBalok PT rit itu.
export default async function InspeksiBalokPage({
  params,
  searchParams,
}: {
  params: Promise<{ pt: string; ritId: string }>;
  searchParams: Promise<{ tipe?: string }>;
}) {
  await requireSatpam();
  const { pt, ritId: ritParam } = await params;
  const { tipe: tipeParam } = await searchParams;
  const tipe: VehicleCheckTipe = tipeParam === "DATANG" ? "DATANG" : "BERANGKAT";
  const ptSah = (await ptBalokUntukSatpam()).find((p) => p.kode === pt);
  if (!ptSah) notFound();
  const ritId = decodeURIComponent(ritParam);
  if (!/^[\w-]{1,16}$/.test(ritId)) notFound();

  const rit = await getKepalaRitBalok(ptSah.kode, ritId);
  if (!rit) notFound();
  if (tipe === "BERANGKAT" && rit.hangus) return <InspeksiHangus plat={rit.plat} />;
  // Kedatangan dibandingkan dengan jumlah yang tercatat saat berangkat.
  const fisik = rit.muatan.kecil + rit.muatan.besar; // fisik-sengaja
  const harap = tipe === "DATANG" ? (rit.muatanBerangkat ?? fisik) : fisik;
  const rincian =
    tipe === "DATANG" && rit.muatanBerangkat != null
      ? `Tercatat saat berangkat. Pengiriman ${rit.nomor}.`
      : `Pengiriman ${rit.nomor}: ${teksMuatanFisik(rit.muatan)}.`;

  return (
    <LiveInspeksiClient
      jadwalId={0}
      armadaId={rit.kendaraanId || rit.plat}
      tipe={tipe}
      armadaNama={rit.plat}
      vehicleNo={null}
      driverName={rit.sopir}
      expectedMuatanQty={harap}
      // Truk Es Balok: ban ganda belakang (6 ban).
      jumlahBan={6}
      balok={{ pt: ptSah.kode, ptNama: ptSah.nama, ritId: rit.ritId, rincianMuatan: rincian }}
    />
  );
}
