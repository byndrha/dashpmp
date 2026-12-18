import type { Metadata } from "next";
import { requirePmpersada } from "@/lib/require-access";
import { muatGpsEsBalok } from "@/lib/gps-es-balok-handlers";
import { muatPapanEsBalok, tanggalPapanBawaan } from "@/lib/papan-pengiriman-es-balok-handlers";
import { PengirimanEsBalokView } from "@/components/dashboard/pengiriman-es-balok-view";
import {
  muatGpsAction,
  muatJejakAction,
  muatPapanAction,
  muatRuteAktifAction,
  muatValidasiEsBalokAction,
  usulanUrutanEsBalokAction,
  muatPenjualanEsBalokAction,
  muatPesananBelumTerjadwalEsBalokAction,
  ubahKruRitEsBalokAction,
  keluarkanPesananEsBalokAction,
  pindahPesananEsBalokAction,
  tambahPesananEsBalokAction,
  samakanQtyPesananEsBalokAction,
  simpanUrutanEsBalokAction,
  simpanCatatanRitEsBalokAction,
  tandaiSelesaiMuatEsBalokAction,
  batalSelesaiMuatEsBalokAction,
  simpanAmbangEsBalokAction,
} from "./actions";

export const metadata: Metadata = { title: "Pengiriman" };

export default async function PmpersadaDeliveryPage() {
  await requirePmpersada();
  const [awal, papan] = await Promise.all([
    muatGpsEsBalok("pmpersada", false),
    muatPapanEsBalok("pmpersada", tanggalPapanBawaan(), false),
  ]);
  return (
    <PengirimanEsBalokView
      awal={awal}
      papan={papan}
      actions={{ muatGps: muatGpsAction, muatJejak: muatJejakAction, muatPapan: muatPapanAction, muatRuteAktif: muatRuteAktifAction }}
      actionsValidasi={{
        muatValidasiEsBalokAction,
        usulanUrutanEsBalokAction,
        muatPenjualanEsBalokAction,
        muatPesananBelumTerjadwalEsBalokAction,
        ubahKruRitEsBalokAction,
        keluarkanPesananEsBalokAction,
        pindahPesananEsBalokAction,
        tambahPesananEsBalokAction,
        samakanQtyPesananEsBalokAction,
        simpanUrutanEsBalokAction,
        simpanCatatanRitEsBalokAction,
        tandaiSelesaiMuatEsBalokAction,
        batalSelesaiMuatEsBalokAction,
        simpanAmbangEsBalokAction,
      }}
    />
  );
}
