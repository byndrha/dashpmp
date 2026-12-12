// Server action modul Pengiriman Es Balok (pmpakis) — Papan Pengiriman & GPS Kendaraan.
"use server";

import { runAction } from "@/lib/action-result";
import { requirePmpakis } from "@/lib/require-access";
import { muatGpsEsBalok, muatJejakPerangkatEsBalok } from "@/lib/gps-es-balok-handlers";
import { muatJejakKendaraanEsBalok, muatPapanEsBalok } from "@/lib/papan-pengiriman-es-balok-handlers";

const KODE = "pmpakis";

export async function muatGpsAction() {
  return runAction(async () => {
    await requirePmpakis();
    return muatGpsEsBalok(KODE, true);
  });
}

export async function muatJejakAction(externalVehicleId: string, jam: number) {
  return runAction(async () => {
    await requirePmpakis();
    return muatJejakPerangkatEsBalok(KODE, externalVehicleId, jam);
  });
}

export async function muatPapanAction(tanggal: string) {
  return runAction(async () => {
    await requirePmpakis();
    return muatPapanEsBalok(KODE, tanggal);
  });
}

export async function muatJejakKendaraanAction(tanggal: string, kendaraanId: string, nama: string) {
  return runAction(async () => {
    await requirePmpakis();
    return muatJejakKendaraanEsBalok(KODE, tanggal, kendaraanId, nama);
  });
}
