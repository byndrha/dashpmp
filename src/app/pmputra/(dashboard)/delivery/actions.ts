// Server action modul Pengiriman Es Balok (pmputra) — tab GPS Kendaraan.
"use server";

import { runAction } from "@/lib/action-result";
import { requirePmputra } from "@/lib/require-access";
import { muatGpsEsBalok, muatJejakPerangkatEsBalok } from "@/lib/gps-es-balok-handlers";

const KODE = "pmputra";

export async function muatGpsAction() {
  return runAction(async () => {
    await requirePmputra();
    return muatGpsEsBalok(KODE, true);
  });
}

export async function muatJejakAction(externalVehicleId: string, jam: number) {
  return runAction(async () => {
    await requirePmputra();
    return muatJejakPerangkatEsBalok(KODE, externalVehicleId, jam);
  });
}
