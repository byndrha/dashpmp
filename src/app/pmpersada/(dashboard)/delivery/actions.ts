// Server action modul Pengiriman Es Balok (pmpersada) — tab GPS Kendaraan.
"use server";

import { runAction } from "@/lib/action-result";
import { requirePmpersada } from "@/lib/require-access";
import { muatGpsEsBalok, muatJejakPerangkatEsBalok } from "@/lib/gps-es-balok-handlers";

const KODE = "pmpersada";

export async function muatGpsAction() {
  return runAction(async () => {
    await requirePmpersada();
    return muatGpsEsBalok(KODE, true);
  });
}

export async function muatJejakAction(externalVehicleId: string, jam: number) {
  return runAction(async () => {
    await requirePmpersada();
    return muatJejakPerangkatEsBalok(KODE, externalVehicleId, jam);
  });
}
